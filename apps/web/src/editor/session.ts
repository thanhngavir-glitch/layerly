import { DocumentStore, DocumentSyncClient, type SyncFailure, type SyncStatus, type UnsentFate } from '@design-studio/document';
import {
  EditorController,
  isMac,
  Signal,
  topmost,
  type ClipboardContent,
  type ClipboardPort,
  type EditorSettings,
} from '@design-studio/editor-engine';
import { showBreaks, wordsOf } from '@design-studio/psd-design';
import type { SceneDiff } from '@design-studio/renderer-api';
import type { CanvasKitRenderer } from '@design-studio/renderer-canvaskit';
import type { User } from '../app/store.js';
import { DesignSearch } from '../features/design-search/design-search.js';
import { PlaneLinks } from '../features/plane/plane-links.js';
import { PsdLink } from '../features/psd-design/psd-link.js';
import { textsCopied } from '../ui/copy-text.js';
import { theme } from '../ui/theme.js';
import { showToast } from '../ui/Toast.js';
import { Comments } from './comments.js';
import { hostActions } from './host-actions.js';
import { listenToKeyboard } from './keyboard-input.js';
import { wordsIn } from './layer-words.js';
import { readPalette } from './overlay-palette.js';
import { claimSystemClipboard } from './system-clipboard.js';
import { saveThumbnail } from './thumbnail.js';
import { unsentChanges } from './unsent-changes.js';

export type LeftView = 'file' | 'assets' | 'variables';
export type EditorDialog = 'actions' | 'shortcuts' | 'preferences' | 'memory' | 'share' | 'export';
export type EditorLayout = {
  isUiHidden: boolean;
  isLeftCollapsed: boolean;
  leftView: LeftView;
  dialog?: EditorDialog;
  /** The layer or page whose name is being edited. */
  renaming?: string;
};

const SETTINGS_KEY = 'ds-editor-settings';
const CLIPBOARD_KEY = 'ds-clipboard';
const THUMBNAIL_DELAY_MS = 800;
const SEND_CHECK_MS = 25;
const SEND_LIMIT_MS = 15_000;

/** Lets people copy between tabs and files. Falls back to this tab when storage is full. */
class SharedClipboard implements ClipboardPort {
  private own?: { content: ClipboardContent; stored: string | null };

  constructor(private readonly wordsOf: (ids: readonly string[]) => string[]) {}

  read(): ClipboardContent | undefined {
    const stored = localStorage.getItem(CLIPBOARD_KEY);
    if (this.own && this.own.stored === stored) return this.own.content;
    try {
      return stored ? (JSON.parse(stored) as ClipboardContent) : undefined;
    } catch {
      return undefined;
    }
  }

  write(content: ClipboardContent): void {
    const words = this.wordsOf(content.sourceIds);
    if (claimSystemClipboard(words) && words.length > 0) showToast(textsCopied(words.length));
    try {
      localStorage.setItem(CLIPBOARD_KEY, JSON.stringify(content));
    } catch {
      localStorage.removeItem(CLIPBOARD_KEY);
    }
    this.own = { content, stored: localStorage.getItem(CLIPBOARD_KEY) };
  }
}

/** Everybody who uses this browser has settings of their own. Before, there were only shared ones. */
const settingsKey = (userId: string) => `${SETTINGS_KEY}:${userId}`;

function storedSettings(userId: string): Partial<EditorSettings> {
  const stored = localStorage.getItem(settingsKey(userId)) ?? localStorage.getItem(SETTINGS_KEY);
  try {
    return JSON.parse(stored ?? '{}') as Partial<EditorSettings>;
  } catch {
    return {};
  }
}

/** Everything that lives as long as one file is open, independent of React. */
export class EditorSession {
  readonly controller: EditorController;
  readonly status = new Signal<SyncStatus>('connecting');
  readonly failure = new Signal<SyncFailure | undefined>(undefined);
  /** What became of the last changes when the connection ended for good. */
  unsent: UnsentFate = 'none';
  readonly isLoaded = new Signal(false);
  readonly layout = new Signal<EditorLayout>({
    isUiHidden: false,
    isLeftCollapsed: false,
    leftView: 'file',
  });
  readonly mac = isMac();
  readonly comments: Comments;
  readonly search: DesignSearch;
  /** The links of this file to tasks of Plane. */
  readonly planeLinks: PlaneLinks;
  /** The PSD that this file belongs to, if there is one. */
  readonly psd: PsdLink;
  canvas?: HTMLCanvasElement;
  /** Receives the keys while a text is being edited. */
  textField?: HTMLTextAreaElement;
  private readonly reportedFonts = new Set<string>();
  private readonly client: DocumentSyncClient;
  /** Draws the canvas and the files that are exported. Missing until it has loaded. */
  renderer?: CanvasKitRenderer;
  readonly exporting = new Signal(false);
  private readonly cleanups: (() => void)[] = [];
  private frame = 0;
  private thumbnailTimer?: ReturnType<typeof setTimeout>;
  private isThumbnailStale = false;

  constructor(
    readonly fileId: string,
    user: User,
  ) {
    this.controller = new EditorController(DocumentStore.replica(), {
      clipboard: new SharedClipboard((ids) => this.wordsOf(ids)),
      settings: storedSettings(user.id),
    });
    const { controller } = this;
    const { presence, store } = controller;
    this.comments = new Comments(
      fileId,
      user,
      controller,
      new URLSearchParams(window.location.search).get('thread') ?? undefined,
    );
    this.search = new DesignSearch(controller);
    this.planeLinks = new PlaneLinks({ fileId });
    this.psd = new PsdLink(fileId, controller, () => this.sendChanges());
    const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    this.client = new DocumentSyncClient(store, {
      url: `${protocol}//${window.location.host}/sync`,
      fileId,
      appVersion: '0.1.0',
      unsent: unsentChanges(fileId, user.id),
      onStatus: (status) => {
        const wasConnected = this.status.value === 'saved' || this.status.value === 'saving';
        const isConnected = status === 'saved' || status === 'saving';
        this.status.publish(status);
        if (isConnected && !wasConnected) {
          presence.announce();
          void this.comments.load();
          void this.psd.load();
        }
        if (!isConnected && wasConnected) presence.clear();
      },
      onFatal: (reason, unsent) => {
        this.unsent = unsent;
        this.failure.publish(reason);
      },
      onPresence: (clientId, data) => presence.receive(clientId, data),
      onEvent: (event, payload) => {
        const clientId = (payload as { clientId?: string } | undefined)?.clientId;
        if (event === 'presence_joined') presence.announce();
        if (event === 'presence_left' && clientId) presence.leave(clientId);
        this.comments.receive(event, payload);
        this.psd.receive(event, payload);
      },
    });
    presence.connect({ id: user.id, name: user.name }, (data) => this.client.sendPresence(data));
    controller.host = hostActions(this);
    controller.commands.onPlainPaste = (count) =>
      showToast(
        count === 1
          ? 'The component of this instance is in another file, so it was pasted as a frame.'
          : `The components of ${count} instances are in another file, so they were pasted as frames.`,
      );
    this.listen(user.id);
    this.client.start();
  }

  /** What people read in these layers, also in the ones that are pictures of a PSD. */
  wordsOf(ids: readonly string[]): string[] {
    const { scene, store } = this.controller;
    return wordsIn(scene, topmost(scene, ids), (id) => {
      const entry = this.psd.entryOf(id);
      if (!entry || entry.texts.length === 0) return undefined;
      return Object.values(wordsOf(store, entry, id)).map(showBreaks);
    });
  }

  dispose(): void {
    cancelAnimationFrame(this.frame);
    this.keepThumbnail();
    for (const cleanup of this.cleanups) cleanup();
    this.client.stop();
    this.comments.dispose();
    this.search.dispose();
    this.psd.dispose();
    this.controller.dispose();
    this.renderer = undefined;
  }

  /** Shortcuts such as Tab and the arrow keys go to the canvas after using a button. */
  readonly focusCanvas = (): void => (this.textField ?? this.canvas)?.focus({ preventScroll: true });

  /** Waits until the server has every change. Returns whether it has them now. */
  private async sendChanges(): Promise<boolean> {
    const { client, status } = this;
    client.flush();
    for (let waited = 0; waited < SEND_LIMIT_MS && status.value !== 'offline'; waited += SEND_CHECK_MS) {
      if (status.value === 'saved' && !client.hasUnsavedChanges) return true;
      await new Promise((resolve) => setTimeout(resolve, SEND_CHECK_MS));
    }
    return false;
  }

  changeLayout(change: Partial<EditorLayout>): void {
    this.layout.publish({ ...this.layout.value, ...change });
  }

  /** From now on the canvas is painted with this renderer. Returns how to stop that. */
  attachRenderer(renderer: CanvasKitRenderer): () => void {
    this.renderer = renderer;
    this.controller.measureLabel = (text) => renderer.measureLabel(text);
    this.controller.setTextShaper(renderer.text);
    this.controller.scene.alphaOf = (hash) => renderer.alphaOf(hash);
    const stop = this.controller.onSceneDiff((diff) => {
      renderer.applySceneDiff(diff);
      this.reportMissingFonts(diff);
      this.renewThumbnail();
    });
    this.schedule();
    return () => {
      stop();
      this.keepThumbnail();
      if (this.renderer !== renderer) return;
      this.renderer = undefined;
      this.controller.setTextShaper(undefined);
      this.controller.scene.alphaOf = undefined;
    };
  }

  readonly onFontsChanged = (): void => {
    if (!this.renderer) return;
    this.controller.setTextShaper(this.renderer.text);
    this.renewThumbnail();
  };

  private reportMissingFonts({ upsert }: SceneDiff): void {
    // Instances of one component have most of their texts in common.
    const texts = new Set(upsert.flatMap((node) => (node.content ?? [node]).map(({ text }) => text)));
    const missing = [...texts]
      .flatMap((text) => (text && this.controller.textShaper?.missingFonts(text)) || [])
      .filter((family) => !this.reportedFonts.has(family));
    if (missing.length === 0) return;
    const families = [...new Set(missing)];
    for (const family of families) this.reportedFonts.add(family);
    showToast(`${families.join(', ')} is not available, so Inter is shown instead.`);
  }

  /** A picture that arrives changes how the page looks, although the document stays the same. */
  readonly onPictureLoaded = (): void => {
    this.schedule();
    this.renewThumbnail();
  };

  readonly schedule = (): void => {
    if (this.frame) return;
    this.frame = requestAnimationFrame(() => {
      this.frame = 0;
      this.paint();
    });
  };

  private paint(): void {
    const { controller, renderer } = this;
    controller.refresh();
    if (!this.isLoaded.value && controller.pageId) this.isLoaded.publish(true);
    if (!renderer || controller.view.width === 0) return;
    renderer.setViewport({
      ...controller.camera.value,
      ...controller.view,
      pixelRatio: window.devicePixelRatio,
    });
    renderer.setOverlay(controller.overlay());
    renderer.render();
  }

  private listen(userId: string): void {
    const { controller, client } = this;
    const on = (target: EventTarget, type: string, listener: (event: never) => void) => {
      target.addEventListener(type, listener as EventListener);
      this.cleanups.push(() => target.removeEventListener(type, listener as EventListener));
    };
    on(window, 'offline', () => client.networkOffline());
    on(window, 'online', () => client.networkOnline());
    on(window, 'pagehide', () => {
      client.leave();
      this.keepThumbnail();
    });
    on(window, 'beforeunload', (event: BeforeUnloadEvent) => {
      // Firefox closes the connection before `pagehide`.
      client.leave();
      if (this.status.value === 'offline' && client.hasUnsavedChanges) event.preventDefault();
    });
    this.cleanups.push(
      listenToKeyboard(this),
      controller.onInvalidate(this.schedule),
      controller.settings.subscribe(() =>
        localStorage.setItem(settingsKey(userId), JSON.stringify(controller.settings.value)),
      ),
      theme.subscribe(() => this.applyTheme()),
    );
    this.applyTheme();
    this.schedule();
  }

  private applyTheme(): void {
    this.controller.palette = readPalette();
    this.schedule();
  }

  private renewThumbnail(): void {
    this.isThumbnailStale = true;
    clearTimeout(this.thumbnailTimer);
    this.thumbnailTimer = setTimeout(() => this.keepThumbnail(), THUMBNAIL_DELAY_MS);
  }

  private keepThumbnail(): void {
    clearTimeout(this.thumbnailTimer);
    if (!this.renderer || !this.isThumbnailStale || !this.isLoaded.value) return;
    // The file was deleted or can no longer be opened.
    if (this.failure.value) return;
    this.isThumbnailStale = false;
    // The file page shows the first page, whatever page is open here.
    if (this.controller.commands.pages()[0]?.id !== this.controller.pageId) return;
    void saveThumbnail(this.fileId, this.renderer);
  }
}
