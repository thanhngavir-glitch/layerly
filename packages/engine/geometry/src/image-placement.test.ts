import { describe, expect, it } from 'vitest';
import { applyMatrix, cropToFill, placeImage, transformRect } from './index.js';

const picture = { width: 200, height: 100 };
const box = { width: 100, height: 100 };
const whole = { x: 0, y: 0, ...picture };

describe('placing a picture in a layer', () => {
  it('covers the layer when filling and shows everything when fitting', () => {
    expect(transformRect(placeImage({ mode: 'FILL' }, box, picture), whole)).toEqual({ x: -50, y: 0, width: 200, height: 100 });
    expect(transformRect(placeImage({ mode: 'FIT' }, box, picture), whole)).toEqual({ x: 0, y: 25, width: 100, height: 50 });
  });
  it('starts tiles in the top left corner', () => {
    expect(transformRect(placeImage({ mode: 'TILE', scale: 0.5 }, box, picture), whole)).toEqual({ x: 0, y: 0, width: 100, height: 50 });
  });
  it('shows the chosen part when cropping', () => {
    const matrix = placeImage({ mode: 'CROP', transform: [0.5, 0, 0, 1, 0.5, 0] }, box, picture);
    expect(applyMatrix(matrix, { x: 100, y: 0 })).toEqual({ x: 0, y: 0 });
    expect(applyMatrix(matrix, { x: 200, y: 100 })).toEqual({ x: 100, y: 100 });
  });
  it('starts a crop from how the filled layer looks', () => {
    const crop = placeImage({ mode: 'CROP', transform: cropToFill(box, picture) }, box, picture);
    const fill = placeImage({ mode: 'FILL' }, box, picture);
    crop.forEach((value, index) => expect(value).toBeCloseTo(fill[index]!));
  });
});
