import { describe, expect, it } from 'vitest';
import { unsentChanges } from './unsent-changes.js';

function memory(limit = Infinity): Storage {
  const items = new Map<string, string>();
  return {
    getItem: (key: string) => items.get(key) ?? null,
    removeItem: (key: string) => void items.delete(key),
    setItem: (key: string, value: string) => {
      if (value.length > limit) throw new Error('Quota exceeded');
      items.set(key, value);
    },
  } as Storage;
}

describe('unsent changes', () => {
  const update = new Uint8Array([0, 1, 254, 255]);

  it('are there for the same person in the same file only', () => {
    const storage = memory();
    unsentChanges('file', 'ann', storage).write([update, update]);
    expect(unsentChanges('file', 'ann', storage).read()).toEqual([update, update]);
    expect(unsentChanges('file', 'ben', storage).read()).toEqual([]);
    expect(unsentChanges('other', 'ann', storage).read()).toEqual([]);
    unsentChanges('file', 'ann', storage).write([]);
    expect(unsentChanges('file', 'ann', storage).read()).toEqual([]);
  });

  it('do not leave older ones behind when there is no room', () => {
    const changes = unsentChanges('file', 'ann', memory(20));
    changes.write([update]);
    changes.write([new Uint8Array(100)]);
    expect(changes.read()).toEqual([]);
  });
});
