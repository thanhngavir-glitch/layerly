import { DocumentStore, type NodeType } from '@design-studio/document';
import { EditorController } from '@design-studio/editor-engine';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { isScene } from './scenes.js';

let store: DocumentStore;
let controller: EditorController;
let page = '';

const add = (type: NodeType, parent = page) =>
  store.createNode(type, parent, { bounds: { width: 10, height: 10 } });
const settle = () => {
  store.doc.commit();
  controller.refresh();
};

beforeEach(() => {
  store = new DocumentStore();
  page = store.createNode('PAGE');
  store.doc.commit();
  controller = new EditorController(store);
});
afterEach(() => controller.dispose());

describe('what a task can be linked to', () => {
  it('is a frame on the page or in a section, however deep the sections go', () => {
    const onPage = add('FRAME');
    const section = add('SECTION');
    const inSection = add('FRAME', section);
    const deep = add('FRAME', add('SECTION', section));
    settle();
    for (const id of [onPage, inSection, deep]) expect(isScene(store, id), id).toBe(true);
  });

  it('is not a section, a group, or a frame inside a frame or a group', () => {
    const section = add('SECTION');
    const group = add('GROUP');
    const frame = add('FRAME');
    const others = [section, group, add('RECTANGLE'), add('FRAME', frame), add('FRAME', group)];
    others.push(add('FRAME', add('SECTION', frame)));
    settle();
    for (const id of others) expect(isScene(store, id), id).toBe(false);
  });

  it('is not a layer inside an instance', () => {
    const component = add('FRAME');
    add('FRAME', component);
    settle();
    controller.commands.components.create([component]);
    const instance = controller.commands.components.placeAt(component, { x: 500, y: 500 })!;
    controller.refresh();
    const [inner] = controller.scene.getNode(instance)!.children;
    expect(inner).toBeDefined();
    expect(isScene(store, inner!)).toBe(false);
    expect(isScene(store, instance)).toBe(false);
  });

  it('is not a layer that is not there', () => {
    for (const id of ['99@99', 'junk', '']) expect(isScene(store, id), id).toBe(false);
    for (const id of ['99@99', 'junk', '']) expect(controller.pageOf(id), id).toBeUndefined();
  });
});
