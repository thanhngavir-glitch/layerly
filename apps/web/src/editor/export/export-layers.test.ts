import { describe, expect, it } from 'vitest';
import { unzipSync } from 'fflate';
import { describeWarnings, fileName, freeName, zipped } from './export-layers.js';
import { isPlainPng, jpegOrientation } from './export-pictures.js';

describe('names of files', () => {
  it('takes the name of the layer and keeps Vietnamese letters', () => {
    expect(fileName('Nút Chơi ngay', '@2x', 'PNG')).toBe('Nút Chơi ngay@2x.png');
  });
  it('has nothing that a system does not accept', () => {
    expect(fileName('Icon/Home: 24?', '', 'SVG')).toBe('Icon-Home- 24-.svg');
    expect(fileName('../..', '', 'PDF')).toBe('-.pdf');
    expect(fileName(' . ', '', 'JPG')).toBe('Layer.jpg');
    expect(fileName('🎉'.repeat(200), '', 'PNG')).toHaveLength(244);
  });
  it('never uses a name twice', () => {
    expect(freeName('a.png', [])).toBe('a.png');
    expect(freeName('A.png', ['a.png', 'a 2.png'])).toBe('A 3.png');
  });
  it('are readable in a zip file for every system', async () => {
    const file = { name: 'Nhiệm vụ.svg', bytes: new Uint8Array([1, 2]), type: '', warnings: [] };
    const archive = await zipped([file, file]);
    expect(Object.keys(unzipSync(archive))).toEqual(['Nhiệm vụ.svg', 'Nhiệm vụ 2.svg']);
    const view = new DataView(archive.buffer, archive.byteOffset);
    const list = view.getUint32(archive.byteLength - 6, true);
    // Made on Unix, a name in UTF-8, and readable by the one who unpacks it.
    expect(view.getUint8(list + 5)).toBe(3);
    expect(view.getUint16(list + 8, true) & 0x800).toBe(0x800);
    expect((view.getUint32(list + 38, true) >>> 16).toString(8)).toBe('100644');
  });
  it('says each problem once', () => {
    expect(describeWarnings(['emoji', 'emoji'])).toBe('Emoji were exported as pictures.');
  });
});

describe('pictures that go into a file as they are', () => {
  const png = (depth: number, interlace: number) => {
    const bytes = new Uint8Array(40);
    bytes.set([0x89, 0x50, 0x4e, 0x47]);
    bytes[24] = depth;
    bytes[28] = interlace;
    return bytes;
  };
  const jpeg = (orientation: number, little: boolean) => {
    const bytes = new Uint8Array(60);
    const view = new DataView(bytes.buffer);
    view.setUint32(0, 0xffd8ffe1);
    view.setUint16(4, 40);
    view.setUint32(6, 0x45786966);
    view.setUint16(12, little ? 0x4949 : 0x4d4d);
    view.setUint16(14, 42, little);
    view.setUint32(16, 8, little);
    view.setUint16(20, 1, little);
    view.setUint16(22, 0x0112, little);
    view.setUint16(24, 3, little);
    view.setUint32(26, 1, little);
    view.setUint16(30, orientation, little);
    return bytes;
  };
  it('knows the kinds of PNG that PDF can store', () => {
    expect([isPlainPng(png(8, 0)), isPlainPng(png(16, 0)), isPlainPng(png(8, 1))]).toEqual([true, false, false]);
    expect(isPlainPng(jpeg(1, true))).toBe(false);
  });
  it('sees how a camera was held', () => {
    expect([jpegOrientation(jpeg(6, true)), jpegOrientation(jpeg(8, false))]).toEqual([6, 8]);
    expect(jpegOrientation(new Uint8Array([0xff, 0xd8, 0xff, 0xda, 0, 0, 0, 0]))).toBe(1);
  });
});
