// eslint-disable-next-line @typescript-eslint/triple-slash-reference
/// <reference types="node" />
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { PNG } from 'pngjs';
import { beforeAll, describe, expect, it } from 'vitest';
import { DocumentStore, joinId, type NodeProperties } from '@design-studio/document';
import { EditorController, strokeOf } from '@design-studio/editor-engine';
import { drawImage, loadCanvasKit, ParagraphShaper } from '@design-studio/renderer-canvaskit';
import { DOCUMENT_FONTS } from '../../editor/fonts.js';

const AREA = { x: 0, y: 0, width: 900, height: 700 };
const root = resolve(import.meta.dirname, '../../../public');
let ck: any;
let text: ParagraphShaper;

const solid = (r: number, g: number, b: number, opacity = 1): NodeProperties['fills'] => [
  { type: 'SOLID', color: { r, g, b, a: 1 }, opacity, visible: true, blendMode: 'NORMAL', stops: [] },
];
const stroke = (weight: number) => [strokeOf(solid(0.1, 0.1, 0.3)[0]!, weight)];

beforeAll(async () => {
  ck = await loadCanvasKit();
  const read = async (url: string) => new Uint8Array(readFileSync(`${root}${url}`)).buffer;
  text = new ParagraphShaper(ck, DOCUMENT_FONTS, read, () => {});
  await text.loadDefault();
});

/** A button with a turned star and a badge that is an instance itself, all of it cut off. */
function workspace() {
  const store = new DocumentStore();
  store.transact('page', () => store.createNode('PAGE', undefined, { name: 'Page 1' }));
  const controller = new EditorController(store, { mac: true });
  controller.resizeView({ width: 900, height: 700 });
  controller.setTextShaper(text);
  const { commands, scene } = controller;
  const badge = commands.create('FRAME', { x: 700, y: 20, width: 40, height: 40 });
  const dot = commands.create('ELLIPSE', { x: 0, y: 0, width: 40, height: 40 }, badge);
  commands.edit([dot], () => ({ fills: solid(0.9, 0.2, 0.2), strokes: stroke(3) }));
  commands.components.create([badge]);

  const button = commands.create('FRAME', { x: 20, y: 20, width: 200, height: 60 });
  const plate = commands.create('RECTANGLE', { x: 0, y: 0, width: 200, height: 60 }, button);
  const star = commands.create('STAR', { x: 20, y: 10, width: 40, height: 40 }, button);
  const label = commands.create('TEXT', { x: 70, y: 20, width: 80, height: 20 }, button);
  commands.edit([button], () => ({ clipContent: true, cornerRadius: 18 }));
  commands.edit([plate], () => ({ fills: solid(0.2, 0.5, 0.9), strokes: stroke(4), cornerRadius: 18 }));
  commands.edit([star], () => ({ fills: solid(1, 0.8, 0.2, 0.7) }));
  commands.setRotation([star], 20);
  commands.edit([label], () => ({ characters: 'Chơi ngay' }));
  commands.components.create([button]);
  const inner = commands.components.placeAt(badge, { x: 195, y: 45 })!;
  commands.reparent([inner], button);

  const instance = commands.components.placeAt(button, { x: 400, y: 300 })!;
  const layer = (...path: string[]) => joinId(instance, path.join('/'));
  const picture = () => {
    controller.refresh();
    const nodes = scene.getRenderTree();
    return PNG.sync.read(Buffer.from(drawImage(ck, { nodes, area: AREA, scale: 2 }, undefined, text)));
  };
  return { commands, scene, controller, badge, dot, button, plate, star, label, inner, instance, layer, picture };
}
type Workspace = ReturnType<typeof workspace>;

const cases: Record<string, (w: Workspace) => void> = {
  'as it comes': () => {},
  'turned, between pixels and see-through': ({ commands, instance }) => {
    commands.setPosition([instance], { x: 310.37, y: 270.61 });
    commands.setRotation([instance], 33);
    commands.edit([instance], () => ({ opacity: 0.6 }));
  },
  mirrored: ({ commands, instance }) => {
    commands.flip(instance, 'x');
    commands.setRotation([instance], -12);
  },
  'in another size': ({ commands, instance }) => {
    commands.setSize([instance], { width: 333, height: 47 });
  },
  'with other colours and words': ({ commands, instance, layer, plate, label, star }) => {
    commands.edit([layer(plate)], () => ({ fills: solid(0.1, 0.7, 0.3), opacity: 0.8 }));
    commands.edit([instance], () => ({ cornerRadius: 4, strokes: stroke(2) }));
    commands.typeText(layer(label), 0, 9, 'Bỏ qua lượt');
    commands.toggleVisible([layer(star)]);
  },
  'with changes to the instance inside of it': ({ commands, layer, inner, dot }) => {
    commands.edit([layer(inner, dot)], () => ({ fills: solid(0.6, 0.2, 0.8) }));
    commands.edit([layer(inner)], () => ({ opacity: 0.5 }));
  },
};

describe('detaching an instance', () => {
  it.each(Object.keys(cases))('changes no pixel: %s', (name) => {
    const w = workspace();
    cases[name]!(w);
    const before = w.picture();
    w.commands.components.detach([w.instance]);
    const after = w.picture();
    expect(w.scene.getNode(w.instance)!.type).toBe('FRAME');
    expect(Buffer.compare(after.data, before.data)).toBe(0);
    // The instance is really in the picture.
    w.commands.delete([w.instance]);
    expect(Buffer.compare(w.picture().data, before.data)).not.toBe(0);
  });
});
