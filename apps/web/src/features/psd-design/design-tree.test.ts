import { DocumentStore } from '@design-studio/document';
import { EditorController } from '@design-studio/editor-engine';
import { toDesignNodes, walkNodes, type DesignNode, type PsdNode } from '@design-studio/psd-io';
import { group, layer } from '@design-studio/psd-io/test-nodes';
import { beforeEach, describe, expect, it } from 'vitest';
import { toFrame, toTrees } from './design-tree.js';

const at = (name: string, x: number, y: number, width: number, height: number, change = {}) => {
  const box = { x, y, width, height };
  return layer(name, {
    frame: box,
    picture: { ...box, hash: `${name} picture`, bytes: 1 },
    ...change,
  });
};
const stored = (node: DesignNode) =>
  node.picture?.kind === 'stored' ? { ...node, hash: node.picture.hash } : undefined;

let controller: EditorController;
beforeEach(() => {
  const store = new DocumentStore(1);
  store.transact('page', () => store.createNode('PAGE', undefined, { name: 'Page 1' }));
  controller = new EditorController(store);
  controller.resizeView({ width: 1000, height: 800 });
});
const nodes: PsdNode[] = [
  at('Back', 0, 0, 400, 300, { locked: true }),
  group(
    'Popup',
    [
      at('icon', 100, 50, 30, 20),
      group('Inner', [
        at('icon', 180, 90, 40, 40, { visible: false }),
        at('Edge', 90, 200, 10, 10),
      ]),
    ],
    { opacity: 0.5 },
  ),
];
/** Name, type and place in the world of everything on the page, back to front. */
const outline = (id: string, depth = 0): unknown[] => {
  const node = controller.scene.getNode(id)!;
  const { x, y, width, height } = node.bounds;
  return [
    ['-'.repeat(depth) + node.name, node.type, x, y, width, height],
    ...node.children.flatMap((child) => outline(child, depth + 1)),
  ];
};

describe('layers of a Photoshop file in a design file', () => {
  it('keep their places, order, names and settings in a frame of the same size', () => {
    const trees = toTrees(toDesignNodes(nodes).nodes, stored);
    const size = { width: 400, height: 300 };
    const [frame] = controller.commands.placeTrees([toFrame('File', size, trees)], {
      x: 500,
      y: 400,
    });
    // The middle of the frame is at the point, so its corner is at 300, 250.
    expect(outline(frame!)).toEqual([
      ['File', 'FRAME', 300, 250, 400, 300],
      ['-Back', 'RECTANGLE', 300, 250, 400, 300],
      ['-Popup', 'GROUP', 390, 300, 130, 160],
      ['--icon', 'RECTANGLE', 400, 300, 30, 20],
      ['--Inner', 'GROUP', 390, 340, 130, 120],
      ['---icon', 'RECTANGLE', 480, 340, 40, 40],
      ['---Edge', 'RECTANGLE', 390, 450, 10, 10],
    ]);
    const byName = (name: string) =>
      controller.store
        .getNodeIds()
        .map((id) => controller.store.getNode(id)!.properties)
        .filter((properties) => properties.name === name);
    expect(byName('File')[0]).toMatchObject({ clipContent: true, fills: [] });
    expect(byName('Back')[0]).toMatchObject({ locked: true, visible: true });
    expect(byName('Popup')[0]).toMatchObject({ opacity: 0.5, locked: false });
    expect(byName('icon').map(({ visible }) => visible)).toEqual([true, false]);
    expect(byName('Edge')[0]!.fills).toMatchObject([
      { type: 'IMAGE', imageHash: 'Edge picture', scaleMode: 'FILL' },
    ]);
  });

  it('come in together as one step and go into the frame that is there', () => {
    const { commands, scene, selection } = controller;
    const frame = commands.create('FRAME', { x: 100, y: 100, width: 600, height: 600 });
    const inner = [...walkNodes(nodes)].filter(({ node }) => node.name === 'icon');
    const ids = new Set([nodes[0]!.id, inner[0]!.node.id]);
    const trees = toTrees(toDesignNodes(nodes, { ids }).nodes, stored);
    const placed = commands.placeTrees(trees, { x: 400, y: 400 });
    expect(placed.map((id) => outline(id)[0])).toEqual([
      ['Back', 'RECTANGLE', 200, 250, 400, 300],
      ['icon', 'RECTANGLE', 300, 300, 30, 20],
    ]);
    expect(scene.getNode(frame)!.children).toEqual(placed);
    expect(selection.value.nodeIds).toEqual(placed);
    commands.undo();
    expect(scene.getNode(frame)!.children).toEqual([]);
    commands.redo();
    expect(scene.getNode(frame)!.children).toHaveLength(2);
  });

  it('are left out when there is no picture of them, with groups that would be empty', () => {
    const design = toDesignNodes(nodes).nodes;
    const trees = toTrees(design, (node) => (node.name === 'icon' ? undefined : stored(node)));
    const [, popup] = trees;
    expect(popup!.properties.bounds).toEqual({ x: 90, y: 200, width: 10, height: 10 });
    expect(popup!.children![0]!.children).toHaveLength(1);
    expect(toTrees(design.slice(1), () => undefined)).toEqual([]);
  });
});
