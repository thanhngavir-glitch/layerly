import { Signal } from '@design-studio/editor-engine';
import type { Effect, EffectLook } from '@design-studio/effects';
import { ApiError, errorMessage } from '../../app/api.js';
import { nextStep, type Undoable } from '../psd-viewer/step-order.js';
import type { EffectChange, EffectsApi, NewEffect } from './effects-api.js';

/** A change that the server has not confirmed yet. */
type Pending = { id: string; change: EffectChange };
/** What a person did, with everything that is needed to take it back. */
type Action =
  | { kind: 'change'; id: string; before: EffectChange; after: EffectChange; key?: string }
  | { kind: 'add' | 'remove'; id: string };
type Step = { action: Action; at: number; time: number };

/** Changing the same thing again within this time belongs to the same step. */
const MERGE_MS = 1000;
const GONE = 'This effect is not there any more.';

const withChange = (effect: Effect, { name, look }: EffectChange): Effect => ({
  ...effect,
  ...(name !== undefined && { name }),
  look: { ...effect.look, ...look },
});

/**
 * The effects on one PSD as everybody has them, with what this person is changing right now. It
 * stays while versions of the file come and go.
 */
export class EffectStore implements Undoable {
  /** Undefined until they were loaded for the first time. */
  readonly effects = new Signal<readonly Effect[] | undefined>(undefined);
  readonly failure = new Signal<string | undefined>(undefined);
  readonly selectedId = new Signal<string | undefined>(undefined);
  onStep?: () => void;
  private saved?: readonly Effect[];
  private pending: Pending[] = [];
  /** What it looks like in the middle of a drag. */
  private preview?: Pending;
  private round = 0;
  private requests = 0;
  private undos: Step[] = [];
  private redos: Step[] = [];
  /** Requests are sent one after the other, so that the last change is the one that stays. */
  private lastRequest: Promise<unknown> = Promise.resolve();

  constructor(
    private readonly api: EffectsApi,
    private readonly tell: (text: string) => void,
    private readonly now: () => number = () => performance.now(),
  ) {}

  get(id: string): Effect | undefined {
    return this.effects.value?.find((effect) => effect.id === id);
  }

  get selected(): Effect | undefined {
    const { value } = this.selectedId;
    return value === undefined ? undefined : this.get(value);
  }

  load(): void {
    // What is on its way here would come out older than what is shown.
    if (this.requests > 0) return;
    const mine = (this.round += 1);
    this.api.list().then(
      (effects) => {
        // Something was changed in the meantime, and this answer may not know about it.
        if (mine !== this.round) return;
        this.saved = effects;
        this.failure.publish(undefined);
        this.show();
      },
      (error) => mine === this.round && this.failure.publish(errorMessage(error)),
    );
  }

  // ---- Changing. All of it is shown right away.

  change(id: string, after: EffectChange, key?: string): void {
    this.preview = undefined;
    const effect = this.saved && this.withPending().find((each) => each.id === id);
    if (!effect) return this.show();
    const looks = Object.keys(after.look ?? {}) as (keyof EffectLook)[];
    const before: EffectChange = {
      ...(after.name !== undefined && { name: effect.name }),
      look: Object.fromEntries(looks.map((name) => [name, effect.look[name]])),
    };
    if (JSON.stringify({ look: {}, ...after }) === JSON.stringify(before)) return this.show();
    this.remember({ kind: 'change', id, before, after, key });
    this.send(id, after);
  }

  /** Shows a change without keeping it, for as long as somebody drags. */
  showDraft(id: string, look: Partial<EffectLook> | undefined): void {
    this.preview = look && { id, change: { look } };
    this.show();
  }

  async add(effect: NewEffect): Promise<Effect> {
    const added = await this.api.add(effect);
    this.remember({ kind: 'add', id: added.id });
    this.accept(added);
    return added;
  }

  remove(id: string): void {
    if (!this.get(id)) return;
    this.remember({ kind: 'remove', id });
    this.sendRemoval(id);
  }

  // ---- Taking back

  get undoAt(): number | undefined {
    return this.undos.at(-1)?.at;
  }

  get redoAt(): number | undefined {
    return this.redos.at(-1)?.at;
  }

  dropRedos(): void {
    this.redos = [];
  }

  undo(): void {
    const step = this.undos.pop();
    if (!step) return;
    this.redos.push(step);
    // What comes next is a step of its own, also when it follows quickly.
    const last = this.undos.at(-1);
    if (last) last.time = -Infinity;
    const { action } = step;
    if (action.kind === 'change') this.send(action.id, action.before);
    else if (action.kind === 'add') this.sendRemoval(action.id);
    else this.sendReturn(action.id);
  }

  redo(): void {
    const step = this.redos.pop();
    if (!step) return;
    this.undos.push({ ...step, time: -Infinity });
    const { action } = step;
    if (action.kind === 'change') this.send(action.id, action.after);
    else if (action.kind === 'add') this.sendReturn(action.id);
    else this.sendRemoval(action.id);
  }

  private remember(action: Action): void {
    const time = this.now();
    const last = this.undos.at(-1);
    if (
      last?.action.kind === 'change' &&
      action.kind === 'change' &&
      action.key !== undefined &&
      last.action.key === action.key &&
      last.action.id === action.id &&
      time - last.time <= MERGE_MS
    ) {
      last.action = { ...action, before: last.action.before };
      last.time = time;
    } else this.undos.push({ action, at: nextStep(), time });
    this.redos = [];
    this.onStep?.();
  }

  // ---- The server

  private send(id: string, change: EffectChange): void {
    if (!this.get(id)) return this.tell(GONE);
    const mine = { id, change };
    this.pending.push(mine);
    this.show();
    this.request(
      () => this.api.change(id, change),
      (changed) => this.accept(changed as Effect),
      () => (this.pending = this.pending.filter((each) => each !== mine)),
    );
  }

  private sendRemoval(id: string): void {
    this.saved = this.saved?.filter((effect) => effect.id !== id);
    this.show();
    this.request(() => this.api.remove(id));
  }

  private sendReturn(id: string): void {
    this.request(
      () => this.api.restore(id),
      (effect) => {
        this.accept(effect as Effect);
        this.selectedId.publish(id);
      },
    );
  }

  private request(
    work: () => Promise<unknown>,
    accept: (answer: unknown) => void = () => undefined,
    settle: () => void = () => undefined,
  ): void {
    this.round += 1;
    this.requests += 1;
    this.lastRequest = this.lastRequest.then(work).then(
      (answer) => {
        settle();
        this.requests -= 1;
        accept(answer);
        // What others changed at the same time is asked for once everything here is saved.
        if (this.requests === 0) this.load();
      },
      (error: unknown) => {
        settle();
        this.requests -= 1;
        const isGone = error instanceof ApiError && error.status === 404;
        this.tell(isGone ? GONE : errorMessage(error));
        this.show();
        if (this.requests === 0) this.load();
      },
    );
  }

  private accept(effect: Effect): void {
    this.round += 1;
    const all = this.saved ?? [];
    this.saved = all.some(({ id }) => id === effect.id)
      ? all.map((other) => (other.id === effect.id ? effect : other))
      : [...all, effect];
    this.show();
  }

  private withPending(): readonly Effect[] {
    const changes = [...this.pending, ...(this.preview ? [this.preview] : [])];
    if (changes.length === 0) return this.saved!;
    return this.saved!.map((effect) =>
      changes
        .filter(({ id }) => id === effect.id)
        .reduce((all, { change }) => withChange(all, change), effect),
    );
  }

  private show(): void {
    if (!this.saved) return;
    this.effects.publish(this.withPending());
    const { value } = this.selectedId;
    if (value !== undefined && !this.get(value)) this.selectedId.publish(undefined);
  }
}
