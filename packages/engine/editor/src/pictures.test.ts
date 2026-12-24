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
