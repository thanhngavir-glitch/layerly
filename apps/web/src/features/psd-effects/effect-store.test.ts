import { DEFAULT_LOOK, type Effect, type EffectLook } from '@design-studio/effects';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '../../app/api.js';
import { EffectStore } from './effect-store.js';
import type { EffectsApi } from './effects-api.js';

const newEffect = (id: string, look: Partial<EffectLook> = {}): Effect => ({
  ...{ id, kind: 'picture', name: id, look: { ...DEFAULT_LOOK, ...look }, files: [] },
  facts: { box: { x: 0, y: 0, width: 1, height: 1 } },
});

let server: Effect[];
let deleted: Effect[];
let now = 0;
let told: string[];
let store: EffectStore;
const find = (id: string) => {
  const effect = server.find((each) => each.id === id);
  if (!effect) throw new ApiError(404, 'not_found', 'Gone');
  return effect;
};
const api: EffectsApi = {
  list: async () => structuredClone(server),
  add: async ({ name, look }) => {
    const effect = { ...newEffect(name, look), name };
    server.push(effect);
    return structuredClone(effect);
  },
  change: vi.fn(async (id, { name, look }) => {
    const effect = find(id);
    if (name) effect.name = name;
    effect.look = { ...effect.look, ...look };
    return structuredClone(effect);
  }),
  remove: async (id) => {
    deleted.push(find(id));
    server = server.filter((effect) => effect.id !== id);
  },
  restore: async (id) => {
    const effect = deleted.find((each) => each.id === id)!;
    server.push(effect);
    return structuredClone(effect);
  },
  exportUrl: () => '',
};
const x = (id = 'a') => store.get(id)?.look.x;
const settled = async (check: () => void) => vi.waitFor(check);

beforeEach(async () => {
  server = [newEffect('a'), newEffect('b')];
  deleted = [];
  told = [];
  now = 0;
  vi.mocked(api.change).mockClear();
  store = new EffectStore(
    api,
    (text) => told.push(text),
    () => now,
  );
  store.load();
  await settled(() => expect(store.effects.value).toHaveLength(2));
});

describe('changing an effect', () => {
  it('is seen right away and saved', async () => {
    store.change('a', { look: { x: 5 } });
    expect(x()).toBe(5);
    await settled(() => expect(server[0]!.look.x).toBe(5));
  });

  it('only shows a drag until it ends', async () => {
    store.showDraft('a', { x: 3 });
    store.showDraft('a', { x: 4 });
    expect([x(), store.undoAt]).toEqual([4, undefined]);
    store.showDraft('a', undefined);
    expect(x()).toBe(0);
    expect(api.change).not.toHaveBeenCalled();
  });

  it('takes quick changes of one thing back together', async () => {
    for (const value of [1, 2, 3]) store.change('a', { look: { x: value } }, 'nudge');
    now = 5000;
    store.change('a', { look: { x: 9 } }, 'nudge');
    store.undo();
    expect(x()).toBe(3);
    store.undo();
    expect([x(), store.undoAt]).toEqual([0, undefined]);
    store.redo();
    store.redo();
    expect(x()).toBe(9);
    await settled(() => expect(server[0]!.look.x).toBe(9));
  });

  it('leaves alone what somebody else changed in the meantime', async () => {
    store.change('a', { look: { x: 5 } });
    server[0]!.look = { ...server[0]!.look, opacity: 0.5 };
    store.undo();
    await settled(() => expect(store.get('a')!.look).toMatchObject({ x: 0, opacity: 0.5 }));
  });

  it('brings deleted effects back, and takes added ones away', async () => {
    store.selectedId.publish('a');
    store.remove('a');
    expect([store.get('a'), store.selectedId.value]).toEqual([undefined, undefined]);
    store.undo();
    await settled(() => expect(store.selected?.id).toBe('a'));
    await store.add({ kind: 'picture', name: 'c', look: {}, files: [] });
    store.undo();
    expect(store.get('c')).toBeUndefined();
    store.redo();
    await settled(() => expect(store.get('c')).toBeDefined());
  });

  it('says so when somebody else has deleted it', async () => {
    server = server.filter(({ id }) => id !== 'a');
    store.change('a', { look: { x: 5 } });
    await settled(() => expect(told).toEqual(['This effect is not there any more.']));
    await settled(() => expect(store.effects.value).toHaveLength(1));
  });
});
