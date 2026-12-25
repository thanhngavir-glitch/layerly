/// <reference types="node" />
import { unzipSync } from 'fflate';
import { beforeAll, describe, expect, it } from 'vitest';
import type { PsdManifest, PsdNode } from '@design-studio/psd-io';
import { openPsd } from '@design-studio/psd-io/read';
import { makePsd, type MadeLayer } from '@design-studio/psd-io/samples';
import { convertPsd, readImage, toImage } from '@design-studio/psd-render';
import { loadCanvasKit } from '@design-studio/psd-render/node';
import { addSetting, changeSetting, type ExportSetting } from '../../ui/export-settings/index.js';
import { writableFormats } from './encode.js';
import { runExport } from './export-job.js';
import { planExport, targetsOf, type ExportTarget } from './export-plan.js';
import { ZipWriter } from './zip.js';

let ck: any;
beforeAll(async () => {
  ck = await loadCanvasKit();
});

const PNG = addSetting([]);
const PNG_1_2 = addSetting(PNG);
const setting = (change: Partial<ExportSetting>) => changeSetting(PNG, 1, change);

/** Makes a document and stores its pictures as PNG, like the server does. */
async function open(layers: MadeLayer[], width = 40, height = 40) {
  const pictures = new Map<string, Uint8Array>();
  const manifest: PsdManifest = await convertPsd(ck, openPsd(makePsd(width, height, layers)), {
    store: async (pixels) => {
      const image = toImage(ck, pixels);
      const bytes = image.encodeToBytes() as Uint8Array;
      image.delete();
      const hash = String(pictures.size);
      pictures.set(hash, bytes);
      return { hash, bytes: bytes.length };
    },
  });
  const run = async (
    what: ExportTarget[] | string[],
    settings: ExportSetting[],
    { trims = true, hidden = [] as string[] } = {},
  ) => {
    const all = targetsOf(manifest.children, new Set(Array.from({ length: 99 }, (_, id) => id)));
    const targets = what.map((each) =>
      typeof each === 'string'
        ? all.find((target) => target.kind === 'node' && target.node.name === each)!
        : each,
    );
    const files = new Map<string, Uint8Array>();
    const lossy: { format: string; quality: number }[] = [];
    const empty = await runExport(ck, {
      plan: planExport(targets, settings, { fileName: 'Test.psd' }),
      nodes: manifest.children,
      isVisible: (node: PsdNode) => node.visible && !hidden.includes(node.name),
      trims,
      readPicture: async ({ hash }) => pictures.get(hash)!,
      save: (path, bytes) => files.set(path, bytes),
      // Node has no writer for JPG and WebP. This keeps the pixels one would get.
      encodeLossy: async (pixels, format, quality) => {
        lossy.push({ format, quality });
        const image = toImage(ck, pixels);
        const bytes = image.encodeToBytes() as Uint8Array;
        image.delete();
        return bytes;
      },
    });
    return { files, empty, lossy };
  };
  return { manifest, pictures, run };
}

function decode(bytes: Uint8Array | undefined) {
  const image = ck.MakeImageFromEncoded(bytes);
  const pixels = readImage(ck, image);
  image.delete();
  const at = (x: number, y: number) => {
    const start = (y * pixels.width + x) * 4;
    return [...pixels.data.slice(start, start + 4)];
  };
  return { size: [pixels.width, pixels.height], at };
}
const square = (name: string, left: number, paint: Rgba): MadeLayer => ({
  name,
  left,
  top: 5,
  right: left + 10,
  bottom: 25,
  paint,
});
type Rgba = [number, number, number, number];
const RED: Rgba = [255, 0, 0, 255];
const BLUE: Rgba = [0, 0, 255, 255];

describe('exporting layers', () => {
  it('hands out the stored picture of a layer as it is', async () => {
    const { run, manifest, pictures } = await open([square('icon', 2, RED)]);
    const { files } = await run(['icon'], PNG);
    expect(files.get('icon.png')).toBe(pictures.get(manifest.children[0]!.picture!.hash));
  });

  it('makes the larger sizes exact multiples of the trimmed picture', async () => {
    const { run } = await open([square('icon', 2, RED)]);
    const { files } = await run(['icon'], addSetting(PNG_1_2));
    expect([...files.keys()]).toEqual(['icon.png', 'icon@2x.png', 'icon@3x.png']);
    expect(decode(files.get('icon.png')).size).toEqual([10, 20]);
    expect(decode(files.get('icon@2x.png')).size).toEqual([20, 40]);
    expect(decode(files.get('icon@3x.png')).size).toEqual([30, 60]);
    expect(decode(files.get('icon@2x.png')).at(0, 0)).toEqual(RED);
  });

  it('puts a group together with what is switched on now', async () => {
    const group = { name: 'pair', children: [square('a', 2, RED), square('b', 25, BLUE)] };
    const { run } = await open([group]);
    const both = decode((await run(['pair'], PNG)).files.get('pair.png'));
    expect(both.size).toEqual([33, 20]);
    expect(both.at(32, 0)).toEqual(BLUE);
    const one = decode((await run(['pair'], PNG, { hidden: ['b'] })).files.get('pair.png'));
    expect(one.size).toEqual([10, 20]);
  });

  it('fills a JPG with the chosen color where the picture is transparent', async () => {
    const group = { name: 'pair', children: [square('a', 2, RED), square('b', 25, BLUE)] };
    const { run } = await open([group]);
    const jpg = setting({ format: 'jpg', background: '#20c060', quality: 75 });
    const { files, lossy } = await run(['pair'], jpg);
    expect(lossy).toEqual([{ format: 'jpg', quality: 75 }]);
    const picture = decode(files.get('pair.jpg'));
    expect(picture.at(16, 10)).toEqual([0x20, 0xc0, 0x60, 255]);
    expect(picture.at(3, 10)).toEqual(RED);
  });

  it('exports an area in exactly its size, also when it is mostly empty', async () => {
    const { run } = await open([square('icon', 2, RED)]);
    const area = { x: 0, y: 0, width: 30, height: 20 };
    const { files } = await run([{ kind: 'area', area }], setting({ scale: 3, suffix: '@3x' }));
    const picture = decode(files.get('Test 30x20@3x.png'));
    expect(picture.size).toEqual([90, 60]);
    expect(picture.at(15, 30)).toEqual(RED);
    expect(picture.at(80, 5)).toEqual([0, 0, 0, 0]);
  });

  it('says which layers have nothing to see and goes on with the others', async () => {
    const group = { name: 'pair', children: [square('a', 2, RED)] };
    const { run } = await open([group, square('icon', 2, RED)]);
    const { files, empty } = await run(['pair', 'icon'], PNG_1_2, { hidden: ['a'] });
    expect([...files.keys()]).toEqual(['icon.png', 'icon@2x.png']);
    expect(empty).toHaveLength(1);
  });

  it('offers WebP only where it can be written', async () => {
    expect(await writableFormats(async () => new Uint8Array())).toContain('webp');
    const fail = () => Promise.reject(new Error('no'));
    expect(await writableFormats(fail)).toEqual(['png', 'jpg']);
  });
});

describe('the archive', () => {
  it('keeps names with Vietnamese letters and folders, and every byte', async () => {
    const zip = new ZipWriter();
    const large = new Uint8Array(20 * 1024 * 1024).map((_, index) => index % 251);
    zip.add('Màn chờ/Nút Đóng@2x.png', new Uint8Array([1, 2, 3]));
    zip.add('large.png', large);
    const files = unzipSync(new Uint8Array(await zip.finish().arrayBuffer()));
    expect(Object.keys(files)).toEqual(['Màn chờ/Nút Đóng@2x.png', 'large.png']);
    expect([...files['Màn chờ/Nút Đóng@2x.png']!]).toEqual([1, 2, 3]);
    expect(Buffer.from(files['large.png']!).equals(Buffer.from(large))).toBe(true);
  });
});
