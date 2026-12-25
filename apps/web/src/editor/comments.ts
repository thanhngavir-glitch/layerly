import { Signal, type EditorController } from '@design-studio/editor-engine';
import { applyMatrix, invertMatrix, type Point } from '@design-studio/geometry';
import { refreshAccount } from '../app/account.js';
import { errorMessage } from '../app/api.js';
import {
  commentsApi,
  type CommentPlace,
  type CommentText,
  type CommentThread,
  type PersonRef,
} from '../app/comments-api.js';
import { describeNotification, loadNotifications, markRead } from '../app/notifications.js';
import { may, NO_NEW_COMMENTS } from '../app/roles.js';
import type { User } from '../app/store.js';
import { showToast } from '../ui/Toast.js';
import { mentionedIn } from './mentions.js';

export type CommentFilter = { state: 'open' | 'resolved' | 'all'; onlyOwn: boolean };
/** The thread whose window is open, or the place of one that is being started. */
export type OpenComment = { threadId: string } | { place: CommentPlace };

/** How long a layer has to be gone before its threads stay where it was. Undo may bring it back. */
const LOST_LAYER_DELAY_MS = 600;
const VIEW_MARGIN = 40;
/** The server takes no longer ones. They only occur for layers deep inside of several instances. */
const MAX_LAYER_ID = 100;

const newestFirst = (threads: readonly CommentThread[]) =>
  [...threads].sort((a, b) => b.createdAt.localeCompare(a.createdAt));

/** The threads of the open file. They are stored next to the document, not in it. */
export class Comments {
  readonly threads = new Signal<readonly CommentThread[]>([]);
  readonly people = new Signal<readonly PersonRef[]>([]);
  readonly failure = new Signal<string | undefined>(undefined);
  readonly opened = new Signal<OpenComment | undefined>(undefined);
  readonly filter = new Signal<CommentFilter>({ state: 'all', onlyOwn: false });
  /** What was typed but not sent, for each thread and for a new one. */
  readonly drafts = new Map<string, string>();
  readonly api: ReturnType<typeof commentsApi>;
  private readonly deleted = new Set<string>();
  /** Where each pin was last seen, for when its layer is deleted. */
  private readonly lastSeen = new Map<string, Point & { pageId: string }>();
  private readonly cleanups: (() => void)[];
  private missed: CommentThread[] | undefined;
  private loads = 0;
  private lostTimer?: ReturnType<typeof setTimeout>;
  private isLoaded = false;

  constructor(
    readonly fileId: string,
    readonly user: User,
    private readonly controller: EditorController,
    /** The thread that the address asks for, until it has been opened. */
    private linked?: string,
  ) {
    this.api = commentsApi(fileId);
    controller.onComment = (at, nodeId) => this.placeAt(at, nodeId);
    this.cleanups = [
      controller.revision.subscribe(() => {
        this.followLayers();
        this.followLink();
      }),
      controller.tool.subscribe(() => {
        if (!this.isActive) this.close();
      }),
    ];
  }

  dispose(): void {
    clearTimeout(this.lostTimer);
    for (const cleanup of this.cleanups) cleanup();
    this.controller.onComment = undefined;
    this.loads += 1;
  }

  /** Whether the comment tool is in use. */
  get isActive(): boolean {
    return this.controller.tool.value === 'comment';
  }

  thread(id: string): CommentThread | undefined {
    return this.threads.value.find((thread) => thread.id === id);
  }

  /** Gets everything. Changes that arrive meanwhile may be newer than the answer. */
  async load(): Promise<void> {
    const load = (this.loads += 1);
    this.missed = [];
    try {
      const { threads, people } = await this.api.load();
      if (load !== this.loads) return;
      const { missed } = this;
      this.missed = undefined;
      this.people.publish(people);
      this.threads.publish(newestFirst(threads.filter(({ id }) => !this.deleted.has(id))));
      for (const thread of missed) this.accept(thread);
      this.failure.publish(undefined);
      this.isLoaded = true;
      this.closeWhenGone();
      this.followLayers();
      this.followLink();
      void loadNotifications().catch(() => undefined);
    } catch (error) {
      if (load === this.loads) this.failure.publish(errorMessage(error));
    }
  }

  /** Takes over what the server sent about a thread, unless something newer is known. */
  accept(thread: CommentThread): void {
    if (this.deleted.has(thread.id)) return;
    this.missed?.push(thread);
    const known = this.thread(thread.id);
    if (known && known.revision >= thread.revision) return;
    const others = this.threads.value.filter(({ id }) => id !== thread.id);
    this.threads.publish(newestFirst([...others, thread]));
    this.followLayers();
  }

  forget(threadId: string): void {
    this.deleted.add(threadId);
    this.lastSeen.delete(threadId);
    this.drafts.delete(threadId);
    this.threads.publish(this.threads.value.filter(({ id }) => id !== threadId));
    this.closeWhenGone();
  }

  receive(event: string, payload: unknown): void {
    const { thread, threadId } = (payload ?? {}) as { thread?: CommentThread; threadId?: string };
    if (event === 'comment_thread' && thread) this.accept(thread);
    if (event === 'comment_thread_deleted' && threadId) this.forget(threadId);
    if (event === 'account') void refreshAccount();
    if (event === 'notification') void this.notify().catch(() => undefined);
  }

  // ---- What is shown

  /** Whether a thread belongs in the list and on the canvas with the current filter. */
  isListed({ resolved, comments }: CommentThread): boolean {
    const { state, onlyOwn } = this.filter.value;
    if (state !== 'all' && resolved !== (state === 'resolved')) return false;
    return !onlyOwn || comments.some(({ author }) => author.id === this.user.id);
  }

  /** Where a pin is on the open page, in the world. Nothing when it is on another page. */
  positionOf({ pageId, x, y, nodeId, nodeX, nodeY }: CommentPlace): Point | undefined {
    const { scene } = this.controller;
    const node = nodeId ? scene.getNode(nodeId) : undefined;
    if (node && nodeX !== null && nodeY !== null)
      return applyMatrix(node.transform, { x: nodeX, y: nodeY });
    if (nodeId && this.controller.pageOf(nodeId)) return undefined;
    return pageId === this.controller.pageId ? { x, y } : undefined;
  }

  isLayerDeleted({ nodeId }: CommentPlace): boolean {
    return Boolean(nodeId) && !this.controller.pageOf(nodeId!);
  }

  /** Opens a thread, and goes to where it is pinned. */
  show(threadId: string): void {
    const thread = this.thread(threadId);
    if (!thread) return showToast('This comment no longer exists.');
    const { controller } = this;
    controller.setTool('comment');
    const page = (thread.nodeId && controller.pageOf(thread.nodeId)) || thread.pageId;
    if (controller.commands.pages().some(({ id }) => id === page)) controller.setPage(page);
    const at = this.positionOf(thread);
    if (at) {
      const { x, y } = controller.camera.worldToScreen(at);
      const { width, height } = controller.view;
      const isVisible =
        x >= VIEW_MARGIN && y >= VIEW_MARGIN && x <= width - VIEW_MARGIN && y <= height - VIEW_MARGIN;
      if (!isVisible) controller.camera.centerOn({ ...at, width: 0, height: 0 }, controller.view);
    }
    this.opened.publish({ threadId });
    void markRead(threadId).catch(() => undefined);
  }

  close(): void {
    if (this.opened.value) this.opened.publish(undefined);
  }

  // ---- Changes

  async send(body: string): Promise<void> {
    const { value: opened } = this.opened;
    if (!opened) return;
    const text = this.textOf(body);
    if ('threadId' in opened) return this.accept(await this.api.reply(opened.threadId, text));
    const thread = await this.api.start(opened.place, text);
    this.accept(thread);
    if (this.opened.value === opened) this.opened.publish({ threadId: thread.id });
  }

  async edit(threadId: string, commentId: string, body: string): Promise<void> {
    this.accept(await this.api.edit(threadId, commentId, this.textOf(body)));
  }

  async resolve(threadId: string, resolved: boolean): Promise<void> {
    this.accept(await this.api.change(threadId, { resolved }));
  }

  async removeThread(threadId: string): Promise<void> {
    await this.api.remove(threadId);
    this.forget(threadId);
  }

  async removeComment(threadId: string, commentId: string): Promise<void> {
    const isLast = this.thread(threadId)?.comments.length === 1;
    await this.api.removeOne(threadId, commentId);
    if (isLast) this.forget(threadId);
  }

  private textOf(body: string): CommentText {
    return { body, mentions: mentionedIn(body, this.people.value) };
  }

  /** A click with the comment tool puts away an open thread first. */
  private placeAt(at: Point, nodeId?: string): void {
    const { value: opened } = this.opened;
    if (opened && 'threadId' in opened) return this.close();
    if (!may('startComments')) return showToast(NO_NEW_COMMENTS);
    const { scene, pageId } = this.controller;
    const layer = nodeId && scene.pathTo(nodeId).filter((id) => id.length <= MAX_LAYER_ID).at(-1);
    const node = layer ? scene.getNode(layer) : undefined;
    const inside = node && applyMatrix(invertMatrix(node.transform), at);
    this.opened.publish({
      place: {
        ...at,
        pageId: pageId!,
        nodeId: node?.id ?? null,
        nodeX: inside?.x ?? null,
        nodeY: inside?.y ?? null,
      },
    });
  }

  /** Remembers where the pins are, and keeps that for the ones whose layer was deleted. */
  private followLayers(): void {
    let hasLost = false;
    for (const thread of this.threads.value) {
      if (!thread.nodeId) continue;
      if (this.isLayerDeleted(thread)) hasLost ||= this.lastSeen.has(thread.id);
      else {
        const at = this.positionOf(thread);
        if (at) this.lastSeen.set(thread.id, { ...at, pageId: this.controller.pageId! });
      }
    }
    clearTimeout(this.lostTimer);
    if (hasLost) this.lostTimer = setTimeout(() => this.keepLostPlaces(), LOST_LAYER_DELAY_MS);
  }

  private keepLostPlaces(): void {
    for (const thread of this.threads.value) {
      const at = this.lastSeen.get(thread.id);
      if (!at || !this.isLayerDeleted(thread)) continue;
      this.lastSeen.delete(thread.id);
      // Everyone who saw the layer disappear tries this. The first one is enough.
      if (Math.hypot(at.x - thread.x, at.y - thread.y) < 0.01) continue;
      const { nodeId, nodeX, nodeY } = thread;
      this.api
        .change(thread.id, { place: { nodeId, nodeX, nodeY, ...at } })
        .then((changed) => this.accept(changed))
        .catch(() => undefined);
    }
  }

  private closeWhenGone(): void {
    const { value: opened } = this.opened;
    if (opened && 'threadId' in opened && !this.thread(opened.threadId)) this.close();
  }

  /** A link to a thread opens it once, when the file is there. */
  private followLink(): void {
    if (!this.linked || !this.isLoaded || !this.controller.pageId) return;
    const threadId = this.linked;
    this.linked = undefined;
    window.history.replaceState({}, '', window.location.pathname);
    this.show(threadId);
  }

  private async notify(): Promise<void> {
    const [latest] = await loadNotifications();
    if (!latest || latest.read) return;
    const { value: opened } = this.opened;
    const isOpen = opened && 'threadId' in opened && opened.threadId === latest.threadId;
    if (isOpen) return markRead(latest.threadId);
    if (latest.fileId !== this.fileId) return showToast(describeNotification(latest));
    showToast(describeNotification(latest), {
      label: 'View',
      run: () => this.show(latest.threadId),
    });
  }
}
