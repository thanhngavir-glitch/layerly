import { describe, expect, it } from 'vitest';
import { checkHeader, checkPicture, DEFAULT_LIMITS, PsdError, readHeader } from './limits.js';

function header(change: { width?: number; height?: number; bits?: number; mode?: number } = {}) {
  const { width = 100, height = 50, bits = 8, mode = 3 } = change;
  const bytes = new Uint8Array(26);
  const view = new DataView(bytes.buffer);
  view.setUint32(0, 0x38425053);
  view.setUint16(4, 1);
  view.setUint16(12, 4);
  view.setUint32(14, height);
  view.setUint32(18, width);
  view.setUint16(22, bits);
  view.setUint16(24, mode);
  return bytes;
}

describe('file header', () => {
  it('reads the size and the color mode', () => {
    expect(readHeader(header())).toMatchObject({
      width: 100,
      height: 50,
      bits: 8,
      colorMode: 'RGB',
      isLarge: false,
    });
  });

  it('refuses other files and files that end too early', () => {
    expect(() => readHeader(new TextEncoder().encode('%PDF-1.7 not a photoshop file'))).toThrow(
      PsdError,
    );
    expect(() => readHeader(header().subarray(0, 10))).toThrow('not a Photoshop file');
  });

  it('refuses a small file that declares a huge document', () => {
    const huge = readHeader(header({ width: 300_000, height: 300_000 }));
    expect(() => checkHeader(huge, 26, DEFAULT_LIMITS)).toThrow(/too large \(300000 × 300000/);
  });

  it('names the color mode or depth it cannot read', () => {
    expect(() => checkHeader(readHeader(header({ mode: 9 })), 26, DEFAULT_LIMITS)).toThrow(/^Lab/);
    expect(() => checkHeader(readHeader(header({ bits: 32 })), 26, DEFAULT_LIMITS)).toThrow(
      /32 bits/,
    );
  });

  it('accepts the largest file the upload limit lets through at a usual size', () => {
    expect(() =>
      checkHeader(readHeader(header({ width: 4000, height: 4000 })), 1024 ** 3, DEFAULT_LIMITS),
    ).not.toThrow();
  });

  it('counts the size of the file against the allowed memory', () => {
    expect(() => checkPicture('x', 9000, 9000, 1024 ** 3, DEFAULT_LIMITS)).toThrow(PsdError);
    expect(() => checkPicture('x', 9000, 9000, 1024 ** 2, DEFAULT_LIMITS)).not.toThrow();
  });
});
