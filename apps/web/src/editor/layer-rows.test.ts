import { DocumentStore } from '@design-studio/document';
import { SceneGraph } from '@design-studio/scene';
import { beforeEach, describe, expect, it } from 'vitest';
import { dropTargetAt, layerRows } from './layer-rows.js';

let scene: SceneGraph;
let ids: Record<'page' | 'back' | 'frame' | 'child' | 'front', string>;

beforeEach(() => {
  const store = new DocumentStore();
  const page = store.createNode('PAGE');
  const back = store.createNode('RECTANGLE', page);
  const frame = store.createNode('FRAME', page);
  const child = store.createNode('RECTANGLE', frame);
  const front = store.createNode('RECTANGLE', page);
  scene = new SceneGraph(store);
  scene.setPage(page);
  scene.rebuild();
  ids = { page, back, frame, child, front };
});

const row = (id: string, isExpanded = false) => ({ id, depth: 0, hasChildren: isExpanded, isExpanded });

describe('layerRows', () => {
  it('lists the frontmost layer first and children only below open layers', () => {
    expect(layerRows(scene, new Set()).map(({ id }) => id)).toEqual([ids.front, ids.frame, ids.back]);
    expect(layerRows(scene, new Set([ids.frame]))).toEqual([
      { id: ids.front, depth: 0, hasChildren: false, isExpanded: false },
      { id: ids.frame, depth: 0, hasChildren: true, isExpanded: true },
      { id: ids.child, depth: 1, hasChildren: false, isExpanded: false },
      { id: ids.back, depth: 0, hasChildren: false, isExpanded: false },
    ]);
  });
});

describe('dropTargetAt', () => {
  it('places layers in front of the upper half and behind the lower half of a row', () => {
    expect(dropTargetAt(scene, row(ids.front), 0.2, [ids.back])).toMatchObject({
      parentId: ids.page,
      index: 2,
      place: 'before',
    });
    expect(dropTargetAt(scene, row(ids.front), 0.8, [ids.back])).toMatchObject({
      parentId: ids.page,
      index: 1,
      place: 'after',
    });
  });

  it('puts layers into the middle of a container, in front of its children', () => {
    expect(dropTargetAt(scene, row(ids.frame), 0.5, [ids.front])).toMatchObject({
      parentId: ids.frame,
      index: 1,
      place: 'inside',
    });
    expect(dropTargetAt(scene, row(ids.back), 0.4, [ids.front])?.place).toBe('before');
  });

  it('treats the space below an open container as its first child', () => {
    expect(dropTargetAt(scene, row(ids.frame, true), 0.9, [ids.front])?.parentId).toBe(ids.frame);
    expect(dropTargetAt(scene, row(ids.frame), 0.9, [ids.front])?.parentId).toBe(ids.page);
  });

  it('never moves a layer into itself or its own children', () => {
    expect(dropTargetAt(scene, row(ids.frame), 0.5, [ids.frame])).toBeUndefined();
    expect(dropTargetAt(scene, row(ids.child), 0.2, [ids.frame])).toBeUndefined();
  });
});
