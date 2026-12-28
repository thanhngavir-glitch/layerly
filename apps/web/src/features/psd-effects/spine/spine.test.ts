import { makePng, makeSpine, type MadeSpine } from '@design-studio/effects/samples';
import { drawPixels } from '@design-studio/psd-render';
import { loadCanvasKit } from '@design-studio/psd-render/node';
import { beforeAll, describe, expect, it } from 'vitest';
import { openModel as open38 } from './runtime-38.js';
import { openModel as open42 } from './runtime-42.js';
import type { SpineModel, SpineSource } from './spine-model.js';
import { looksPremultiplied, openPage } from './spine-pages.js';
import { paintSpine, type SpineLook } from './spine-painter.js';

let ck: any;
beforeAll(async () => {
  ck = await loadCanvasKit();
});

const AREA = { x: -100, y: -60, width: 300, height: 120 };
const ORANGE = [240, 120, 0, 255];
const BLUE = [0, 120, 240, 255];
const WHITE = [255, 255, 255, 255];
const CLEAR = [0, 0, 0, 0];
type Opened = { model: SpineModel; pages: Map<string, any> };

function open(made: MadeSpine & { change?: (skeleton: any) => void }): Opened {
  const { skeleton, atlas, pages } = makeSpine(made);
  let content = new Uint8Array(skeleton.content);
  if (made.change) {
    const json = JSON.parse(skeleton.content.toString());
    made.change(json);
    content = new TextEncoder().encode(JSON.stringify(json));
  }
  const source: SpineSource = {
    ...{ skeleton: content, isBinary: made.isBinary ?? false },
    atlas: atlas.content.toString(),
  };
  const model = made.version?.startsWith('3.8') ? open38(source) : open42(source);
  const isPremultiplied = made.isPremultiplied ?? false;
  return {
    model,
    pages: new Map(
      pages.map(({ name, content: png }) => [name, openPage(ck, png, isPremultiplied)]),
    ),
  };
}

type Moment = { animation?: string; skin?: string; time?: number; isLoop?: boolean };
/** Draws one moment, and returns the color at places that are counted from the pivot. */
function draw(
  { model, pages }: Opened,
  { animation, skin, time = 0, isLoop = true }: Moment = {},
  { opacity = 1, isAdditive = false, below }: Partial<SpineLook> & { below?: number[] } = {},
) {
  const figure = model.newFigure();
  figure.setSkin(skin ?? null);
  figure.pose(animation ?? null, time, isLoop);
  const { data, width } = drawPixels(ck, AREA, (canvas) => {
    if (below) canvas.clear(ck.Color(...(below as [number, number, number]), 1));
    paintSpine(ck, canvas, figure.parts(), (page) => pages.get(page), { opacity, isAdditive });
  });
  const at = (x: number, y: number) => {
    const start = ((y - AREA.y) * width + x - AREA.x) * 4;
    return [...data.subarray(start, start + 4)];
  };
  return { data, at };
}
const near = (color: number[], wanted: number[], within = 3) =>
  color.forEach((value, index) =>
    expect(Math.abs(value - wanted[index]!), `${color} is not ${wanted}`).toBeLessThanOrEqual(
      within,
    ),
  );

const KINDS = ['3.8.99', '4.2.40'].flatMap((version) =>
  [false, true].flatMap((isBinary) =>
    [false, true].map((isPremultiplied) => ({ version, isBinary, isPremultiplied })),
  ),
);

describe.each(KINDS)(
  'Spine $version, binary: $isBinary, premultiplied: $isPremultiplied',
  (made) => {
    const opened = () => open({ ...made, pages: 2 });

    it('says what it can do', () => {
      const { model } = opened();
      expect(model.animations).toEqual([
        { name: 'spin', duration: 1 },
        { name: 'slide', duration: 1 },
      ]);
      expect([model.skins, model.firstSkin]).toEqual([['default', 'small'], 'default']);
    });

    it('is drawn the right way round, with every picture of the atlas', () => {
      const { at } = draw(opened());
      near(at(-20, -20), WHITE);
      near(at(20, -20), ORANGE);
      near(at(-20, 20), ORANGE);
      near(at(64 + 20, 20), BLUE);
      near(at(0, 40), CLEAR);
    });

    it('has clean edges', () => {
      near(draw(opened()).at(20, 30), [240, 120, 0, 128], 4);
      near(draw(opened(), {}, { below: [0, 0, 0] }).at(20, 30), [120, 60, 0, 255], 4);
    });

    it('turns to the left, like in Spine', () => {
      // A quarter of a turn: what was at the top left is at the bottom left now.
      const { at } = draw(opened(), { animation: 'spin', time: 0.25 });
      near(at(-20, 20), WHITE);
      near(at(-20, -20), ORANGE);
      near(at(20, -50), BLUE);
    });

    it('starts again or stays at the end', () => {
      const [half, again, end, later] = [
        draw(opened(), { animation: 'slide', time: 0.5 }),
        draw(opened(), { animation: 'slide', time: 1.5 }),
        draw(opened(), { animation: 'slide', time: 1, isLoop: false }),
        draw(opened(), { animation: 'slide', time: 3, isLoop: false }),
      ];
      near(half.at(-20, 0), CLEAR);
      near(half.at(30, -20), WHITE);
      expect(again.data).toEqual(half.data);
      near(end.at(80, -20), WHITE);
      expect(later.data).toEqual(end.data);
    });

    it('wears another skin', () => {
      const { at } = draw(opened(), { skin: 'small' });
      near(at(8, 8), ORANGE);
      near(at(20, 20), CLEAR);
    });
  },
);

it('looks the same in both versions, whatever kind of file it is', () => {
  const moment = { animation: 'spin', time: 0.4 };
  const [first, ...others] = KINDS.map((made) => draw(open({ ...made, pages: 2 }), moment).data);
  for (const other of others) {
    const most = Array.from(other).reduce(
      (all, value, at) => Math.max(all, Math.abs(value - first![at]!)),
      0,
    );
    expect(most).toBeLessThanOrEqual(3);
  }
});

describe.each(['3.8.99', '4.2.40'])('in Spine %s', (version) => {
  const box = (points: number[][]) => ({
    ...{ vertexCount: points.length, vertices: points.flat() },
  });

  it('a mesh moves with its bones', () => {
    const opened = open({
      version,
      change: ({ skins, bones, animations }) => {
        bones.push({ name: 'arm', parent: 'root' });
        // The right side belongs to the arm, and the left one to the body.
        const corner = (bone: number, x: number, y: number) => [1, bone, x, y, 1];
        skins[0].attachments.slot0.square0 = {
          ...{ type: 'mesh', width: 64, height: 64, hull: 4 },
          uvs: [0, 1, 0, 0, 1, 0, 1, 1],
          triangles: [0, 1, 2, 2, 3, 0],
          vertices: [
            ...[corner(1, -32, -32), corner(1, -32, 32), corner(2, 32, 32), corner(2, 32, -32)],
          ].flat(),
        };
        animations.stretch = { bones: { arm: { translate: [{}, { time: 1, x: 64 }] } } };
      },
    });
    near(draw(opened).at(20, 20), ORANGE);
    near(draw(opened).at(60, 20), CLEAR);
    const { at } = draw(opened, { animation: 'stretch', time: 1, isLoop: false });
    near(at(-20, -20), WHITE);
    near(at(60, 20), ORANGE);
  });

  it('a clip hides what is outside, up to its last slot', () => {
    const { at } = draw(
      open({
        ...{ version, pages: 2 },
        change: ({ slots, skins }) => {
          slots.unshift({ name: 'mask', bone: 'body', attachment: 'mask' });
          skins[0].attachments.mask = {
            mask: {
              ...{ type: 'clipping', end: 'slot0' },
              ...box([
                [0, -40],
                [0, 40],
                [40, 40],
                [40, -40],
              ]),
            },
          };
        },
      }),
    );
    near(at(-20, 20), CLEAR);
    near(at(20, 20), ORANGE);
    near(at(64 + 20, 20), BLUE);
  });

  it('slots have a color, a dark color and a blend mode', () => {
    const colored = (slot: object) =>
      open({ version, change: ({ slots }) => Object.assign(slots[0], slot) });
    near(draw(colored({ color: 'ff000080' })).at(20, 20), [240, 0, 0, 128]);
    // White takes the light color and black the dark one.
    const tinted = draw(colored({ color: 'ff0000ff', dark: '0000ff' }));
    near(tinted.at(-20, -20), [255, 0, 0, 255]);
    near(tinted.at(20, 20), [240, 0, 255, 255]);
    const below = [10, 20, 30];
    near(draw(colored({ blend: 'additive' }), {}, { below }).at(20, 20), [250, 140, 30, 255]);
  });

  it('the whole effect can be faded and added to what is below', () => {
    const opened = open({ version });
    near(draw(opened, {}, { opacity: 0.5 }).at(20, 20), [240, 120, 0, 128]);
    const { at } = draw(opened, {}, { isAdditive: true, below: [10, 20, 30] });
    near(at(20, 20), [250, 140, 30, 255]);
  });
});

describe('a picture that was packed to save space', () => {
  const [WIDTH, HEIGHT] = [40, 20];
  /** White at the top left and blue at the bottom right, so that every turn can be seen. */
  const art = (x: number, y: number) =>
    x < 10 && y < 8 ? WHITE : x >= 30 && y >= 12 ? BLUE : ORANGE;
  const TURNS = {
    0: (x: number, y: number) => art(x, y),
    90: (x: number, y: number) => art(WIDTH - 1 - y, x),
    180: (x: number, y: number) => art(WIDTH - 1 - x, HEIGHT - 1 - y),
    270: (x: number, y: number) => art(y, HEIGHT - 1 - x),
  };
  /** The picture was 50 × 30 before 4 pixels on the left and 3 at the bottom were cut off. */
  function packed(version: string, turn: 0 | 90 | 180 | 270, isMesh: boolean): Opened {
    const isUpright = turn % 180 === 0;
    const [across, down] = isUpright ? [WIDTH, HEIGHT] : [HEIGHT, WIDTH];
    const page = makePng(64, 64, (x, y) =>
      x >= 5 && y >= 7 && x < 5 + across && y < 7 + down
        ? (TURNS[turn](x - 5, y - 7) as [number, number, number, number])
        : [0, 0, 0, 0],
    );
    const isNew = version.startsWith('4');
    const atlas = isNew
      ? `sample.png\nsize:64,64\nfilter:Linear,Linear\nsquare0\nbounds:5,7,40,20\noffsets:4,3,50,30\nrotate:${turn}\n`
      : `\nsample.png\nsize: 64,64\nformat: RGBA8888\nfilter: Linear,Linear\nrepeat: none\nsquare0\n  rotate: ${turn === 90 ? 'true' : turn === 0 ? 'false' : turn}\n  xy: 5, 7\n  size: 40, 20\n  orig: 50, 30\n  offset: 4, 3\n  index: -1\n`;
    const skeleton = JSON.parse(makeSpine({ version }).skeleton.content.toString());
    skeleton.skins[0].attachments.slot0.square0 = isMesh
      ? {
          ...{ type: 'mesh', width: 50, height: 30, hull: 4, uvs: [0, 1, 0, 0, 1, 0, 1, 1] },
          ...{ triangles: [0, 1, 2, 2, 3, 0], vertices: [-25, -15, -25, 15, 25, 15, 25, -15] },
        }
      : { width: 50, height: 30 };
    const source = {
      ...{ skeleton: new TextEncoder().encode(JSON.stringify(skeleton)), isBinary: false, atlas },
    };
    return {
      model: isNew ? open42(source) : open38(source),
      pages: new Map([['sample.png', openPage(ck, page, false)]]),
    };
  }

  it.each([0, 90, 180, 270] as const)('is found again when it was turned by %i', (turn) => {
    for (const version of ['3.8.99', '4.2.40'])
      for (const isMesh of [false, true]) {
        // Spine itself only turns by 90. For other turns its runtime only knows meshes.
        if (version === '4.2.40' && turn > 90 && !isMesh) continue;
        const { at } = draw(packed(version, turn, isMesh));
        // Its left edge was 4 pixels further in, and there were 7 pixels above it.
        near(at(-25 + 4 + 3, -15 + 7 + 3), WHITE);
        near(at(-25 + 4 + 36, -15 + 7 + 16), BLUE);
        near(at(-25 + 4 + 3, -15 + 7 + 16), ORANGE);
        near(at(-25 + 4 + 36, -15 + 7 + 3), ORANGE);
        near(at(-23, 0), CLEAR);
        near(at(0, 14), CLEAR);
      }
  });
});

it('finds out whether colors are premultiplied', () => {
  const page = (isPremultiplied: boolean) => makeSpine({ isPremultiplied }).pages[0]!.content;
  expect([true, false].map((made) => looksPremultiplied(ck, page(made)))).toEqual([true, false]);
  // Without any soft edge it makes no difference.
  expect(
    looksPremultiplied(
      ck,
      makePng(2, 2, () => [9, 9, 9, 255]),
    ),
  ).toBe(false);
});
