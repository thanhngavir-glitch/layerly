import { describe, expect, it } from 'vitest';
import {
  inspectEffect,
  readAtlasInfo,
  readSkeletonInfo,
  runtimeFor,
  type EffectKind,
  type FileRole,
} from './index.js';
import { makeGif, makePng, makeSpine, makeWebp, type MadeSpine } from './samples.js';

const RED = [255, 0, 0, 255] as const;
const frame = { width: 20, height: 10, color: RED, duration: 50 };
const moving = makeWebp({ width: 20, height: 10, frames: [frame, frame, frame] });
const png = (width = 20, height = 10) => makePng(width, height, () => RED);

type Made = [role: FileRole, name: string, content: Buffer];
const inspect = (kind: EffectKind, files: Made[]) =>
  inspectEffect(
    kind,
    files.map(([role, name, content]) => ({
      ...{ role, name, size: content.length },
      read: async (length) => content.subarray(0, length),
    })),
  );
const spine = (made?: MadeSpine): Made[] => {
  const { skeleton, atlas, pages } = makeSpine(made);
  return [
    ['skeleton', skeleton.name, skeleton.content],
    ['atlas', atlas.name, atlas.content],
    ...pages.map(({ name, content }): Made => ['page', name, content]),
  ];
};

describe('an animated picture', () => {
  it('has its pivot in the middle', async () => {
    expect(await inspect('picture', [['picture', 'glow.webp', moving]])).toEqual({
      box: { x: -10, y: -5, width: 20, height: 10 },
      ...{ frames: 3, duration: 0.15 },
    });
  });

  it('has to move', async () => {
    const still = makeGif({ width: 20, height: 10, frames: [frame] });
    await expect(inspect('picture', [['picture', 'a.gif', still]])).rejects.toThrow(
      '“a.gif” is not animated',
    );
  });
});

describe('a sequence', () => {
  it('is as large as its pictures', async () => {
    const files = [1, 2, 3].map((number): Made => ['frame', `glow_${number}.png`, png()]);
    expect(await inspect('sequence', files)).toMatchObject({ box: { width: 20 }, frames: 3 });
  });

  it('needs PNG files of one size', async () => {
    const first: Made = ['frame', '1.png', png()];
    await expect(inspect('sequence', [first])).rejects.toThrow('at least two');
    await expect(inspect('sequence', [first, ['frame', '2.png', png(21)]])).rejects.toThrow(
      '“2.png” has another size than “1.png”',
    );
    await expect(inspect('sequence', [first, ['frame', '2.png', moving]])).rejects.toThrow(
      '“2.png” is not a PNG picture',
    );
  });
});

describe('Spine', () => {
  it.each(['3.8.99', '4.2.40'])('%s is accepted with all of its pictures', async (version) => {
    expect(await inspect('spine', spine({ version, pages: 2 }))).toEqual({
      ...{ box: { x: -32, y: -32, width: 128, height: 64 }, spine: version },
    });
  });

  it('says which pictures are missing', async () => {
    const files = spine({ pages: 3 });
    await expect(inspect('spine', files.slice(0, 4))).rejects.toThrow('the picture sample3.png,');
    await expect(inspect('spine', files.slice(0, 3))).rejects.toThrow(': sample2.png, sample3.png');
    await expect(inspect('spine', files.slice(0, 1))).rejects.toThrow('atlas of the skeleton');
    await expect(inspect('spine', files.slice(1))).rejects.toThrow('skeleton is missing');
  });

  it.each(['3.7.94', '4.0.64', '4.1.24', '4.3.01'])('%s is refused by name', async (version) => {
    await expect(inspect('spine', spine({ version }))).rejects.toThrow(
      `exported from Spine ${version}. Only 3.8 and 4.2`,
    );
    expect(() => runtimeFor(version)).toThrow();
  });

  it('reads the version of binary files, old and new', () => {
    const text = (value: string) => Buffer.from([value.length + 1, ...Buffer.from(value)]);
    const box = Buffer.alloc(16);
    [-10, -20, 30, 40].forEach((value, index) => box.writeFloatBE(value, index * 4));
    const expected = { isBinary: true, box: { x: -10, y: -20, width: 30, height: 40 } };
    const old = Buffer.concat([text('a hash of 3.8'), text('3.8.99'), box]);
    expect(readSkeletonInfo(old)).toEqual({ version: '3.8.99', ...expected });
    const recent = Buffer.concat([Buffer.alloc(8, 7), text('4.2.40'), box]);
    expect(readSkeletonInfo(recent)).toEqual({ version: '4.2.40', ...expected });
    expect(() => readSkeletonInfo(recent.subarray(0, 20))).toThrow('not a Spine skeleton');
    expect(() => readSkeletonInfo(Buffer.from('{"bones":[]}'))).toThrow('not a Spine skeleton');
    expect(() => readSkeletonInfo(Buffer.from('{"bones":'))).toThrow('damaged');
  });

  it('knows whether the colors of an atlas are premultiplied', () => {
    const atlas = (isPremultiplied: boolean) =>
      readAtlasInfo(makeSpine({ isPremultiplied }).atlas.content.toString());
    expect(atlas(true)).toMatchObject({ isPremultiplied: true });
    expect(atlas(false)).toEqual({
      pages: [{ name: 'sample.png', width: 64, height: 64 }],
      isPremultiplied: false,
    });
    expect(() => readAtlasInfo('just: a text\nwith lines')).toThrow('not an atlas');
  });
});

describe('any other file', () => {
  it('needs an animated picture that shows it', async () => {
    const file: Made = ['attachment', 'fire.unitypackage', Buffer.from('anything')];
    await expect(inspect('file', [file])).rejects.toThrow('cannot be played here');
    const shown = await inspect('file', [file, ['picture', 'fire.webp', moving]]);
    expect(shown).toMatchObject({ frames: 3 });
    await expect(inspect('picture', [file])).rejects.toThrow('does not belong');
  });
});
