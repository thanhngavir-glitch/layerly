import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { fingerprint, isComplete, originOf } from './lineage.js';
import { makeFlatPsd, makePsd, type MadeLayer } from './samples.js';

const digest = (part: Uint8Array) => createHash('sha1').update(part).digest('base64');
const layer = (id: number, left: number, red = 200, more: MadeLayer = {}): MadeLayer => ({
  ...{ id, name: `Layer ${id}`, left, top: 0, right: left + 10, bottom: 10 },
  paint: [red, 20, 30, 255],
  ...more,
});
const read = (layers: MadeLayer[], states?: string[]) =>
  fingerprint(makePsd(60, 20, layers, { states }), digest);
const glow = { effects: { outerGlow: { enabled: true, opacity: 0.5 } } };

describe('where a saved file comes from', () => {
  const older = read([layer(1, 0), layer(2, 10), layer(3, 20)]);

  it.each([
    ['moved', [layer(1, 0), layer(2, 15), layer(3, 20)]],
    ['painted', [layer(1, 0), layer(2, 10, 90), layer(3, 20)]],
    ['added', [layer(1, 0), layer(2, 10), layer(3, 20), layer(4, 30)]],
    ['deleted', [layer(1, 0), layer(3, 20)]],
    ['changed with an effect', [layer(1, 0), layer(2, 10, 200, glow), layer(3, 20)]],
  ])('is seen by a layer that was %s in between', (_, layers) => {
    const current = read(layers);
    // The person who saves also changed something else.
    const work = (from: MadeLayer[]) => read([layer(1, 5, 10), ...from.slice(1)]);
    expect(originOf(work(layers), current, older)).toBe('current');
    const old = [layer(1, 0), layer(2, 10), layer(3, 20)];
    expect(originOf(work(old), current, older)).toBe('older');
  });

  it('is the older version when anything speaks for it', () => {
    const current = read([layer(1, 1), layer(2, 11), layer(3, 21)]);
    expect(originOf(read([layer(1, 1), layer(2, 11), layer(3, 20)]), current, older)).toBe('older');
  });

  it('is unclear when all that differs was changed once more', () => {
    const current = read([layer(1, 0), layer(2, 15), layer(3, 20)]);
    const saved = read([layer(1, 0), layer(2, 17), layer(3, 20)]);
    expect(originOf(saved, current, older)).toBe('unclear');
  });

  it('says nothing about layers that were only hidden, or about files without layers', () => {
    const hidden = [layer(1, 0), layer(2, 10, 200, { hidden: true }), layer(3, 20)];
    expect(originOf(read(hidden), read(hidden), older)).toBe('unclear');
    const flat = (red: number) => fingerprint(makeFlatPsd(8, 8, [red, 0, 0, 255]), digest);
    expect(originOf(flat(1), flat(1), flat(2))).toBe('unclear');
  });

  it('is certain when the file names the version it was made from', () => {
    const first = read([layer(1, 0)], ['a']);
    const second = read([layer(1, 5)], ['a', 'b']);
    expect(originOf(read([layer(1, 9)], ['a', 'b', 'c']), second, first)).toBe('current');
    expect(originOf(read([layer(1, 9)], ['a', 'c']), second, first)).toBe('unclear');
    // An old version that was brought back is part of the history of both.
    expect(originOf(read([layer(1, 9)], ['a', 'b', 'c']), first, second)).toBe('unclear');
  });

  it('works the same way in large documents', () => {
    const large = (left: number) =>
      fingerprint(makePsd(60, 20, [layer(1, left), layer(2, 3)], { isLarge: true }), digest);
    expect(large(4).facts.get('1/box')).toBe('0,4,10,14');
    expect(originOf(large(4), large(4), large(0))).toBe('current');
  });
});

describe('a file that is still being written', () => {
  const files = {
    small: makePsd(60, 20, [layer(1, 0)], { composite: [1, 2, 3, 255] }),
    large: makePsd(60, 20, [layer(1, 0)], { composite: [1, 2, 3, 255], isLarge: true }),
    flat: makeFlatPsd(8, 8, [1, 2, 3, 255]),
  };
  it.each(Object.entries(files))('is told from a finished one: %s', (_, file) => {
    expect(isComplete(file)).toBe(true);
    for (const share of [0, 0.01, 0.3, 0.7, 0.99])
      expect(isComplete(file.slice(0, Math.floor(file.length * share)))).toBe(false);
    // Some programs set the size first and fill the file later.
    expect(isComplete(new Uint8Array(file.length))).toBe(false);
  });
});
