/** Draws layers for a PSD. Runs in the process that reads the files. */
import { join } from 'node:path';
import { DocumentStore } from '@design-studio/document';
import { crop, nodesOfPicture, unionRect, visibleBounds, type Rect } from '@design-studio/psd-io';
import { openPsd } from '@design-studio/psd-io/read';
import {
  joined,
  writeStructure,
  type PlacedPixels,
  type PsdStructure,
} from '@design-studio/psd-io/save';
import type { LayerPainter } from '@design-studio/psd-design/server';
import {
  composeArea,
  convertPsd,
  convertText,
  drawPixels,
  drawText,
  shownFrame,
  toImage,
  transformPixels,
} from '@design-studio/psd-render';
import { bundledFonts, ParagraphShaper, ScenePainter } from '@design-studio/renderer-canvaskit';
import { SceneGraph } from '@design-studio/scene';
import type { RenderNode } from '@design-studio/renderer-api';
import sharp from 'sharp';
import { readFont, type FontFile } from './font-files.js';

export type Fonts = {
  /** Those of the PSD, by their PostScript names. */
  named: Record<string, FontFile>;
  /** The folder with those that come with the app. */
  bundled: string;
};

const nothing = () => undefined;

/** What the texts of a PSD need. New layers need the design file as well. */
export function openWordPainter(ck: any, { named }: Fonts) {
  const sources = Object.keys(named).map((family) => ({ family, weight: 400, url: family }));
  const read = (family: string) => readFont(named[family]!);
  const shaper = new ParagraphShaper(ck, { sources, fallbacks: [] }, read, nothing);
  return {
    words: (text) => drawText(ck, shaper, text),
    resized: (pixels, matrix) => transformPixels(ck, pixels, matrix),
  } satisfies Partial<LayerPainter>;
}

/** `pictures` is the folder with the pictures of the design file, by their hashes. */
export function openLayerPainter(
  ck: any,
  fonts: Fonts,
  design: { store: DocumentStore; frame: string; pictures: string },
): LayerPainter {
  const options = bundledFonts(fonts.bundled);
  const read = (path: string) => readFont({ path });
  const shaper = new ParagraphShaper(ck, options, read, nothing);
  // Letters of another font would be drawn, but Photoshop would not know about them.
  const strict = new ParagraphShaper(
    ck,
    { ...options, fallbacks: [], lastResort: undefined },
    read,
    nothing,
  );
  const scene = openScene(design.store, design.frame);
  scene.graph.setTextShaper(shaper);

  /** A layer on its own, as it looks when it is switched on. */
  const cutOut = async (id: string) => {
    scene.show(id);
    const cut = () => {
      scene.graph.rebuild();
      return scene.graph.cutOut([id]);
    };
    // Texts have another size once their fonts are there.
    for (const { text } of partsOf(cut()?.nodes ?? []))
      if (text) await prepare(shaper, text, options.lastResort);
    scene.graph.setTextShaper(shaper);
    return cut();
  };

  return {
    ...openWordPainter(ck, fonts),
    text: async (id) => {
      const [node] = (await cutOut(id))?.nodes ?? [];
      if (!node?.text) return undefined;
      const { text: block, transform: matrix } = node;
      return convertText(ck, strict, { block, matrix });
    },
    picture: async (id) => {
      const layer = await cutOut(id);
      if (!layer) return undefined;
      const { nodes, area } = layer;
      const [x, y] = [Math.floor(area.x + 0.01), Math.floor(area.y + 0.01)];
      const width = Math.max(1, Math.ceil(area.x + area.width - 0.01) - x);
      const height = Math.max(1, Math.ceil(area.y + area.height - 0.01) - y);
      const images = await loadPictures(ck, design.pictures, nodes);
      const painter = new ScenePainter(ck, { get: (hash) => images.get(hash) }, shaper);
      try {
        painter.apply({ upsert: nodes, remove: [], order: nodes.map((node) => node.id) });
        const pixels = drawPixels(ck, { x: 0, y: 0, width, height }, (canvas) =>
          painter.paint(canvas, { x, y, zoom: 1, width, height }),
        );
        const seen = visibleBounds(pixels);
        return seen && { ...crop(pixels, seen), x: x + seen.x, y: y + seen.y };
      } finally {
        painter.dispose();
        for (const { image } of images.values()) image.delete();
      }
    },
  };
}

async function prepare(
  shaper: ParagraphShaper,
  text: NonNullable<RenderNode['text']>,
  lastResort: string | undefined,
) {
  await shaper.prepare(text);
  // Only a text that was put into lines tells whether it needs the font for all other signs.
  if (!shaper.isReady(text) && lastResort) await shaper.fonts.load(lastResort, 400);
}

const partsOf = (nodes: readonly RenderNode[]): RenderNode[] =>
  nodes.flatMap((node) => [node, ...partsOf(node.content ?? [])]);

/** The design file with the frame of the PSD in the corner, so that places are those of the PSD. */
function openScene(store: DocumentStore, frame: string) {
  const page = store.getChildren().find((id) => store.typeOf(id) === 'PAGE')!;
  store.moveNode(frame, page);
  const { width, height } = store.getNode(frame, false)!.properties.bounds;
  store.setProperty(frame, 'bounds', { x: 0, y: 0, width, height });
  store.clearProperty(frame, 'transform');
  const graph = new SceneGraph(store);
  graph.setPage(page);
  const show = (id: string) => {
    store.setProperty(id, 'opacity', 1);
    for (let at: string | null = id; at && at !== page; at = store.parentOf(at))
      store.setProperty(at, 'visible', true);
    store.doc.commit();
  };
  return { graph, show };
}

async function loadPictures(ck: any, folder: string, nodes: readonly RenderNode[]) {
  const images = new Map<string, { image: any; width: number; height: number }>();
  for (const { fills = [], stroke } of partsOf(nodes))
    for (const { image: fill } of [...fills, ...(stroke?.paints ?? [])]) {
      if (!fill || images.has(fill.hash)) continue;
      const picture = sharp(join(folder, fill.hash)).autoOrient().toColorspace('srgb');
      const { data, info } = await picture
        .ensureAlpha()
        .raw()
        .toBuffer({ resolveWithObject: true });
      const { width, height } = info;
      images.set(fill.hash, { image: toImage(ck, { width, height, data }), width, height });
    }
  return images;
}

/** What a design file shows of layers that are alone in a document, with their effects. */
export async function drawLayers(
  ck: any,
  file: PsdStructure,
  kind: 'layer' | 'merged',
): Promise<PlacedPixels | undefined> {
  const source = openPsd(joined(writeStructure(file, { isForDrawing: true })));
  const drawn = new Map<string, PlacedPixels>();
  const images = new Map<string, any>();
  try {
    const { children } = await convertPsd(ck, source, {
      store: async (pixels) => {
        const hash = String(drawn.size);
        drawn.set(hash, { x: 0, y: 0, ...pixels });
        return { hash, bytes: 0 };
      },
    });
    if (kind === 'layer') {
      const { picture } = children[0]!;
      return picture && { ...drawn.get(picture.hash)!, x: picture.x, y: picture.y };
    }
    const nodes = nodesOfPicture(children);
    const isVisible = ({ visible }: { visible: boolean }) => visible;
    const area = nodes
      .filter(({ clipped }) => !clipped)
      .reduce<
        Rect | undefined
      >((all, node) => unionRect(all, shownFrame(node, isVisible)), undefined);
    if (!area) return undefined;
    const image = ({ hash }: { hash: string }) => {
      if (!images.has(hash)) images.set(hash, toImage(ck, drawn.get(hash)!));
      return images.get(hash);
    };
    return composeArea(ck, nodes, area, { image, isVisible }, { trim: true });
  } finally {
    for (const image of images.values()) image.delete();
  }
}
