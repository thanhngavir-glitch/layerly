/// <reference types="node" />
import { readFileSync } from 'node:fs';
import { DocumentStore } from '@design-studio/document';
import { toDesignNodes, type DesignNode, type Pixels, type PsdNode } from '@design-studio/psd-io';
import { openPsd } from '@design-studio/psd-io/read';
import { findSamples } from '@design-studio/psd-io/samples';
import { composeArea, convertPsd, toImage } from '@design-studio/psd-render';
import { drawImage, loadCanvasKit, PictureLibrary } from '@design-studio/renderer-canvaskit';
import { SceneGraph } from '@design-studio/scene';
import { PNG } from 'pngjs';
import { describe, expect, it } from 'vitest';
import { toFrame, toTrees, type StoredPicture } from './design-tree.js';

const samples = findSamples();
const LIMIT = 0.005;

/** The part of the pixels that are off by more than 25 of 255 levels, both on white. */
function difference(a: Pixels, b: Pixels): number {
  let count = 0;
  const onWhite = ({ data }: Pixels, at: number, channel: number) =>
    255 + ((data[at + channel]! - 255) * data[at + 3]!) / 255;
  for (let at = 0; at < a.data.length; at += 4)
    if ([0, 1, 2].some((each) => Math.abs(onWhite(a, at, each) - onWhite(b, at, each)) > 25))
      count += 1;
  return count / (a.width * a.height);
}

describe.skipIf(samples.length === 0)('documents of the team as design files', () => {
  it.each(samples)('$code looks the same', { timeout: 60_000 }, async ({ code, path }) => {
    const plain = await loadCanvasKit();
    const source = openPsd(new Uint8Array(readFileSync(path)));
    const images = new Map<string, any>();
    const keep = (pixels: Pixels) => {
      const hash = String(images.size);
      images.set(hash, toImage(plain, pixels));
      return hash;
    };
    const { width, height, children } = await convertPsd(plain, source, {
      store: async (pixels) => ({ hash: keep(pixels), bytes: 0 }),
    });
    const size = { width, height };
    const design = toDesignNodes(children);
    const merge = (node: DesignNode, nodes: readonly PsdNode[]): StoredPicture | undefined => {
      const isVisible = ({ visible }: PsdNode) => visible;
      const image = ({ hash }: { hash: string }) => images.get(hash);
      const drawn = composeArea(plain, nodes, node, { image, isVisible }, { trim: true });
      return drawn && { ...drawn, hash: keep(drawn) };
    };
    const trees = toTrees(design.nodes, (node) =>
      node.picture?.kind === 'merged'
        ? merge(node, node.picture.nodes)
        : { ...node, hash: node.picture!.hash },
    );

    const store = new DocumentStore(1);
    let frame = '';
    store.transact('test', () => {
      const page = store.createNode('PAGE', undefined, { name: 'Page 1' });
      frame = store.createTree(toFrame('Document', size, trees), page);
    });
    const scene = new SceneGraph(store);
    scene.rebuild();
    const { nodes, area } = scene.cutOut([frame])!;
    expect(area).toEqual({ x: 0, y: 0, ...size });
    // There is no canvas element here to read a picture from.
    const read = { value: (image: any) => image.makeCopyWithDefaultMipmaps() };
    const ck = Object.create(plain, { MakeImageFromCanvasImageSource: read });
    const used = new Set(nodes.flatMap(({ fills }) => fills?.[0]?.image?.hash ?? []));
    const pictures = new PictureLibrary(
      ck,
      async (hash) => {
        const image = images.get(hash);
        return { source: image, width: image.width(), height: image.height() };
      },
      () => {},
    );
    const all = [...images.values()].map((image) => image.width() * image.height());
    const shown = [...used].map((hash) => images.get(hash).width() * images.get(hash).height());
    const total = (areas: number[]) => areas.reduce((sum, each) => sum + each, 0) / 1e6;
    await pictures.ready(used);
    const png = PNG.sync.read(Buffer.from(drawImage(ck, { nodes, area, scale: 1 }, pictures)));
    const drawn = { ...size, data: new Uint8ClampedArray(png.data) };
    const part = difference(drawn, source.readComposite()!);
    pictures.dispose();
    for (const image of images.values()) image.delete();
    console.log(
      `${code}: ${(part * 100).toFixed(4)} % differ, ${size.width} × ${size.height}, ` +
        `${used.size} pictures shown with ${total(shown).toFixed(1)} MP, ` +
        `${all.length} in all with ${total(all).toFixed(1)} MP, largest ${total([Math.max(...all)]).toFixed(1)} MP`,
    );
    expect(part).toBeLessThan(LIMIT);
  });
});
