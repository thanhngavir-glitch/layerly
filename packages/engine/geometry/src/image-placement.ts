import { invertMatrix, multiplyMatrix, scaleMatrix, type Matrix, type Size } from './index.js';

export type ImageFit = {
  mode: 'FILL' | 'FIT' | 'CROP' | 'TILE';
  /** The size of one tile compared with the picture. */
  scale?: number;
  /** For cropping: from the layer to the picture, both measured from 0 to 1. */
  transform?: Matrix;
};

/** Leads from the pixels of a picture to the coordinates of the layer it fills. */
export function placeImage(fit: ImageFit, box: Size, picture: Size): Matrix {
  if (fit.mode === 'TILE') return scaleMatrix(fit.scale ?? 1);
  if (fit.mode === 'CROP' && fit.transform)
    return multiplyMatrix(
      multiplyMatrix(scaleMatrix(box.width, box.height), invertMatrix(fit.transform)),
      scaleMatrix(1 / picture.width, 1 / picture.height),
    );
  const across = box.width / picture.width;
  const down = box.height / picture.height;
  const scale = fit.mode === 'FIT' ? Math.min(across, down) : Math.max(across, down);
  return [
    scale,
    0,
    0,
    scale,
    (box.width - picture.width * scale) / 2,
    (box.height - picture.height * scale) / 2,
  ];
}

/** The crop that looks the same as filling the layer. */
export function cropToFill(box: Size, picture: Size): Matrix {
  const placed = placeImage({ mode: 'FILL' }, box, picture);
  const width = box.width / (picture.width * placed[0]);
  const height = box.height / (picture.height * placed[3]);
  return [width, 0, 0, height, (1 - width) / 2, (1 - height) / 2];
}
