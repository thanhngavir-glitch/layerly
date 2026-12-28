import {
  AtlasAttachmentLoader,
  ClippingAttachment,
  FakeTexture,
  MeshAttachment,
  MixBlend,
  MixDirection,
  Physics,
  RegionAttachment,
  Skeleton,
  SkeletonBinary,
  SkeletonJson,
  TextureAtlas,
} from '@esotericsoftware/spine-core';
import { createModel, type SpineModel, type SpineSource } from './spine-model.js';

/** Opens skeletons of Spine 4.2. */
export function openModel({ skeleton: bytes, isBinary, atlas: text }: SpineSource): SpineModel {
  // The document counts downwards, too.
  Skeleton.yDown = true;
  const atlas = new TextureAtlas(text);
  // The pictures are drawn by the page. The runtime only has to know where the parts are.
  for (const page of atlas.pages)
    page.setTexture(new FakeTexture({ width: page.width, height: page.height }));
  const loader = new AtlasAttachmentLoader(atlas);
  const data = isBinary
    ? new SkeletonBinary(loader).readSkeletonData(bytes)
    : new SkeletonJson(loader).readSkeletonData(new TextDecoder().decode(bytes));
  return createModel(data, {
    newSkeleton: () => new Skeleton(data),
    isRegion: (attachment) => attachment instanceof RegionAttachment,
    isMesh: (attachment) => attachment instanceof MeshAttachment,
    isClip: (attachment) => attachment instanceof ClippingAttachment,
    update: (skeleton: Skeleton, passed) => {
      if (passed !== undefined) skeleton.update(passed);
      skeleton.updateWorldTransform(passed === undefined ? Physics.reset : Physics.update);
    },
    regionCorners: (attachment: RegionAttachment, slot, to) =>
      attachment.computeWorldVertices(slot, to, 0, 2),
    applyFrom: { blend: MixBlend.setup, direction: MixDirection.mixIn },
  });
}
