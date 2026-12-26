import { open, readdir, type FileHandle } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import type { FontFile } from './font-files.js';

/** Where fonts are on a computer when the settings do not say it. */
export const SYSTEM_FONTS =
  process.platform === 'darwin'
    ? ['/System/Library/Fonts', '/Library/Fonts', join(homedir(), 'Library/Fonts')]
    : [];

const FONT = /\.(ttf|otf|ttc|otc)$/i;
/** Fonts that were installed in the meantime are found after this time. */
const LOOK_AGAIN_MS = 60_000;
const MAX_NAMES = 1024 * 1024;
const POSTSCRIPT_NAME = 6;

/** Finds the font files on this computer by the names that Photoshop uses. */
export class FontIndex {
  private found: Promise<Map<string, FontFile>> | undefined;
  private lookedAt = 0;

  constructor(private readonly folders: readonly string[]) {}

  /** The files of those fonts that are here. */
  async find(names: Iterable<string>): Promise<Record<string, FontFile>> {
    const wanted = [...new Set(names)];
    let known = await this.look(false);
    if (wanted.some((name) => !known.has(name)) && Date.now() - this.lookedAt > LOOK_AGAIN_MS)
      known = await this.look(true);
    return Object.fromEntries(
      wanted.flatMap((name) => (known.has(name) ? [[name, known.get(name)!]] : [])),
    );
  }

  private look(again: boolean): Promise<Map<string, FontFile>> {
    if (!this.found || again) {
      this.lookedAt = Date.now();
      this.found = readFolders(this.folders);
    }
    return this.found;
  }
}

async function readFolders(folders: readonly string[]): Promise<Map<string, FontFile>> {
  const fonts = new Map<string, FontFile>();
  for (const folder of folders) {
    const entries = await readdir(folder, { recursive: true }).catch(() => []);
    for (const name of entries.filter((entry) => FONT.test(entry)).sort()) {
      const path = join(folder, name);
      // A damaged file is no reason to do without all others.
      for (const [font, face] of await namesIn(path).catch(() => []))
        if (!fonts.has(font)) fonts.set(font, { path, ...(face !== undefined && { face }) });
    }
  }
  return fonts;
}

type NamedFace = [name: string, face: number | undefined];

/** The PostScript names in a font file. Only the tables with the names are read. */
export async function namesIn(path: string): Promise<NamedFace[]> {
  const file = await open(path, 'r');
  try {
    const head = await readAt(file, 0, 12);
    if (head.toString('latin1', 0, 4) !== 'ttcf') {
      const name = await nameAt(file, 0);
      return name ? [[name, undefined]] : [];
    }
    const count = Math.min(head.readUInt32BE(8), 256);
    const places = await readAt(file, 12, count * 4);
    const names: NamedFace[] = [];
    for (let face = 0; face < count; face += 1) {
      const name = await nameAt(file, places.readUInt32BE(face * 4));
      if (name) names.push([name, face]);
    }
    return names;
  } finally {
    await file.close();
  }
}

async function nameAt(file: FileHandle, start: number): Promise<string | undefined> {
  const count = (await readAt(file, start + 4, 2)).readUInt16BE(0);
  const tables = await readAt(file, start + 12, count * 16);
  for (let at = 0; at < tables.length; at += 16) {
    if (tables.toString('latin1', at, at + 4) !== 'name') continue;
    const length = Math.min(tables.readUInt32BE(at + 12), MAX_NAMES);
    return postScriptName(await readAt(file, tables.readUInt32BE(at + 8), length));
  }
  return undefined;
}

function postScriptName(table: Buffer): string | undefined {
  const texts = table.readUInt16BE(4);
  for (let row = 6; row < 6 + table.readUInt16BE(2) * 12; row += 12) {
    if (table.readUInt16BE(row + 6) !== POSTSCRIPT_NAME) continue;
    const from = texts + table.readUInt16BE(row + 10);
    const bytes = Buffer.from(table.subarray(from, from + table.readUInt16BE(row + 8)));
    const isMac = table.readUInt16BE(row) === 1;
    return isMac ? bytes.toString('latin1') : bytes.swap16().toString('utf16le');
  }
  return undefined;
}

async function readAt(file: FileHandle, start: number, length: number): Promise<Buffer> {
  const { bytesRead, buffer } = await file.read(Buffer.alloc(length), 0, length, start);
  if (bytesRead < length) throw new Error('The font file ends too early');
  return buffer;
}
