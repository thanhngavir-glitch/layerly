import { describe, expect, it } from 'vitest';
import { NOTHING, select, toggle } from './selection.js';

const ORDER = ['a', 'b', 'c', 'd', 'e'];
const KEYS = { shiftKey: false, metaKey: false, ctrlKey: false };
const SHIFT = { ...KEYS, shiftKey: true };
const idsOf = ({ ids }: { ids: ReadonlySet<string> }) => [...ids].sort().join('');

describe('selecting files', () => {
  it('takes one with a click, and more with the key for that', () => {
    const one = select(NOTHING, 'b', ORDER, KEYS);
    expect(idsOf(one)).toBe('b');
    const two = select(one, 'd', ORDER, { ...KEYS, metaKey: true });
    expect(idsOf(two)).toBe('bd');
    expect(idsOf(select(two, 'b', ORDER, { ...KEYS, ctrlKey: true }))).toBe('d');
    expect(idsOf(select(two, 'e', ORDER, KEYS))).toBe('e');
  });

  it('takes everything in between with Shift, from the same start in both directions', () => {
    const start = select(NOTHING, 'c', ORDER, KEYS);
    const down = select(start, 'e', ORDER, SHIFT);
    expect(idsOf(down)).toBe('cde');
    expect(idsOf(select(down, 'a', ORDER, SHIFT))).toBe('abc');
  });

  it('begins again when the start is not there any more', () => {
    const start = select(NOTHING, 'c', ORDER, KEYS);
    expect(idsOf(select(start, 'e', ['a', 'b', 'e'], SHIFT))).toBe('e');
    expect(idsOf(toggle(toggle(NOTHING, 'a'), 'a'))).toBe('');
  });
});
