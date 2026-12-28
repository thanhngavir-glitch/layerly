import { describe, expect, it } from 'vitest';
import { isAnimated, pictureType, pngSize, readAnimatedPicture } from './index.js';
import { makeApng, makeGif, makePng, makeWebp, type MadeAnimation } from './samples.js';

const RED = [255, 0, 0, 255] as const;
const BLUE = [0, 0, 255, 255] as const;
const ANIMATION: MadeAnimation = {
  ...{ width: 40, height: 30 },
  frames: [
    { width: 40, height: 30, color: RED, duration: 40 },
    { x: 10, y: 4, width: 20, height: 16, color: BLUE, duration: 120, dispose: 'clear' },
    { x: 2, y: 2, width: 7, height: 5, color: RED, duration: 0 },
  ],
};
const MAKERS = { 'image/gif': makeGif, 'image/webp': makeWebp, 'image/png': makeApng };

describe.each(Object.entries(MAKERS))('an animation as %s', (type, make) => {
  const picture = readAnimatedPicture(make(ANIMATION));

  it('is taken apart into frames with their place and time', () => {
    expect(picture).toMatchObject({ type, width: 40, height: 30 });
    expect(picture.frames).toMatchObject([
      { x: 0, y: 0, width: 40, height: 30, duration: 40, dispose: 'keep' },
      { x: 10, y: 4, width: 20, height: 16, duration: 120, dispose: 'clear' },
      { x: 2, y: 2, width: 7, height: 5, duration: 100, dispose: 'keep' },
    ]);
  });

  it('is known from its beginning', () => {
    expect(isAnimated(make(ANIMATION).subarray(0, 128))).toBe(true);
    expect(isAnimated(makePng(3, 2, () => RED))).toBe(false);
  });

  it('gives every frame as a file of its own', () => {
    for (const frame of picture.frames) {
      const alone = frame.still();
      expect(pictureType(alone)).toBe(type);
      expect(readAnimatedPicture(alone).frames).toHaveLength(1);
      if (type === 'image/png')
        expect(pngSize(alone)).toEqual({ width: frame.width, height: frame.height });
    }
  });

  it('is refused when it is cut off, whatever the place', () => {
    const whole = make(ANIMATION);
    for (let length = 12; length < whole.length - 14; length += 7) {
      const cut = whole.subarray(0, length);
      let frames = 0;
      try {
        frames = readAnimatedPicture(cut).frames.length;
      } catch (error) {
        expect(String(error)).toMatch(/damaged|not a WebP|too large/);
      }
      expect(frames).toBeLessThan(3);
    }
  });

  it('is refused when a frame lies outside or the picture is too large', () => {
    const outside = { ...ANIMATION, frames: [{ x: 30, width: 20, height: 30, color: RED }] };
    expect(() => readAnimatedPicture(make(outside))).toThrow('damaged');
    const huge = { width: 9000, height: 8, frames: [{ width: 8, height: 8, color: RED }] };
    expect(() => readAnimatedPicture(make(huge))).toThrow('9000 × 8 pixels');
  });
});

describe('other pictures', () => {
  it('leaves out the picture that stands in for an animated PNG', () => {
    const { frames } = readAnimatedPicture(makeApng(ANIMATION, { hasPoster: true }));
    expect(frames).toHaveLength(3);
    expect(readAnimatedPicture(makeApng(ANIMATION)).frames[0]!.still()).toEqual(frames[0]!.still());
  });

  it('have one frame when they do not move', () => {
    const png = makePng(3, 2, () => RED);
    expect(readAnimatedPicture(png)).toMatchObject({ width: 3, height: 2, frames: [{ x: 0 }] });
  });

  it('are known by their content', () => {
    expect(pictureType(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg">'))).toBeUndefined();
    expect(() => readAnimatedPicture(Buffer.from('<html></html>'))).toThrow('not a WebP');
  });
});
