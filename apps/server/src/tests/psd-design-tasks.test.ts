import { createHash } from 'node:crypto';
import {
  cpSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import {
  defaultNodeProperties,
  DocumentStore,
  type NodeInput,
  type NodeProperties,
} from '@design-studio/document';
import {
  applyDraft,
  isUnchanged,
  pictureFill,
  planSave,
  withNewWords,
  type Baseline,
} from '@design-studio/psd-design';
import { openPsd } from '@design-studio/psd-io/read';
import { makePsd, makeText, type MadeLayer } from '@design-studio/psd-io/samples';
import { readStructure, readText, readTree, within } from '@design-studio/psd-io/save';
import sharp from 'sharp';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { FontIndex } from '../modules/psd-designs/fonts.js';
import { BASELINE_FILE, DESIGN_FILE } from '../modules/psd-designs/tasks.js';
import { runWorker } from '../modules/psd-library/run-worker.js';
import { MANIFEST_FILE } from '../modules/psd-library/storage.js';

vi.setConfig({ testTimeout: 60_000 });

const bundled = resolve(import.meta.dirname, '../../../web/public/fonts');
const fontIndex = new FontIndex([bundled]);
const limits = { memory: 1024 ** 3, timeoutMs: 60_000 };
const root = mkdtempSync(join(tmpdir(), 'design-studio-designs-'));
afterAll(() => rmSync(root, { recursive: true, force: true }));
const sha256 = (content: Uint8Array) => createHash('sha256').update(content).digest('hex');

const box = (id: number, left: number, top: number, more: MadeLayer = {}): MadeLayer => ({
  ...{ id, name: `Layer ${id}`, left, top, right: left + 20, bottom: top + 20 },
  paint: (x, y) => [x * 12, y * 12, id * 10, 255],
  ...more,
});
const font = 'Inter-Regular';
const stroke = { enabled: true, size: { units: 'Pixels', value: 3 }, position: 'outside' } as const;
const poster = (): MadeLayer[] => [
  { ...box(1, 0, 0), right: 240, bottom: 160, paint: [230, 230, 230, 255] },
  box(2, 20, 20),
  {
    ...{ id: 5, name: 'Card', opacity: 0.8 },
    children: [
      box(6, 60, 60),
      makeText(
        7,
        'Hello',
        { x: 70, y: 60, font },
        {
          effects: {
            stroke: [{ ...stroke, fillType: 'color', color: { r: 0, g: 0, b: 255 }, opacity: 1 }],
          } as MadeLayer['effects'],
        },
      ),
      box(8, 200, 100, { hidden: true }),
    ],
  },
  box(9, 100, 20),
  box(10, 105, 25, { clipping: true }),
  makeText(11, 'Tail', { x: 20, y: 140, font: 'Unknown-Bold' }),
];

/** A design file of a PSD, made by the same process as on the server. */
class Design {
  readonly store = new DocumentStore();
  baseline!: Baseline;
  private readonly folder = mkdtempSync(join(root, 'design-'));
  private readonly pictures = join(this.folder, 'pictures');
  private bytes = new Uint8Array();

  async open(bytes: Uint8Array): Promise<this> {
    this.bytes = bytes;
    const { source, folder } = await this.convert(bytes);
    cpSync(join(folder, 'pictures'), this.pictures, { recursive: true });
    const { draft } = await runWorker(
      {
        ...{ type: 'design', source, hash: sha256(bytes), folder },
        ...{ manifest: MANIFEST_FILE, target: this.pictures },
      },
      limits,
    );
    const page = this.store.createNode('PAGE', undefined, { name: 'Page 1' });
    this.baseline = applyDraft(this.store, draft, { page, name: 'Poster' });
    this.store.doc.commit();
    return this;
  }

  private async convert(bytes: Uint8Array) {
    const folder = mkdtempSync(join(this.folder, 'derived-'));
    mkdirSync(join(folder, 'pictures'));
    const source = join(folder, sha256(bytes));
    writeFileSync(source, bytes);
    const most = { memory: limits.memory, layers: 100 };
    await runWorker({ type: 'convert', source, folder, limits: most }, limits);
    // The blob store has pictures without the ending.
    const pictures = join(folder, 'pictures');
    for (const name of readdirSync(pictures))
      cpSync(join(pictures, name), join(pictures, name.replace('.png', '')));
    return { source, folder };
  }

  nodeOf(id: number): string {
    return this.baseline.entries.find((entry) => entry.members.includes(id))!.node;
  }

  set(id: number, change: Partial<NodeProperties>): void {
    for (const [key, value] of Object.entries(change))
      this.store.setProperty(this.nodeOf(id), key as keyof NodeProperties, value);
    this.store.doc.commit();
  }

  move(node: string, dx: number, dy: number): void {
    const { bounds } = this.store.getNode(node)!.properties;
    this.store.setProperty(node, 'bounds', { ...bounds, x: bounds.x + dx, y: bounds.y + dy });
  }

  add(type: 'TEXT' | 'RECTANGLE' | 'ELLIPSE', properties: NodeInput, parent = this.baseline.frame) {
    return this.store.createNode(type, parent, properties);
  }

  async savePicture(color: { r: number; g: number; b: number }): Promise<string> {
    const picture = sharp({ create: { width: 10, height: 10, channels: 3, background: color } });
    const png = await picture.png().toBuffer();
    writeFileSync(join(this.pictures, sha256(png)), png);
    return sha256(png);
  }

  async words(id: number, words: Record<string, string>) {
    const entry = this.baseline.entries.find(({ members }) => members.includes(id))!;
    const named = await fontIndex.find(entry.texts.flatMap(({ fonts }) => fonts));
    const { picture } = await runWorker(
      {
        ...{ type: 'words', source: this.write(), words, target: this.pictures },
        layer: { kind: entry.kind as 'layer', members: entry.members, texts: entry.texts },
        fonts: { named, bundled },
      },
      limits,
    );
    return picture;
  }

  private write(): string {
    const source = join(this.folder, sha256(this.bytes));
    writeFileSync(source, this.bytes);
    return source;
  }

  async save(agreed: string | null = null) {
    this.store.doc.commit();
    writeFileSync(join(this.folder, DESIGN_FILE), this.store.snapshot());
    writeFileSync(join(this.folder, BASELINE_FILE), JSON.stringify(this.baseline));
    const target = join(this.folder, 'saved.psd');
    const texts = this.baseline.entries.flatMap((entry) => entry.texts);
    const named = await fontIndex.find(texts.flatMap(({ fonts }) => fonts));
    const steps: string[] = [];
    const result = await runWorker(
      {
        ...{ type: 'save', source: this.write(), folder: this.folder, pictures: this.pictures },
        ...{ fonts: { named, bundled }, target, agreed },
      },
      limits,
      undefined,
      (step) => steps.push(step),
    );
    if (!('baseline' in result)) return { result, steps, after: undefined };
    const before = this.bytes;
    this.bytes = new Uint8Array(readFileSync(target));
    this.baseline = result.baseline;
    expect(sha256(this.bytes)).toBe(result.hash);
    expect(this.bytes).toHaveLength(result.size);
    // Nothing is left to be saved.
    expect(isUnchanged(planSave(this.store, this.baseline))).toBe(true);
    return { result, steps, before, after: this.bytes };
  }
}

const recordsOf = (bytes: Uint8Array) =>
  new Map(
    readTree(readStructure(bytes).records)
      .flatMap((item) => [...within(item)])
      .map(({ id, record }) => [id, record]),
  );
const outline = (bytes: Uint8Array): string => {
  type Items = ReturnType<typeof readTree>;
  const write = (items: Items): string =>
    items
      .map(({ id, record, children }) => {
        const inside = children ? `(${write(children)})` : '';
        return `${id}${record.clipping ? 'c' : ''}${inside}`;
      })
      .join(' ');
  return write(readTree(readStructure(bytes).records));
};
const pixelAt = (bytes: Uint8Array, x: number, y: number) => {
  const { width, data } = openPsd(bytes).readComposite()!;
  return [...data.subarray((y * width + x) * 4, (y * width + x) * 4 + 3)];
};
const makePoster = () => makePsd(240, 160, poster(), { composite: [230, 230, 230, 255] });

describe('a design file that is saved into its PSD', () => {
  it('changes only what was changed', async () => {
    const design = await new Design().open(makePoster());
    design.move(design.nodeOf(2), 5, 30);
    design.set(6, { name: 'Khung', visible: false });
    design.store.deleteNode(design.nodeOf(9));
    const { before, after, steps } = await design.save();
    expect(steps).toEqual(['drawing', 'reading', 'writing', 'checking']);
    expect(outline(before!)).toBe('1 2 5(6 7 8) 9 10c 11');
    expect(outline(after!)).toBe('1 2 5(6 7 8) 11');
    const [old, now] = [recordsOf(before!), recordsOf(after!)];
    for (const id of [1, 7, 8, 11]) {
      // Which layer Photoshop has selected is the only thing that may be different.
      expect({ ...now.get(id)!, isTarget: false }).toEqual({ ...old.get(id)!, isTarget: false });
    }
    expect(now.get(2)!.box).toEqual({ left: 25, top: 50, right: 45, bottom: 70 });
    expect(now.get(2)!.channels).toEqual(old.get(2)!.channels);
    // The stored picture shows the layer at its new place.
    expect(pixelAt(after!, 27, 60)).not.toEqual([230, 230, 230]);
  });

  it('keeps texts texts, with their effects in the picture', async () => {
    const design = await new Design().open(makePoster());
    const { hash, box: place } = await design.words(7, { 7: 'Hello you' });
    const old = design.store.getNode(design.nodeOf(7))!.properties;
    // The stroke lies around the letters, so there is blue at the edge.
    const { data, info } = await sharp(join(design['pictures'], hash))
      .raw()
      .toBuffer({ resolveWithObject: true });
    expect(info).toMatchObject({ width: place.width, height: place.height });
    let blue = 0;
    for (let at = 0; at < data.length; at += 4)
      if (data[at + 3] === 255 && data[at + 2]! > 200 && data[at]! < 50) blue += 1;
    expect(blue).toBeGreaterThan(50);
    design.set(7, {
      fills: [pictureFill(hash)],
      bounds: { ...old.bounds, width: place.width, height: place.height },
      psdLayer: { ...old.psdLayer!, box: place, texts: { 7: 'Hello you' } },
    });
    const { after } = await design.save();
    expect(readText(recordsOf(after!).get(7)!)).toMatchObject({
      ...{ text: 'Hello you' },
      runs: [{ length: 9, font, size: 20 }],
    });
  });

  describe('with a text in a box', () => {
    const inBox = (bottom: number) => {
      const layer = makeText(12, 'One line', { x: 20, y: 20, font });
      const shape = { shapeType: 'box' as const, boxBounds: [0, 0, 90, bottom] };
      return makePsd(240, 160, [...poster(), { ...layer, text: { ...layer.text!, ...shape } }]);
    };

    it('makes the box taller when longer words need more lines', async () => {
      const design = await new Design().open(inBox(30));
      const words = { 12: 'So many words that they need several lines' };
      const { hash, box: place } = await design.words(12, words);
      expect(place.height).toBeGreaterThan(60);
      const { baseline, store } = design;
      const entry = baseline.entries.find(({ members }) => members.includes(12))!;
      const { from } = store.getNode(entry.node)!.properties.psdLayer!;
      const drawn = { words, hash, box: place, from };
      design.set(12, withNewWords(store, baseline, entry, entry.node, drawn)!);
      const { before, after } = await design.save();
      const [text, record] = [readText(recordsOf(after!).get(12)!), recordsOf(after!).get(12)!];
      expect(text).toMatchObject({ text: words[12], box: { left: 0, top: 0, right: 90 } });
      expect(text.matrix).toEqual(readText(recordsOf(before!).get(12)!).matrix);
      expect(text.matrix[5] + text.box!.bottom).toBeGreaterThanOrEqual(record.box.bottom);
      expect(record.box.bottom - record.box.top).toBe(place.height);
    });

    it('does not show lines that the box hides when it is only resized', async () => {
      const design = await new Design().open(inBox(5));
      const { bounds } = design.store.getNode(design.nodeOf(12))!.properties;
      design.set(12, { bounds: { ...bounds, width: bounds.width * 2, height: bounds.height * 2 } });
      const { after } = await design.save();
      const { box: place } = recordsOf(after!).get(12)!;
      // The pixels are those from before, which fill the whole layer here.
      expect([place.right - place.left, place.bottom - place.top]).toEqual([160, 40]);
    });
  });

  it('refuses words for which the font is not there', async () => {
    const design = await new Design().open(makePoster());
    await expect(design.words(11, { 11: 'Else' })).rejects.toThrow(
      'The font Unknown-Bold is not available',
    );
  });

  it('gets new layers: texts, pictures, groups and copies', async () => {
    const design = await new Design().open(makePoster());
    const color = { r: 0, g: 0.5, b: 0, a: 1 };
    const solid = {
      type: 'SOLID',
      color,
      opacity: 1,
      blendMode: 'NORMAL',
      visible: true,
      stops: [],
    };
    design.add('TEXT', {
      ...{ name: 'Tiêu đề', characters: 'Tiêu đề mới', fills: [solid] },
      ...{ bounds: { x: 30, y: 100, width: 120, height: 24 } },
      textStyle: { ...defaultNodeProperties().textStyle, fontWeight: 700, fontSize: 18 },
    } as NodeInput);
    const hash = await design.savePicture({ r: 200, g: 0, b: 0 });
    const group = design.store.createNode('GROUP', design.baseline.frame, {
      ...{ name: 'Mới', bounds: { x: 200, y: 10, width: 10, height: 10 } },
    });
    const photo = { name: 'Ảnh', bounds: { x: 0, y: 0, width: 10, height: 10 } };
    design.add('RECTANGLE', { ...photo, fills: [pictureFill(hash)] }, group);
    const { properties } = design.store.getNode(design.nodeOf(9))!;
    const copy = design.add('RECTANGLE', { ...properties, name: 'Bản sao' });
    design.move(copy, 0, 90);
    const { after, result } = await design.save();
    expect(result).toHaveProperty('hash');
    expect(outline(after!)).toMatch(/^1 2 5\(6 7 8\) 9 10c 11 \d+ \d+\(\d+\) \d+ \d+c$/);
    const layers = openPsd(after!).layers;
    const [title, folder, twin, cut] = layers.slice(-4);
    expect(title).toMatchObject({ name: 'Tiêu đề', kind: 'text' });
    expect(readText(recordsOf(after!).get(design.baseline.entries.at(-4)!.id)!)).toMatchObject({
      ...{ text: 'Tiêu đề mới', runs: [{ font: 'Inter-Bold', size: 18 }] },
    });
    expect(folder).toMatchObject({ name: 'Mới', children: [{ name: 'Ảnh' }] });
    expect(folder!.children![0]!.box).toEqual({ x: 200, y: 10, width: 10, height: 10 });
    expect(twin).toMatchObject({ name: 'Bản sao', box: { x: 100, y: 110 } });
    expect(cut).toMatchObject({ clipped: true, box: { x: 105, y: 115 } });
    expect(pixelAt(after!, 205, 15)).toEqual([200, 0, 0]);

    // They are like any other layer the next time.
    design.move(copy, 0, 10);
    const again = await design.save();
    expect(outline(again.after!)).toBe(outline(after!));
  });

  it('asks first when something becomes a picture, and writes nothing', async () => {
    const design = await new Design().open(makePoster());
    const text = { bounds: { x: 30, y: 100, width: 120, height: 24 } };
    const fills = [{ type: 'SOLID', color: { r: 0, g: 0, b: 0, a: 1 } }];
    design.add('TEXT', { ...text, name: 'Smile', characters: 'Hi 😀', fills } as NodeInput);
    design.add('ELLIPSE', { ...text, name: 'Oval', fills } as NodeInput);
    const { result } = await design.save();
    expect(result).toMatchObject({
      notices: [
        { layers: ['Oval'], text: 'Saved as a picture' },
        { layers: ['Smile'], text: expect.stringContaining('has no sign for 😀') },
      ],
    });
    const { after } = await design.save((result as { digest: string }).digest);
    expect(openPsd(after!).layers.slice(-2)).toMatchObject([
      { name: 'Smile', kind: 'pixel' },
      { name: 'Oval', kind: 'pixel' },
    ]);
  });

  it('makes texts larger with sharp letters, and refuses what cannot grow', async () => {
    const design = await new Design().open(makePoster());
    const { bounds } = design.store.getNode(design.nodeOf(7))!.properties;
    const grown = { width: bounds.width * 2, height: bounds.height * 2 };
    design.set(7, { bounds: { ...bounds, ...grown } });
    const { before, after } = await design.save();
    const [old, now] = [before!, after!].map((bytes) => readText(recordsOf(bytes).get(7)!));
    expect(now!.matrix[0]).toBeCloseTo(old!.matrix[0] * 2);
    const wide = design.store.getNode(design.nodeOf(2))!.properties.bounds;
    design.set(2, { bounds: { ...wide, width: 80 } });
    const { result } = await design.save();
    expect(result).toMatchObject({ refusals: [{ layer: 'Layer 2' }] });
  });
});

describe('a PSD that cannot be changed', () => {
  it('is shown together with the reason', async () => {
    const file = makePsd(60, 40, [box(1, 0, 0)], { composite: [1, 2, 3, 255] });
    const design = await new Design().open(file);
    expect(design.baseline.problem).toBeUndefined();
    const without = makePsd(60, 40, [{ ...box(1, 0, 0), id: undefined }]);
    const old = await new Design().open(without);
    expect(old.baseline.problem).toContain('no numbers');
    expect(isUnchanged(planSave(old.store, old.baseline))).toBe(true);
  });
});
