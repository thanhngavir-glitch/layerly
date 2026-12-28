import { readAtlasInfo } from '@design-studio/effects';
import {
  MixBlend,
  MixDirection,
  settings,
  TextureAtlas,
  type TextureAtlasRegion,
} from '@pixi-spine/base';
import {
  AtlasAttachmentLoader,
  ClippingAttachment,
  MeshAttachment,
  RegionAttachment,
  Skeleton,
  SkeletonBinary,
  SkeletonJson,
} from '@pixi-spine/runtime-3.8';
import { BaseTexture } from '@pixi/core';
import { createModel, type SpineModel, type SpineSource } from './spine-model.js';

/** Opens skeletons of Spine 3.8. This runtime was made for PixiJS, which does not draw here. */
export function openModel({ skeleton: bytes, isBinary, atlas: text }: SpineSource): SpineModel {
  // The document counts downwards, too.
  settings.yDown = true;
  const sizes = new Map(readAtlasInfo(text).pages.map(({ name, ...size }) => [name, size]));
  const atlas = new TextureAtlas(text, (name, done) =>
    done(new BaseTexture(undefined, sizes.get(name))),
  );
  const loader = new AtlasAttachmentLoader(atlas);
  const data = isBinary
    ? new SkeletonBinary(loader).readSkeletonData(bytes)
    : new SkeletonJson(loader).readSkeletonData(new TextDecoder().decode(bytes));
  for (const skin of data.skins)
    for (const { attachment } of skin.getAttachments()) findPlaces(attachment);
  return createModel(data, {
    newSkeleton: () => new Skeleton(data),
    isRegion: (attachment) => attachment instanceof RegionAttachment,
    isMesh: (attachment) => attachment instanceof MeshAttachment,
    isClip: (attachment) => attachment instanceof ClippingAttachment,
    update: (skeleton: Skeleton) => skeleton.updateWorldTransform(),
    regionCorners: (attachment: RegionAttachment, slot, to) =>
      attachment.computeWorldVertices(slot.bone, to, 0, 2),
    applyFrom: { blend: MixBlend.setup, direction: MixDirection.mixIn },
  });
}

/** In PixiJS the sprites do this. It says which part of its page an attachment shows. */
function findPlaces(attachment: unknown): void {
  if (attachment instanceof RegionAttachment) {
    const region = attachment.region as TextureAtlasRegion;
    const { width, height } = region;
    attachment.updateOffset();
    // The bottom left corner comes first, then the others clockwise.
    const corners = [
      ...([0, height] as const),
      ...([0, 0] as const),
      ...([width, 0] as const),
      ...([width, height] as const),
    ];
    attachment.uvs = onPage(region, corners);
  } else if (attachment instanceof MeshAttachment) {
    const region = attachment.region as TextureAtlasRegion;
    const { originalWidth, originalHeight, offsetX, pixiOffsetY } = region;
    // These are shares of the picture before its empty edges were cut off.
    const points = Array.from(attachment.regionUVs, (share, at) =>
      at % 2 === 0 ? share * originalWidth - offsetX : share * originalHeight - pixiOffsetY,
    );
    Object.assign(attachment, { uvs: onPage(region, points) });
  }
}

/** Turns pixels of a picture into shares of the page, where the picture may lie on its side. */
function onPage(region: TextureAtlasRegion, points: readonly number[]): Float32Array {
  const { x, y, width, height, degrees, page } = region;
  const places = new Float32Array(points.length);
  for (let at = 0; at < points.length; at += 2) {
    const [right, down] = [points[at]!, points[at + 1]!];
    const [across, along] =
      degrees === 90
        ? [down, width - right]
        : degrees === 180
          ? [width - right, height - down]
          : degrees === 270
            ? [height - down, right]
            : [right, down];
    places[at] = (x + across) / page.width;
    places[at + 1] = (y + along) / page.height;
  }
  return places;
}
