import type { ExportSetting } from '@design-studio/document';
import type { EditorController } from '@design-studio/editor-engine';
import type { ExportAssets, ExportPicture, ExportWarning } from '@design-studio/io';
import type { CanvasKitRenderer, ParagraphShaper } from '@design-studio/renderer-canvaskit';
import type { CutOut } from '@design-studio/scene';
import { DOCUMENT_FONTS } from '../fonts.js';
import { readPicture, toJpeg } from './export-pictures.js';

export type ExportedFile = {
  name: string;
  bytes: Uint8Array;
  type: string;
  warnings: ExportWarning[];
};
export type ExportFormat = ExportSetting['format'];
type Written = { bytes: Uint8Array; warnings: ExportWarning[] };

const TYPES: Record<ExportFormat, string> = {
  PNG: 'image/png',
  JPG: 'image/jpeg',
  SVG: 'image/svg+xml',
  PDF: 'application/pdf',
};
const WARNINGS: Record<ExportWarning, string> = {
  emoji: 'Emoji were exported as pictures.',
  'missing-picture': 'A picture could not be loaded and is missing.',
};

export function describeWarnings(warnings: Iterable<ExportWarning>): string {
  return [...new Set(warnings)].map((warning) => WARNINGS[warning]).join(' ');
}

const FORBIDDEN = '<>:"/\\|?*';

/** A name that every system accepts for a file. */
export function fileName(layer: string, suffix: string, format: ExportFormat): string {
  const allowed = [...`${layer}${suffix}`]
    .map((sign) => (sign < ' ' || FORBIDDEN.includes(sign) ? '-' : sign))
    .slice(0, 120)
    .join('');
  const name = allowed.replace(/^[\s.]+/, '').replace(/[\s.]+$/, '');
  return `${name || 'Layer'}.${format.toLowerCase()}`;
}

/** Writes layers into one file. */
export async function exportLayers(
  controller: EditorController,
  renderer: CanvasKitRenderer,
  ids: readonly string[],
  { format, scale, suffix }: ExportSetting,
): Promise<ExportedFile> {
  controller.refresh();
  const { scene } = controller;
  const layer = scene.getNode(ids[0]!)?.name ?? 'Layer';
  const cutOut = scene.cutOut(ids);
  if (!cutOut) throw new RangeError(`“${layer}” is hidden, so there is nothing to export.`);
  const { missingPictures } = await renderer.prepare(cutOut.nodes);
  // Fonts that have just arrived can change the size of a text.
  controller.refresh();
  const { bytes, warnings } = await write(renderer, scene.cutOut(ids) ?? cutOut, layer, format, scale);
  if (missingPictures && !warnings.includes('missing-picture')) warnings.push('missing-picture');
  return { name: fileName(layer, suffix, format), bytes, type: TYPES[format], warnings };
}

async function write(
  renderer: CanvasKitRenderer,
  { nodes, area }: CutOut,
  name: string,
  format: ExportFormat,
  scale: number,
): Promise<Written> {
  if (format === 'PNG' || format === 'JPG') {
    const png = renderer.drawImage({ nodes, area, scale, opaque: format === 'JPG' });
    return { bytes: format === 'PNG' ? png : await toJpeg(png), warnings: [] };
  }
  // Writing these files takes code that most people never need, so it is loaded now.
  const { picturesOf, writePdf, writeSvg } = await import('@design-studio/io');
  const assets = await collectAssets(renderer, picturesOf(nodes));
  const source = { nodes, area, name };
  if (format === 'PDF') return writePdf(source, assets);
  const { text, warnings } = writeSvg(source, assets);
  return { bytes: new TextEncoder().encode(text), warnings };
}

async function collectAssets(
  { text }: CanvasKitRenderer,
  hashes: Iterable<string>,
): Promise<ExportAssets> {
  const pictures = new Map<string, ExportPicture>();
  for (const hash of hashes) {
    const picture = await readPicture(hash).catch(() => undefined);
    if (picture) pictures.set(hash, picture);
  }
  return { pictures, ...glyphAssets(text) };
}

/** The letters of texts, taken from what draws the canvas. */
export function glyphAssets(text?: ParagraphShaper): Omit<ExportAssets, 'pictures'> {
  return {
    glyphs: (block) => text?.glyphs(block) ?? [],
    font(family, weight) {
      const file = family === DOCUMENT_FONTS.lastResort ? undefined : text?.fonts.file(family, weight);
      return file && new Uint8Array(file);
    },
    glyphPicture: ({ fontFamily, fontWeight, fontSize }, id) =>
      text?.glyphPicture(fontFamily, fontWeight, fontSize, id),
  };
}

/** Saves a file on the computer. */
export function download({ name, bytes, type }: Omit<ExportedFile, 'warnings'>): void {
  const url = URL.createObjectURL(new Blob([bytes as Uint8Array<ArrayBuffer>], { type }));
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  link.click();
  // Safari reads the file only after the click has been handled.
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

/** Saves one file as it is and several together in a zip file. */
export async function downloadAll(files: readonly ExportedFile[], archive: string): Promise<void> {
  if (files.length === 1) return download(files[0]!);
  download({ name: `${archive}.zip`, bytes: await zipped(files), type: 'application/zip' });
}

/** Marked as made on Unix. Otherwise some tools read names as DOS did and fail on Vietnamese. */
const UNIX_FILE = { os: 3, attrs: 0o100644 * 0x10000, level: 0 } as const;

export async function zipped(files: readonly ExportedFile[]): Promise<Uint8Array> {
  const { zipSync } = await import('fflate');
  const entries: Record<string, [Uint8Array, typeof UNIX_FILE]> = {};
  for (const { name, bytes } of files)
    entries[freeName(name, Object.keys(entries))] = [bytes, UNIX_FILE];
  return zipSync(entries);
}

/** Two layers can have the same name, two files cannot. */
export function freeName(name: string, taken: readonly string[]): string {
  const used = new Set(taken.map((other) => other.toLowerCase()));
  const dot = name.lastIndexOf('.');
  let free = name;
  for (let count = 2; used.has(free.toLowerCase()); count += 1)
    free = `${name.slice(0, dot)} ${count}${name.slice(dot)}`;
  return free;
}
