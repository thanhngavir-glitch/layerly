import { readFileSync } from 'node:fs';
import { findNode, intersectRect, toDesignNodes, type Pixels } from '@design-studio/psd-io';
import { openPsd } from '@design-studio/psd-io/read';
import { findSamples } from '@design-studio/psd-io/samples';
import { describe, expect, it } from 'vitest';
import { composeArea, convertPsd, toImage } from './index.js';
import { loadCanvasKit } from './node.js';
import { drawDesign } from './test-design.js';

const samples = findSamples();

/** The part of the pixels that are off by more than 25 of 255 levels, both on white. */
function difference(a: Pixels, b: Pixels, isLeftOut?: (x: number, y: number) => boolean): number {
  let count = 0;
  const onWhite = ({ data }: Pixels, at: number, channel: number) =>
    255 + ((data[at + channel]! - 255) * data[at + 3]!) / 255;
  for (let at = 0; at < a.data.length; at += 4)
    if (
      !isLeftOut?.((at / 4) % a.width, Math.floor(at / 4 / a.width)) &&
      [0, 1, 2].some((channel) => Math.abs(onWhite(a, at, channel) - onWhite(b, at, channel)) > 25)
    )
      count += 1;
  return count / (a.width * a.height);
}

describe.skipIf(samples.length === 0)('documents of the team', () => {
  it.each(samples)(
    '$code looks as it does in Photoshop',
    { timeout: 60_000 },
    async ({ code, path }) => {
      const ck = await loadCanvasKit();
      const source = openPsd(new Uint8Array(readFileSync(path)));
      const images = new Map<string, any>();
      const { width, height, children } = await convertPsd(ck, source, {
        store: async (pixels) => {
          const hash = String(images.size);
          images.set(hash, toImage(ck, pixels));
          return { hash, bytes: 0 };
        },
      });
      const area = { x: 0, y: 0, width, height };
      const image = ({ hash }: { hash: string }) => images.get(hash);
      const all = composeArea(ck, children, area, { image, isVisible: ({ visible }) => visible })!;
      const design = toDesignNodes(children);
      const redrawn = drawDesign(ck, design.nodes, area, image);
      for (const image of images.values()) image.delete();
      const part = difference(all, source.readComposite()!);
      console.log(`${code}: ${(part * 100).toFixed(4)} % of the pixels differ`);
      expect(part).toBeLessThan(0.0005);
      const changed = difference(redrawn, all);
      const merged = design.notes.filter(({ layers }) => layers > 1);
      console.log(
        `${code}: ${(changed * 100).toFixed(4)} % differ as a design, ` +
          `${merged.map(({ reason, layers }) => `${layers} layers merged for ${reason}`).join(', ') || 'nothing merged'}`,
      );
      expect(changed).toBeLessThan(0.002);
      // An editor mixes the soft edges of letters in the ordinary way. Nothing else differs.
      const letters = design.notes
        .filter(({ reason }) => reason === 'text-edges')
        .map(({ id }) => findNode(children, id)!.node.frame);
      const isLetter = (x: number, y: number) =>
        letters.some((box) => intersectRect(box, { x, y, width: 1, height: 1 }));
      expect(difference(redrawn, all, isLetter)).toBe(0);
    },
  );
});
