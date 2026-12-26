import {
  countOutside,
  entryOf,
  NodeMemory,
  planSave,
  stampOf,
  withNewWords,
  type Baseline,
  type NewWords,
  type NoticeGroup,
  type Plan,
  type PsdEntry,
  type Refusal,
} from '@design-studio/psd-design';
import { Signal, type EditorController } from '@design-studio/editor-engine';
import { api, ApiError, errorMessage, send } from '../../app/api.js';
import { blobUrl } from '../../app/blobs.js';
import { filePath } from '../../app/links.js';
import { may } from '../../app/roles.js';
import { navigate } from '../../app/router.js';
import { showToast } from '../../ui/Toast.js';

type Person = { id: string; name: string };
export type SaveStep = 'waiting' | 'reading' | 'drawing' | 'writing' | 'checking';
type SaveOutcome = { id: string } & (
  | { type: 'saved'; version: number; isConflict: boolean }
  | { type: 'ask'; notices: NoticeGroup[]; digest: string }
  | { type: 'refused'; refusals: Refusal[] }
  | { type: 'failed'; message: string }
);
/** The PSD that the open design file belongs to, as the server knows it. */
export type PsdState = {
  psd: { id: string; projectId: string; name: string; isGone: boolean };
  base: { hash: string; version: number };
  baseline: Baseline;
  newer?: { version: number; by: Person | null; isReady: boolean };
  saved?: { by: Person | null; at: string };
  job?: { id: string; by: Person; step: SaveStep };
  outcome?: SaveOutcome;
};
type Answer = { design: (Omit<PsdState, 'baseline'> & { baseline?: Baseline }) | null };
export type SaveQuestion =
  | { type: 'ask'; notices: NoticeGroup[]; digest: string; beside: boolean }
  | { type: 'refused'; refusals: readonly Refusal[] }
  | { type: 'failed'; message: string }
  | { type: 'newer' };
type SaveWishes = { agreed?: string; beside?: boolean };

const NEWS = 'psd_design';
const CHECK_DELAY_MS = 250;
type Open = Pick<Plan, 'changes' | 'refusals'> & {
  /** Layers that are next to the PSD, and never go into it. */
  outside: number;
};
const NOTHING: Open = { changes: 0, refusals: [], outside: 0 };

/** What connects an open design file with its PSD. Most files have none, and nothing happens. */
export class PsdLink {
  readonly state = new Signal<PsdState | undefined>(undefined);
  /** What is not in the PSD yet. */
  readonly open = new Signal(NOTHING);
  /** Something that the person has to read or decide. */
  readonly question = new Signal<SaveQuestion | undefined>(undefined);
  /** From the moment somebody here presses the button until the server has the job. */
  readonly isStarting = new Signal(false);
  /** The layer whose words are wanted in the panel. */
  readonly wanted = new Signal<string | undefined>(undefined);
  private readonly path: string;
  private readonly stopListening: () => void;
  /** Why layers cannot be resized, by layer. */
  private readonly fixed = new Map<string, string>();
  /** Exists from the moment it is known that there is a PSD. */
  private memory?: NodeMemory;
  private loading?: Promise<void>;
  private isStale = false;
  private timer?: ReturnType<typeof setTimeout>;
  /** Whether the words that are being drawn could be. */
  private words = Promise.resolve(true);
  /** The save that was started here. */
  private own?: { id: string; beside: boolean };

  constructor(
    fileId: string,
    private readonly controller: EditorController,
    /** Waits until the server has every change. Returns whether it has. */
    private readonly sendChanges: () => Promise<boolean>,
  ) {
    this.path = `/api/files/${fileId}/psd`;
    this.stopListening = controller.store.onChange(() => this.checkSoon());
  }

  dispose(): void {
    clearTimeout(this.timer);
    this.stopListening();
    this.memory?.dispose();
  }

  receive(event: string, payload: unknown): void {
    if (event !== NEWS) return;
    const { step } = (payload ?? {}) as { step?: SaveStep };
    const state = this.state.value;
    if (step && state?.job) this.state.publish({ ...state, job: { ...state.job, step } });
    else void this.load();
  }

  /** Asks the server again. What is asked while it answers leads to one more question. */
  load(): Promise<void> {
    this.isStale = true;
    this.loading ??= (async () => {
      while (this.isStale) {
        this.isStale = false;
        // Without an answer everything stays as it is until the next time.
        await this.fetchState().catch(() => undefined);
      }
    })().finally(() => (this.loading = undefined));
    return this.loading;
  }

  private async fetchState(): Promise<void> {
    const before = this.state.value;
    const known = before ? `?known=${before.base.hash}` : '';
    const { design } = await api<Answer>(`${this.path}${known}`);
    const baseline = design?.baseline ?? before?.baseline;
    if (!design || !baseline) return;
    this.state.publish({ ...design, baseline });
    if (!before) this.connect();
    this.check();
    const { outcome } = design;
    if (!outcome || outcome.id !== this.own?.id) return;
    const { beside } = this.own;
    this.own = undefined;
    this.finish(outcome, beside);
  }

  private connect(): void {
    const { controller } = this;
    controller.host['save-to-psd'] = () => void this.save();
    controller.isFixed = (id) => this.fixed.has(id);
    controller.openLayer = (id) => {
      const entry = this.entryOf(id);
      if (!entry) return false;
      if (entry.texts.length > 0) this.wanted.publish(id);
      // Its points would only make a plain shape of it.
      return true;
    };
  }

  // ---- What is not in the PSD yet

  private checkSoon(): void {
    if (!this.state.value) return;
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.check(), CHECK_DELAY_MS);
  }

  private check(): void {
    clearTimeout(this.timer);
    const { controller, fixed } = this;
    const { baseline } = this.state.value!;
    this.memory ??= new NodeMemory(controller.store);
    const { changes, refusals, layers } = planSave(this.memory, baseline);
    fixed.clear();
    fixed.set(baseline.frame, 'The size of the PSD cannot be changed here.');
    for (const { node, entry } of layers) {
      const reason = entry && (entry.limits.size ?? entry.limits.move);
      if (!reason) continue;
      fixed.set(node, reason);
      let around = controller.store.parentOf(node);
      for (; around && !fixed.has(around); around = controller.store.parentOf(around))
        fixed.set(around, `It contains “${entry.properties.name ?? 'a layer'}”. ${reason}`);
    }
    const outside = countOutside(controller.store, baseline);
    this.open.publish({ changes, refusals, outside });
    controller.invalidate();
  }

  /** Why one of these layers can only be moved. */
  whyFixed(ids: readonly string[]): string | undefined {
    return ids.map((id) => this.fixed.get(id)).find(Boolean);
  }

  entryOf(id: string): PsdEntry | undefined {
    const { store } = this.controller;
    return this.state.value && entryOf(store, this.state.value.baseline, id);
  }

  // ---- Words

  /** Shows a layer with other words. The server draws it with the fonts and effects of the PSD. */
  setWords(id: string, words: Record<string, string>): Promise<void> {
    const work = this.words.then(() => this.drawWords(id, words));
    const settled = work.then(
      () => true,
      () => false,
    );
    this.words = settled;
    // What did not work is told next to the words, and does not matter later.
    void settled.then(() => {
      if (this.words === settled) this.words = Promise.resolve(true);
    });
    return work;
  }

  private async drawWords(id: string, words: Record<string, string>): Promise<void> {
    const { controller } = this;
    const { store } = controller;
    const { node, link } = this.entryOf(id)!;
    const { base, ...picture } = await send<Omit<NewWords, 'words' | 'from'> & { base: string }>(
      'POST',
      `${this.path}/words`,
      { node, link, words },
    );
    // So that the layer is never empty while the browser gets its picture.
    await fetch(blobUrl(picture.hash)).then((response) => response.arrayBuffer());
    const entry = this.entryOf(id);
    if (!store.getNode(id, false)) return;
    const { baseline } = this.state.value!;
    const change =
      entry && withNewWords(store, baseline, entry, id, { words, ...picture, from: stampOf(base) });
    if (!change) throw new ApiError(409, 'newer_version', 'The PSD changed. Please try again.');
    controller.commands.edit([id], () => change);
  }

  // ---- Saving

  /** Why this person cannot save now. */
  whyNot(): string | undefined {
    const { psd, baseline, job } = this.state.value!;
    if (!may('writeLibrary'))
      return 'Your role can change this design, but not save it to the PSD. Ask somebody with the role Admin, Boss, Lead or Art.';
    if (psd.isGone) return 'This PSD is not in the library any more.';
    if (baseline.problem) return `This PSD cannot be changed here. ${baseline.problem}`;
    return job && `${job.by.name} is saving this design right now.`;
  }

  async save({ agreed, beside = false }: SaveWishes = {}): Promise<void> {
    if (!this.state.value || this.isStarting.value) return;
    const reason = this.whyNot();
    if (reason) return showToast(reason);
    this.question.publish(undefined);
    this.isStarting.publish(true);
    try {
      if (!(await this.collect())) return;
      if (this.state.value.newer && !beside) return this.question.publish({ type: 'newer' });
      const { changes, refusals } = this.open.value;
      if (refusals.length > 0) return this.question.publish({ type: 'refused', refusals });
      if (changes === 0) return showToast('Everything is in the PSD already.');
      const { id } = await send<{ id: string }>('POST', `${this.path}/save`, { agreed, beside });
      this.own = { id, beside };
      await this.load();
    } catch (error) {
      await this.load();
      if (error instanceof ApiError && error.code === 'newer_version')
        this.question.publish({ type: 'newer' });
      else showToast(errorMessage(error));
    } finally {
      this.isStarting.publish(false);
    }
  }

  /** Waits until everything that was done here is on the server. */
  private async collect(): Promise<boolean> {
    if (!(await this.words)) {
      showToast('A text could not be drawn, so nothing was saved.');
      return false;
    }
    const isThere = await this.sendChanges();
    if (isThere) this.check();
    else showToast('You are offline. Your changes are kept here, but they cannot be saved yet.');
    return isThere;
  }

  private finish(outcome: SaveOutcome, beside: boolean): void {
    if (outcome.type === 'ask') this.question.publish({ ...outcome, beside });
    else if (outcome.type === 'refused') this.question.publish(outcome);
    else if (outcome.type === 'failed')
      this.question.publish(this.state.value!.newer && !beside ? { type: 'newer' } : outcome);
    else if (outcome.isConflict)
      showToast(
        `Saved as version ${outcome.version}, beside the newer one. This design shows the newer one now.`,
      );
    else showToast(`Saved to the PSD as version ${outcome.version}.`);
  }

  /** Shows the current version of the PSD. What was changed here goes to a file of its own. */
  async takeNewest(): Promise<void> {
    this.question.publish(undefined);
    this.isStarting.publish(true);
    try {
      if (!(await this.collect())) return;
      const { copy } = await send<{ copy: string | null }>('POST', `${this.path}/take`);
      await this.load();
      const text = `This design shows version ${this.state.value!.base.version} now.`;
      if (!copy) return showToast(text);
      const run = () => navigate(filePath(copy));
      showToast(`${text} Your changes are in a file of their own.`, { label: 'Open', run });
    } catch (error) {
      showToast(errorMessage(error));
    } finally {
      this.isStarting.publish(false);
    }
  }
}
