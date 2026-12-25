import { DocumentStore } from '@design-studio/document';
import { describe, expect, it } from 'vitest';
import { EditorController } from './controller.js';

function editor() {
  const store = new DocumentStore(1);
  store.transact('page', () => store.createNode('PAGE', undefined, { name: 'Page 1' }));
  const controller = new EditorController(store);
  controller.resizeView({ width: 1000, height: 800 });
  return controller;
}
const picture = { name: 'hero', hash: 'a'.repeat(64), width: 200, height: 100 };

describe('placing pictures', () => {
  it('adds rectangles in a row around a point, as one undo step', () => {
    const { commands, scene, selection } = editor();
    const ids = commands.placePictures([picture, { ...picture, width: 100 }], { x: 500, y: 300 });
    const [first, second] = ids.map((id) => scene.getNode(id)!);
    expect(first!.bounds).toEqual({ x: 340, y: 250, width: 200, height: 100 });
    expect(second!.bounds).toEqual({ x: 560, y: 250, width: 100, height: 100 });
    expect([first!.name, second!.name]).toEqual(['hero', 'hero 2']);
    expect(first!.properties.fills).toMatchObject([{ type: 'IMAGE', imageHash: picture.hash, scaleMode: 'FILL' }]);
    expect(selection.value.nodeIds).toEqual(ids);
    commands.undo();
    expect(scene.topLevel()).toEqual([]);
  });

  it('goes into the frame under the point and stays upright in the world', () => {
    const { commands, scene } = editor();
    const frame = commands.create('FRAME', { x: 100, y: 100, width: 400, height: 400 });
    commands.setRotation([frame], 90);
    const [id] = commands.placePictures([picture], { x: 300, y: 300 });
    const node = scene.getNode(id!)!;
    expect(node.parentId).toBe(frame);
    expect(node.bounds.width).toBeCloseTo(200);
    expect(node.bounds.x).toBeCloseTo(200);
  });
});

describe('placing layers from somewhere else', () => {
  const layer = (name: string, x: number, y: number, width: number, height: number) => ({
    type: 'RECTANGLE' as const,
    properties: { name, bounds: { x, y, width, height } },
  });
  const popup = {
    type: 'GROUP' as const,
    properties: { name: 'Popup', bounds: { x: 40, y: 20, width: 60, height: 60 } },
    children: [layer('Panel', 0, 0, 60, 60), layer('Button', 10, 40, 40, 10)],
  };

  it('keeps names, contents and the places next to each other, as one undo step', () => {
    const { commands, scene, selection } = editor();
    const trees = [layer('icon', 0, 0, 20, 20), popup, layer('icon', 80, 90, 20, 10)];
    const ids = commands.placeTrees(trees, { x: 500, y: 300 });
    const nodes = ids.map((id) => scene.getNode(id)!);
    expect(nodes.map(({ name }) => name)).toEqual(['icon', 'Popup', 'icon']);
    expect(nodes.map(({ bounds: { x, y } }) => [x, y])).toEqual([
      [450, 250],
      [490, 270],
      [530, 340],
    ]);
    const inside = scene.childrenOf(ids[1]!).map((id) => scene.getNode(id)!.name);
    expect(inside).toEqual(['Panel', 'Button']);
    expect(selection.value.nodeIds).toEqual(ids);
    commands.undo();
    expect(scene.topLevel()).toEqual([]);
    commands.redo();
    expect(scene.topLevel()).toHaveLength(3);
  });

  it('go into the frame under the point and stay upright in the world', () => {
    const { commands, scene } = editor();
    const frame = commands.create('FRAME', { x: 100, y: 100, width: 400, height: 400 });
    commands.setRotation([frame], 90);
    const [id] = commands.placeTrees([popup], { x: 300, y: 300 });
    const node = scene.getNode(id!)!;
    expect(node.parentId).toBe(frame);
    expect([node.bounds.x, node.bounds.y].map(Math.round)).toEqual([270, 270]);
    expect(Math.round(node.bounds.width)).toBe(60);
  });

  it('does nothing without layers', () => {
    const { commands, scene } = editor();
    expect(commands.placeTrees([], { x: 0, y: 0 })).toEqual([]);
    expect(scene.topLevel()).toEqual([]);
  });
});
