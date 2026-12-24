// eslint-disable-next-line @typescript-eslint/triple-slash-reference
/// <reference types="node" />
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { Resvg } from '@resvg/resvg-js';
import { getDocument, type PDFDocumentProxy } from 'pdfjs-dist/legacy/build/pdf.mjs';
import pixelmatch from 'pixelmatch';
import { PNG } from 'pngjs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { writePdf, writeSvg, type ExportAssets, type ExportSource } from '@design-studio/io';
import { drawImage, loadCanvasKit, ParagraphShaper, PictureLibrary } from '@design-studio/renderer-canvaskit';
import { SceneGraph } from '@design-studio/scene';
import { DOCUMENT_FONTS } from '../fonts.js';
import { glyphAssets } from './export-layers.js';
import { SAMPLE_SIZE, sampleDocument, samplePhoto } from './fixtures.js';

/** Part of the pixels that may differ from the PNG file. */
const LIMIT = 0.01;
const SCALE = 2;
/** Set this to look at the files and at what differs. */
const folder = process.env.FIDELITY_DIR;
const root = resolve(import.meta.dirname, '../../../public');

const { store, frames } = sampleDocument();
const scene = new SceneGraph(store);
const names = [...frames.keys()];
const photo = new PNG(SAMPLE_SIZE);
photo.data.set(samplePhoto());
let ck: any;
let text: ParagraphShaper;
let pictures: PictureLibrary;
let assets: ExportAssets;

beforeAll(async () => {
  const plain = await loadCanvasKit();
  // There is no canvas element here to read a picture from.
  const fromPixels = ({ data, width, height }: PNG) =>
    plain.MakeImage(
      {
        width,
        height,
        colorType: plain.ColorType.RGBA_8888,
        alphaType: plain.AlphaType.Unpremul,
        colorSpace: plain.ColorSpace.SRGB,
      },
      new Uint8Array(data),
      width * 4,
    );
  ck = Object.create(plain, { MakeImageFromCanvasImageSource: { value: fromPixels } });
  const read = async (url: string) => new Uint8Array(readFileSync(`${root}${url}`)).buffer;
  text = new ParagraphShaper(ck, DOCUMENT_FONTS, read, () => {});
  await text.loadDefault();
  scene.setTextShaper(text);
  scene.rebuild();
  const { width, height } = photo;
  pictures = new PictureLibrary(ck, async () => ({ source: photo as never, width, height }), () => {});
  await pictures.ready(['photo']);
  const bytes = new Uint8Array(PNG.sync.write(photo));
  assets = {
    ...glyphAssets(text),
    pictures: new Map([['photo', { bytes, type: 'image/png', width, height }]]),
  };
});

async function sourceOf(name: string): Promise<ExportSource> {
  const ids = [frames.get(name)!];
  for (const node of scene.cutOut(ids)!.nodes)
    for (let round = 0; node.text && !text.isReady(node.text) && round < 3; round += 1)
      await text.prepare(node.text);
  scene.setTextShaper(text);
  scene.rebuild();
  return { ...scene.cutOut(ids)!, name };
}
const drawPng = ({ nodes, area }: ExportSource) =>
  PNG.sync.read(
    Buffer.from(drawImage(ck, { nodes: [...nodes], area, scale: SCALE }, pictures, text)),
  );
function drawSvg(svg: string): PNG {
  const fitTo = { mode: 'zoom' as const, value: SCALE };
  return PNG.sync.read(new Resvg(svg, { fitTo, font: { loadSystemFonts: false } }).render().asPng());
}
const openPdf = (bytes: Uint8Array): Promise<PDFDocumentProxy> =>
  getDocument({ data: bytes.slice(), verbosity: 0 }).promise;
type Drawing = { canvas: HTMLCanvasElement; context: CanvasRenderingContext2D };

async function drawPdf(bytes: Uint8Array): Promise<PNG> {
  const pdf = await openPdf(bytes);
  const page = await pdf.getPage(1);
  const viewport = page.getViewport({ scale: SCALE });
  const factory = pdf.canvasFactory as { create(width: number, height: number): Drawing };
  const { canvas, context } = factory.create(viewport.width, viewport.height);
  await page.render({ canvas, viewport }).promise;
  const { width, height } = canvas;
  const image = new PNG({ width, height });
  image.data.set(context.getImageData(0, 0, width, height).data);
  await pdf.loadingTask.destroy();
  return image;
}

const measured: Record<string, Record<string, string>> = {};
const file = (name: string, end: string) => `${folder}/${name.replaceAll(' ', '-')}${end}`;

function difference(name: string, kind: string, actual: PNG, expected: PNG): number {
  const { width, height } = expected;
  expect([actual.width, actual.height]).toEqual([width, height]);
  const marks = new PNG({ width, height });
  const count = pixelmatch(expected.data, actual.data, marks.data, width, height, { threshold: 0.1 });
  if (folder) {
    const strip = new PNG({ width: width * 3, height });
    [expected, actual, marks].forEach((image, index) =>
      PNG.bitblt(image, strip, 0, 0, width, height, index * width, 0),
    );
    writeFileSync(file(name, `-${kind}.png`), PNG.sync.write(strip));
  }
  const share = count / (width * height);
  (measured[name] ??= {})[kind] = `${(share * 100).toFixed(3)}%`;
  return share;
}
beforeAll(() => {
  if (folder) mkdirSync(folder, { recursive: true });
});
afterAll(() => {
  if (folder) console.table(measured);
});

describe('files that look like the canvas', () => {
  const warningsOf = (name: string) => (name.includes('emoji') ? ['emoji'] : []);

  it.each(names)('writes %s as SVG', async (name) => {
    const source = await sourceOf(name);
    const { text: svg, warnings } = writeSvg(source, assets);
    if (folder) writeFileSync(file(name, '.svg'), svg);
    expect(difference(name, 'svg', drawSvg(svg), drawPng(source))).toBeLessThan(LIMIT);
    expect(warnings).toEqual(warningsOf(name));
  });

  it.each(names)('writes %s as PDF', async (name) => {
    const source = await sourceOf(name);
    const { bytes, warnings } = await writePdf(source, assets);
    if (folder) writeFileSync(file(name, '.pdf'), bytes);
    expect(difference(name, 'pdf', await drawPdf(bytes), drawPng(source))).toBeLessThan(LIMIT);
    expect(warnings).toEqual(warningsOf(name));
  });
});

describe('text in a PDF', () => {
  it('can be copied as it was typed', async () => {
    const { bytes } = await writePdf(await sourceOf('Vietnamese text'), assets);
    const pdf = await openPdf(bytes);
    const { items } = await (await pdf.getPage(1)).getTextContent();
    const words = items
      .map((item) => ('str' in item ? `${item.str}${item.hasEOL ? ' ' : ''}` : ''))
      .join('')
      .replace(/\s+/g, ' ')
      .normalize('NFC');
    expect(words).toContain('Người Việt ưu tiên');
    expect(words).toContain('chất lượng');
    expect(words).toContain('huyện Ứng Hòa');
    await pdf.loadingTask.destroy();
  });
});
