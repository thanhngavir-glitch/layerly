/** A file this app will not read. The message is shown to the person who uploaded it. */
export class PsdError extends Error {}

export type PsdLimits = {
  /** What reading the file and drawing its largest picture may take together, in bytes. */
  memory: number;
  layers: number;
};

export const DEFAULT_LIMITS: PsdLimits = { memory: 2 * 1024 ** 3, layers: 20_000 };

/** The decoded pixels, the canvas for effects, the copy read back from it and the PNG. */
const COPIES_OF_A_PICTURE = 4;
const BASE_MEMORY = 200 * 1024 ** 2;
export const HEADER_BYTES = 26;

const COLOR_MODES: Record<number, string> = {
  0: 'Bitmap',
  1: 'Grayscale',
  2: 'Indexed',
  3: 'RGB',
  4: 'CMYK',
  7: 'Multichannel',
  8: 'Duotone',
  9: 'Lab',
};
const READABLE_MODES = new Set([0, 1, 2, 3, 4]);

export type PsdHeader = {
  width: number;
  height: number;
  channels: number;
  bits: number;
  colorMode: string;
  isLarge: boolean;
};

/** Reads the fixed start of a file. Nothing after it is looked at, and nothing is allocated. */
export function readHeader(bytes: Uint8Array): PsdHeader {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (bytes.length < HEADER_BYTES || view.getUint32(0) !== 0x38425053)
    throw new PsdError('This is not a Photoshop file');
  const version = view.getUint16(4);
  if (version !== 1 && version !== 2) throw new PsdError('This is not a Photoshop file');
  const colorMode = view.getUint16(24);
  return {
    channels: view.getUint16(12),
    height: view.getUint32(14),
    width: view.getUint32(18),
    bits: view.getUint16(22),
    colorMode: COLOR_MODES[colorMode] ?? 'Unknown',
    isLarge: version === 2,
  };
}

/** Rejects files by what they declare, before any memory is set aside for them. */
export function checkHeader(header: PsdHeader, fileBytes: number, limits: PsdLimits): void {
  const { width, height, bits, colorMode } = header;
  if (width < 1 || height < 1) throw new PsdError('The document has no size');
  if (![...READABLE_MODES].some((mode) => COLOR_MODES[mode] === colorMode))
    throw new PsdError(`${colorMode} documents are not supported. Convert it to RGB and try again`);
  if (![1, 8, 16].includes(bits))
    throw new PsdError(`Documents with ${bits} bits per channel are not supported`);
  checkPicture('The document', width, height, fileBytes, limits);
}

export function checkPicture(
  what: string,
  width: number,
  height: number,
  fileBytes: number,
  limits: PsdLimits,
): void {
  const needed = BASE_MEMORY + fileBytes + width * height * 4 * COPIES_OF_A_PICTURE;
  if (needed <= limits.memory) return;
  throw new PsdError(
    `${what} is too large (${width} × ${height} pixels). It needs about ${gigabytes(needed)} of memory and ${gigabytes(limits.memory)} are allowed`,
  );
}

function gigabytes(bytes: number): string {
  const value = bytes / 1024 ** 3;
  return `${value >= 100 ? Math.round(value) : value.toFixed(1)} GB`;
}
