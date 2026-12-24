import { DocumentStore, type NodeInput, type NodeProperties, type NodeType, type Paint } from '@design-studio/document';
import { picturePaint, solidPaint, strokeOf } from '@design-studio/editor-engine';

type Shape = [type: NodeType, properties: NodeInput, children?: Shape[]];
const at = (x: number, y: number, width: number, height: number, rest: NodeInput = {}): NodeInput => ({
  ...rest,
  bounds: { x, y, width, height },
});
const turned = (
  x: number,
  y: number,
  width: number,
  height: number,
  rotation: number,
  rest: NodeInput = {},
  matrix: NodeProperties['transform']['matrix'] = [1, 0, 0, 1, 0, 0],
) => at(x, y, width, height, { ...rest, transform: { x: 0, y: 0, rotation, matrix } });

const BLUE = solidPaint(0.1, 0.4, 0.9);
const RED = solidPaint(0.9, 0.25, 0.2);
const GREEN = solidPaint(0.15, 0.65, 0.35);
const INK = solidPaint(0.1, 0.1, 0.12);
const GLASS = solidPaint(0.95, 0.7, 0.1, 0.5);
const picture = (change: Partial<Paint> = {}): Paint => ({ ...picturePaint('photo'), ...change });
type StrokeChange = Parameters<typeof strokeOf>[2];
const stroke = (paint: Paint, weight: number, change: StrokeChange = {}) => ({
  strokes: [strokeOf(paint, weight, change)],
});
const text = (
  x: number,
  y: number,
  width: number,
  height: number,
  characters: string,
  textStyle: NodeInput['textStyle'],
  rest: NodeInput = {},
): Shape => [
  'TEXT',
  at(x, y, width, height, { characters, textAutoResize: 'NONE', fills: [INK], textStyle, ...rest }),
];
const star = (x: number, y: number, size: number, rest: NodeInput): Shape => [
  'STAR',
  at(x, y, size, size, { sides: 5, innerRadiusRatio: 0.4, ...rest }),
];
const wave: NodeInput = {
  vectorNetwork: {
    vertices: [
      { id: 'a', x: 0, y: 60 },
      { id: 'b', x: 80, y: 0 },
      { id: 'c', x: 140, y: 70 },
      { id: 'd', x: 60, y: 110 },
    ],
    segments: [
      { id: '1', start: 'a', end: 'b', tangentStart: { x: 10, y: -50 }, tangentEnd: { x: -30, y: 0 } },
      { id: '2', start: 'b', end: 'c', tangentStart: { x: 30, y: 0 }, tangentEnd: { x: 0, y: -30 } },
      { id: '3', start: 'c', end: 'd', tangentStart: { x: 0, y: 0 }, tangentEnd: { x: 0, y: 0 } },
      { id: '4', start: 'd', end: 'a', tangentStart: { x: -30, y: 0 }, tangentEnd: { x: 0, y: 30 } },
    ],
    regions: [{ id: 'r', loops: [['1', '2', '3', '4']], windingRule: 'NONZERO', filled: true }],
  },
};
const inter = {
  fontFamily: 'Inter',
  fontWeight: 400,
  fontSize: 16,
  lineHeight: 1.2,
  letterSpacing: 0,
  textAlign: 'LEFT' as const,
  verticalAlign: 'TOP' as const,
};

/** Small screens that together use everything the canvas can draw. */
const SAMPLES: Record<string, Shape[]> = {
  'plain shapes': [
    ['RECTANGLE', at(10, 10, 80, 60, { fills: [BLUE] })],
    ['ELLIPSE', at(110, 20, 70, 50, { fills: [RED] })],
    ['POLYGON', at(20, 90, 60, 60, { fills: [GREEN], sides: 3 })],
    star(110, 85, 65, { fills: [INK] }),
  ],
  'half pixels': [
    ['RECTANGLE', at(10.5, 10.25, 80.5, 60.75, { fills: [BLUE] })],
    ['ELLIPSE', at(100.3, 40.7, 70.2, 71.1, { fills: [RED] })],
  ],
  'round corners': [
    ['RECTANGLE', at(10, 10, 80, 60, { fills: [BLUE], cornerRadius: 16 })],
    ['RECTANGLE', at(100, 10, 90, 60, { fills: [RED], cornerRadii: [30, 0, 12, 4] })],
    ['RECTANGLE', at(10, 90, 180, 40, { fills: [GREEN], cornerRadius: 99, ...stroke(INK, 3) })],
  ],
  'layers of paint': [
    ['RECTANGLE', at(20, 20, 160, 120, { fills: [BLUE, GLASS, { ...RED, opacity: 0.3 }] })],
    ['ELLIPSE', at(60, 40, 80, 80, { fills: [solidPaint(1, 1, 1, 0.6)] })],
  ],
  'strokes on rectangles': [
    ['RECTANGLE', at(15, 15, 70, 50, { ...stroke(INK, 6, { align: 'INSIDE' }), fills: [GLASS] })],
    ['RECTANGLE', at(115, 15, 70, 50, { ...stroke(INK, 6, { align: 'OUTSIDE' }), fills: [GLASS] })],
    ['RECTANGLE', at(15, 90, 70, 50, stroke(BLUE, 5, { align: 'CENTER' }))],
    ['RECTANGLE', at(115, 90, 70, 50, stroke(BLUE, 1, { align: 'INSIDE' }))],
  ],
  'strokes inside curves': [
    ['ELLIPSE', at(15, 15, 80, 60, { ...stroke(INK, 8, { align: 'INSIDE' }), fills: [GLASS] })],
    star(110, 10, 75, { ...stroke(RED, 5, { align: 'INSIDE' }), fills: [BLUE] }),
    ['RECTANGLE', at(20, 95, 150, 45, { ...stroke(GREEN, 6, { align: 'INSIDE' }), cornerRadius: 14 })],
  ],
  'strokes outside curves': [
    ['ELLIPSE', at(25, 20, 70, 50, { ...stroke(INK, 8, { align: 'OUTSIDE' }), fills: [GLASS] })],
    star(115, 20, 60, { ...stroke(RED, 5, { align: 'OUTSIDE' }), fills: [BLUE] }),
    ['RECTANGLE', at(25, 100, 150, 40, { ...stroke(GREEN, 6, { align: 'OUTSIDE' }), cornerRadius: 14 })],
  ],
  'dashes and joins': [
    ['RECTANGLE', at(15, 15, 70, 50, stroke(INK, 4, { align: 'CENTER', dashPattern: [10, 5] }))],
    ['ELLIPSE', at(110, 15, 70, 50, stroke(RED, 5, { align: 'CENTER', dashPattern: [1, 9], cap: 'ROUND' }))],
    star(20, 85, 60, stroke(BLUE, 6, { align: 'CENTER', join: 'ROUND' })),
    star(110, 85, 60, stroke(BLUE, 6, { align: 'CENTER', join: 'BEVEL' })),
  ],
  'lines and arrows': [
    ['LINE', at(20, 20, 160, 0, stroke(INK, 3, { align: 'CENTER' }))],
    ['LINE', turned(20, 50, 150, 0, 25, stroke(RED, 4, { align: 'CENTER', cap: 'ARROW_LINES' }))],
    ['LINE', at(20, 140, 140, 0, stroke(BLUE, 6, { align: 'CENTER', cap: 'ROUND', dashPattern: [14, 12] }))],
  ],
  'two strokes': [
    [
      'RECTANGLE',
      at(30, 30, 140, 90, {
        cornerRadius: 10,
        strokes: [{ ...strokeOf(BLUE, 10, { align: 'CENTER' }), paints: [BLUE, solidPaint(1, 1, 1, 0.5)] }],
      }),
    ],
  ],
  'turned layers': [
    ['RECTANGLE', turned(60, 20, 90, 50, 30, { fills: [BLUE], cornerRadius: 8 })],
    ['ELLIPSE', turned(120, 80, 70, 40, -20, { fills: [RED], ...stroke(INK, 3, { align: 'INSIDE' }) })],
    ['STAR', turned(60, 90, 60, 60, 17, { fills: [GREEN], sides: 6, innerRadiusRatio: 0.6 })],
  ],
  'a see-through group': [
    ['RECTANGLE', at(0, 60, 200, 30, { fills: [INK] })],
    [
      'FRAME',
      at(30, 20, 140, 110, { opacity: 0.5, clipContent: false }),
      [
        ['RECTANGLE', at(0, 0, 90, 80, { fills: [BLUE] })],
        ['ELLIPSE', at(50, 30, 90, 80, { fills: [RED] })],
      ],
    ],
  ],
  'groups in groups': [
    [
      'FRAME',
      at(10, 10, 180, 140, { opacity: 0.8, clipContent: true, cornerRadius: 24, fills: [GLASS] }),
      [
        ['ELLIPSE', at(-20, -20, 120, 120, { fills: [BLUE], opacity: 0.6 })],
        [
          'FRAME',
          at(70, 50, 140, 70, { opacity: 0.5, clipContent: true, fills: [GREEN] }),
          [
            ['RECTANGLE', at(-10, 20, 60, 90, { fills: [RED] })],
            ['ELLIPSE', at(20, 10, 60, 40, { fills: [INK] })],
          ],
        ],
      ],
    ],
  ],
  'clipped content': [
    [
      'FRAME',
      at(20, 20, 100, 100, { clipContent: true, fills: [solidPaint(0.9, 0.9, 0.95)] }),
      [['ELLIPSE', at(50, 50, 90, 90, { fills: [RED] })]],
    ],
    [
      'FRAME',
      turned(150, 30, 50, 90, 20, { clipContent: true, cornerRadius: 12, fills: [BLUE] }),
      [['ELLIPSE', at(-20, 40, 60, 60, { fills: [GLASS] })]],
    ],
  ],
  'a vector': [
    ['VECTOR', at(30, 20, 140, 110, { ...wave, fills: [BLUE], ...stroke(INK, 3, { align: 'CENTER' }) })],
  ],
  'a vector with a stroke outside': [
    ['VECTOR', at(30, 20, 140, 110, { ...wave, fills: [GLASS], ...stroke(RED, 8, { align: 'OUTSIDE' }) })],
  ],
  'a picture that fills': [['RECTANGLE', at(20, 20, 160, 120, { fills: [picture()] })]],
  'a picture that fits': [
    ['RECTANGLE', at(20, 20, 160, 120, { fills: [solidPaint(0.2, 0.2, 0.2), picture({ scaleMode: 'FIT' })] })],
  ],
  'a cropped picture': [
    [
      'ELLIPSE',
      at(20, 20, 160, 120, {
        fills: [picture({ scaleMode: 'CROP', transform: [0.4, 0, 0, 0.5, 0.3, 0.2] })],
      }),
    ],
  ],
  'a tiled picture': [
    ['RECTANGLE', at(20, 20, 160, 120, { cornerRadius: 20, fills: [picture({ scaleMode: 'TILE', scale: 0.4 })] })],
  ],
  'a mirrored picture': [
    [
      'RECTANGLE',
      turned(40, 30, 110, 80, 15, { cornerRadii: [30, 0, 0, 0], fills: [picture()] }, [-1, 0, 0, 1, 0, 0]),
    ],
  ],
  'a pale turned picture': [
    ['RECTANGLE', turned(70, 20, 110, 80, 25, { cornerRadius: 12, fills: [picture({ opacity: 0.6 })] })],
  ],
  'a stroke made of a picture': [
    ['ELLIPSE', at(30, 20, 140, 120, stroke(picture(), 16, { align: 'INSIDE' }))],
  ],
  'Vietnamese text': [
    text(10, 10, 180, 60, 'Người Việt ưu tiên chất lượng', { ...inter, fontSize: 20 }),
    text(10, 80, 180, 60, 'Đường về nhà ở huyện Ứng Hòa', { ...inter, fontFamily: 'Be Vietnam Pro', fontWeight: 700 }),
  ],
  'small text': [
    text(10, 10, 180, 140, 'Bắt đầu trận đấu mới. Chọn một nhân vật, nâng cấp vũ khí rồi vào sảnh chờ cùng đồng đội của bạn.', { ...inter, fontSize: 11 }),
  ],
  'large text': [text(5, 20, 190, 110, 'Ấn Ộ', { ...inter, fontWeight: 800, fontSize: 84 })],
  'aligned text': [
    text(10, 5, 180, 45, 'Căn giữa\nhai dòng', { ...inter, textAlign: 'CENTER' }),
    text(10, 55, 180, 40, 'Căn phải', { ...inter, textAlign: 'RIGHT', verticalAlign: 'BOTTOM' }),
    text(10, 100, 180, 55, 'Đoạn này được căn đều cả hai bên lề của khung', { ...inter, fontSize: 13, textAlign: 'JUSTIFIED' }),
  ],
  'mixed text': [
    text(10, 15, 180, 120, 'Đỏ to và xanh đậm', { ...inter, fontSize: 24, letterSpacing: 1 }, {
      styledRanges: [
        { start: 0, end: 2, style: { fills: [RED], fontSize: 40 } },
        { start: 9, end: 17, style: { fills: [BLUE], fontWeight: 700, fontFamily: 'Noto Sans' } },
      ],
    }),
  ],
  'text with emoji': [
    text(10, 20, 180, 80, 'Thắng rồi 🎉👨‍👩‍👧 nhé', { ...inter, fontSize: 28 }),
  ],
  'pale turned text': [
    ['TEXT', turned(40, 20, 150, 60, 30, { characters: 'Nghiêng 30 độ', textAutoResize: 'NONE', fills: [{ ...RED, opacity: 0.6 }], textStyle: { ...inter, fontWeight: 600, fontSize: 22 } })],
  ],
  'a game screen': [
    ['RECTANGLE', at(0, 0, 200, 160, { fills: [picture()] })],
    [
      'FRAME',
      at(20, 90, 160, 50, { opacity: 0.9, clipContent: true, cornerRadius: 25, fills: [RED], ...stroke(solidPaint(1, 1, 1), 3, { align: 'INSIDE' }) }),
      [
        star(14, 12, 26, { fills: [solidPaint(1, 0.85, 0.2)] }),
        text(50, 13, 100, 26, 'Chơi ngay', { ...inter, fontWeight: 700, fontSize: 18 }, { fills: [solidPaint(1, 1, 1)] }),
      ],
    ],
  ],
};
export const SAMPLE_SIZE = { width: 200, height: 160 };

/** The pixels of a picture with soft colours, hard edges and a see-through corner. */
export function samplePhoto(): Uint8ClampedArray {
  const { width, height } = SAMPLE_SIZE;
  const pixels = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y += 1)
    for (let x = 0; x < width; x += 1) {
      const isDisc = (x - 140) ** 2 + (y - 50) ** 2 < 900;
      const isCorner = x + (height - y) < 40;
      const colour = isDisc ? [250, 220, 90] : [x, 90 + y / 2, 200 - y / 2];
      pixels.set([...colour, isCorner ? 0 : 255], (y * width + x) * 4);
    }
  return pixels;
}

const GAP = 20;
const COLUMNS = 7;

/** A document with one frame for each sample, side by side in a frame around all of them. */
export function sampleDocument(): { store: DocumentStore; sheet: string; frames: Map<string, string> } {
  const store = new DocumentStore();
  const page = store.createNode('PAGE', undefined, { name: 'Page 1' });
  const frames = new Map<string, string>();
  const add = ([type, properties, children = []]: Shape, parent: string) => {
    const id = store.createNode(type, parent, properties);
    for (const child of children) add(child, id);
  };
  const names = Object.keys(SAMPLES);
  const [stepX, stepY] = [SAMPLE_SIZE.width + GAP, SAMPLE_SIZE.height + GAP];
  const [width, height] = [COLUMNS * stepX + GAP, Math.ceil(names.length / COLUMNS) * stepY + GAP];
  const sheetFill = [solidPaint(0.9, 0.9, 0.9)];
  const sheet = store.createNode(
    'FRAME',
    page,
    at(0, 0, width, height, { name: 'Samples', clipContent: true, fills: sheetFill }),
  );
  names.forEach((name, index) => {
    const [x, y] = [GAP + (index % COLUMNS) * stepX, GAP + Math.floor(index / COLUMNS) * stepY];
    const properties = { name, clipContent: true, fills: [solidPaint(1, 1, 1)] };
    const frame = store.createNode(
      'FRAME',
      sheet,
      at(x, y, SAMPLE_SIZE.width, SAMPLE_SIZE.height, properties),
    );
    for (const shape of SAMPLES[name]!) add(shape, frame);
    frames.set(name, frame);
  });
  store.doc.commit();
  return { store, sheet, frames };
}
