import {
  MANIFEST_VERSION,
  unionRect,
  walkNodes,
  type Pixels,
  type PsdManifest,
  type PsdMask,
  type PsdNode,
  type PsdPicture,
  type PsdWarning,
  type Rect,
} from '@design-studio/psd-io';
import type { PsdSource, SourceLayer, SourceMask } from '@design-studio/psd-io/read';
import { maskValue, rectOf, renderLayer, type PlacedPixels } from './render-layer.js';

export type ConvertOptions = {
  /** Saves a picture and returns its name and size. Equal pictures get equal names. */
  store: (pixels: Pixels) => Promise<{ hash: string; bytes: number }>;
  /** Gives the pixels of a layer a name, so that versions can be compared. */
  digest?: (pixels: Pixels) => string;
  onLayer?: (done: number, total: number) => void;
};

/** Draws every layer of a file, hidden ones too, and describes how they belong together. */
export async function convertPsd(
  ck: any,
  source: PsdSource,
  { store, digest, onLayer }: ConvertOptions,
): Promise<PsdManifest> {
  let done = 0;
  const save = async (pixels: PlacedPixels): Promise<PsdPicture> => ({
    ...rectOf(pixels),
    ...(await store(pixels)),
  });

  const convertAll = async (layers: readonly SourceLayer[]): Promise<PsdNode[]> => {
    const nodes: PsdNode[] = [];
    for (const [index, layer] of layers.entries()) {
      const isBase = !layer.clipped && Boolean(layers[index + 1]?.clipped);
      nodes.push(layer.children ? await convertGroup(layer) : await convertLayer(layer, isBase));
    }
    return nodes;
  };

  const convertLayer = async (layer: SourceLayer, isBase: boolean): Promise<PsdNode> => {
    const warnings = new Set<PsdWarning>(layer.warnings);
    const { effects } = layer;
    const paintsInside =
      effects &&
      (effects.colors.length > 0 ||
        effects.gradients.length > 0 ||
        effects.strokes.some(({ position }) => position !== 'outside'));
    if (isBase && paintsInside) warnings.add('clip-effects');
    const needsShape = isBase && (effects !== undefined || layer.fillOpacity < 1);
    let own: string | undefined;
    // Decoding is slow, so the pixels are named while they are there to be drawn.
    const read = () => {
      const pixels = layer.read();
      own = pixels && digest?.(pixels);
      return pixels;
    };
    const { picture, shape, frame } = renderLayer(ck, { ...layer, read }, needsShape);
    // An outer effect lies between the letters and the backdrop, and is in the picture already.
    const isBare =
      !effects?.shadows.length &&
      !effects?.glow &&
      !effects?.strokes.some(({ position }) => position !== 'inside');
    const node: PsdNode = {
      ...describe(layer),
      ...(layer.kind === 'text' && isBare && { blendsAsText: true }),
      frame,
      warnings: [...warnings],
      picture: picture && (await save(picture)),
      ...(own && { source: own }),
      shape: shape && (await save(shape)),
    };
    done += 1;
    onLayer?.(done, source.layerCount);
    return node;
  };

  const convertGroup = async (layer: SourceLayer): Promise<PsdNode> => {
    const children = await convertAll(layer.children!);
    const mask = layer.mask && (await convertMask(layer.mask, save));
    const warnings = new Set<PsdWarning>(layer.warnings);
    const isIsolated = layer.opacity < 1 || mask !== undefined;
    if (layer.blend === 'pass through' && isIsolated)
      for (const { node } of walkNodes(children))
        if (!['normal', 'pass through'].includes(node.blend)) warnings.add('pass-through');
    return {
      ...describe(layer),
      frame: children.reduce<Rect | undefined>(
        (all, { frame }) => (frame.width && frame.height ? unionRect(all, frame) : all),
        undefined,
      ) ?? { x: 0, y: 0, width: 0, height: 0 },
      mask,
      warnings: [...warnings],
      children,
    };
  };

  return {
    version: MANIFEST_VERSION,
    width: source.width,
    height: source.height,
    preview: 'photoshop',
    layerCount: source.layerCount,
    groupCount: source.groupCount,
    warnings: source.warnings,
    children: await convertAll(source.layers),
  };
}

function describe({ id, photoshopId, name, kind, visible, locked, ...look }: SourceLayer) {
  const { opacity, blend, clipped } = look;
  return {
    ...{ id, ...(photoshopId !== undefined && { photoshopId }), name, kind, visible },
    ...{ ...(locked && { locked }), opacity, blend, clipped },
  };
}

async function convertMask(
  mask: SourceMask,
  save: (pixels: PlacedPixels) => Promise<PsdPicture>,
): Promise<PsdMask> {
  const { box } = mask;
  const outside = maskValue(mask, undefined, box.x - 1, box.y - 1);
  const bytes = mask.read();
  if (!bytes) return { outside };
  const data = new Uint8ClampedArray(bytes.length * 4).fill(255);
  for (let y = 0; y < box.height; y += 1)
    for (let x = 0; x < box.width; x += 1)
      data[(y * box.width + x) * 4 + 3] = Math.round(
        maskValue(mask, bytes, box.x + x, box.y + y) * 255,
      );
  return { outside, picture: await save({ ...box, data }) };
}
