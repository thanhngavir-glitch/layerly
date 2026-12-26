import { beforeEach, describe, expect, it } from 'vitest';
import { DocumentStore } from '@design-studio/document';
import type { NodeProperties, NodeType } from '@design-studio/document';
import { expandNode, type RenderNode } from '@design-studio/renderer-api';
import { SceneGraph } from './index.js';

type Input = Partial<Record<keyof NodeProperties, unknown>>;
const solid = (r = 0, g = 0, b = 0) => [
  { type: 'SOLID', color: { r, g, b, a: 1 }, opacity: 1, visible: true, blendMode: 'NORMAL' },
];
const RED = solid(1);
const BLUE = solid(0, 0, 1);
const box = (x: number, y: number, width: number, height: number) => ({ x, y, width, height });

let store: DocumentStore;
let scene: SceneGraph;
let page: string;
let library: string;

const change = (run: (store: DocumentStore) => void, target = store) => target.transact('test', run);
function add(type: NodeType, parent: string, props: Input = {}, target = store): string {
  let id = '';
  change((current) => {
    id = current.createNode(type, parent, { fills: solid(), ...props } as never);
  }, target);
  return id;
}
const set = (id: string, key: keyof NodeProperties, value: unknown, target = store) =>
  change((current) => current.setProperty(id, key, value), target);
const override = (id: string, key: string, value: unknown, target = store) =>
  change((current) => current.setEntry(id, 'overrides', key, value), target);
const instanceOf = (component: string, parent = page, props: Input = {}) =>
  add('INSTANCE', parent, { componentRef: component, bounds: box(100, 50, 200, 60), ...props });

/** What is painted, in world coordinates. */
function painted(of = scene) {
  of.rebuild();
  return of
    .getRenderTree()
    .flatMap((node) => expandNode(node))
    .map((node: RenderNode) => {
      return {
        id: node.id,
        name: of.getNode(node.id)!.name,
        color: node.fills?.[0]?.color.slice(0, 3),
        text: node.text?.text,
        at: [node.bounds.x, node.bounds.y, node.bounds.width, node.bounds.height],
        opacity: node.scopes.filter((scope) => scope.kind === 'opacity').length,
      };
    });
}
const paintedAs = (name: string) => painted().filter((node) => node.name === name);
const sceneOf = (from: DocumentStore, on = page) => {
  const result = new SceneGraph(from);
  result.setPage(on);
  return result;
};
/** Everything that can be seen of the page, so that two copies can be compared. */
const pictureOf = (from: DocumentStore, on = page) =>
  JSON.stringify(sceneOf(from, on).rebuild().upsert);

beforeEach(() => {
  store = new DocumentStore();
  change((current) => {
    page = current.createNode('PAGE', undefined, { name: 'Page' });
    library = current.createNode('PAGE', undefined, { name: 'Library' });
  });
  scene = sceneOf(store);
});

/** A button on the second page, so nothing of it is on the page that is shown. */
function button(parent = library) {
  const root = add('COMPONENT', parent, { name: 'Button', bounds: box(10, 20, 200, 60), fills: RED });
  const plate = add('RECTANGLE', root, { name: 'Plate', bounds: box(4, 4, 192, 52) });
  const label = add('TEXT', root, { name: 'Label', bounds: box(20, 20, 100, 20), characters: 'Play' });
  return { root, plate, label };
}

describe('an instance', () => {
  it('shows its component where it stands', () => {
    const { root, plate, label } = button();
    const id = instanceOf(root);
    expect(painted()).toEqual([
      { id, name: 'Button', color: [1, 0, 0], text: undefined, at: [100, 50, 200, 60], opacity: 0 },
      expect.objectContaining({ id: `${id}/${plate}`, name: 'Plate', at: [104, 54, 192, 52] }),
      expect.objectContaining({ id: `${id}/${label}`, name: 'Label', text: 'Play', at: [120, 70, 100, 20] }),
    ]);
    expect(scene.getNode(id)).toMatchObject({ name: 'Button', type: 'INSTANCE', component: root });
    expect(scene.childrenOf(id)).toEqual([`${id}/${plate}`, `${id}/${label}`]);
  });

  it('follows a change that someone else makes to the component on another page', () => {
    const { root, plate } = button();
    const id = instanceOf(root);
    painted();
    const other = DocumentStore.fromSnapshot(store.snapshot());
    set(plate, 'fills', BLUE, other);
    add('ELLIPSE', root, { name: 'Shine' }, other);
    const before = JSON.stringify(store.getNode(id));
    const written = store.localOperationCount();
    store.importRemote(other.exportUpdates(store.version()));
    expect(paintedAs('Plate')).toEqual([expect.objectContaining({ color: [0, 0, 1] })]);
    expect(paintedAs('Shine')).toHaveLength(1);
    expect(JSON.stringify(store.getNode(id))).toBe(before);
    expect(store.localOperationCount()).toBe(written);
  });

  it('grows with its component until it gets a size of its own', () => {
    const { root } = button();
    const [follows, own] = [instanceOf(root), instanceOf(root)];
    override(own, ':size', { width: 300, height: 100 });
    set(root, 'bounds', box(10, 20, 240, 80));
    painted();
    expect(scene.getNode(follows)!.box).toEqual(box(0, 0, 240, 80));
    expect(scene.getNode(own)!.box).toEqual(box(0, 0, 300, 100));
  });

  it('stays in its place when its component gets another size and moves then', () => {
    const { root } = button();
    const straight = instanceOf(root);
    const mirrored = { matrix: [-1, 0, 0, 1, 0, 0], rotation: 90, x: 0, y: 0 };
    const turned = instanceOf(root, page, { bounds: box(400, 50, 200, 60), transform: mirrored });
    const corners = () =>
      [straight, turned].map((id) => {
        const { transform } = scene.getNode(id)!;
        return [transform[4], transform[5]].map(Math.round);
      });
    painted();
    const before = corners();
    expect(before[0]).toEqual([100, 50]);
    set(root, 'bounds', box(10, 20, 240, 80));
    painted();
    expect(corners()).toEqual(before);
    set(root, 'bounds', box(500, 700, 240, 80));
    painted();
    expect(corners()).toEqual(before);
    expect(JSON.stringify(scene.getRenderTree())).toBe(pictureOf(store));
  });

  it('stays as it is when only the component itself moves or hides', () => {
    const { root } = button();
    const id = instanceOf(root);
    painted();
    set(root, 'bounds', box(500, 500, 200, 60));
    set(root, 'visible', false);
    expect(scene.rebuild().upsert).toEqual([]);
    expect(scene.getNode(id)!.visible).toBe(true);
  });

  it('is left alone when it never had a component', () => {
    const id = add('INSTANCE', page, { bounds: box(0, 0, 50, 50) });
    const child = add('RECTANGLE', id, {});
    expect(painted().map((node) => node.id)).toEqual([id, child]);
    expect(scene.getNode(id)!.problem).toBeUndefined();
  });

  // Two people detach an instance and one of them takes it back, which leaves the other's layers.
  it('passes on what it gets from its component to layers of its own', () => {
    const { root } = button();
    set(root, 'clipContent', true);
    const id = instanceOf(root);
    const own = add('RECTANGLE', id, { name: 'Own', bounds: box(150, 0, 100, 60) });
    /** How wide the part of it is that can be seen. */
    const clipOf = () => {
      painted();
      const { scopes } = scene.getRenderTree().find((node) => node.id === own)!;
      return scopes.map((scope) => scope.kind === 'clip' && scope.path.commands[1]!.values[0]);
    };
    expect(clipOf()).toEqual([200]);
    set(root, 'bounds', box(10, 20, 240, 60));
    expect(clipOf()).toEqual([240]);
    override(id, ':size', { width: 300, height: 60 });
    expect(clipOf()).toEqual([300]);
    change((current) => {
      current.clearProperty(id, 'componentRef');
      current.setType(id, 'FRAME');
    });
    expect(clipOf()).toEqual([]);
    change((current) => {
      current.setProperty(id, 'componentRef', root);
      current.setType(id, 'INSTANCE');
    });
    expect(clipOf()).toEqual([300]);
  });

  it('is looked through where its pictures are transparent', () => {
    const below = add('RECTANGLE', page, { bounds: box(0, 0, 1000, 1000) });
    const { root, plate } = button();
    set(root, 'fills', []);
    set(plate, 'fills', [{ type: 'IMAGE', imageHash: 'glow', scaleMode: 'FILL' }]);
    const id = instanceOf(root);
    painted();
    const at = { x: 110, y: 100 };
    expect(scene.hitTest(at)).toBe(`${id}/${plate}`);
    scene.alphaOf = () => ({ width: 10, height: 10, at: () => 0 });
    expect(scene.hitTest(at)).toBe(below);
    expect(scene.hitTest(at, { solid: new Set([id]) })).toBe(`${id}/${plate}`);
  });

  it('is found by its inner layers and can be hidden, faded and locked as a whole', () => {
    const { root, plate } = button();
    const frame = add('FRAME', page, { bounds: box(0, 0, 1000, 1000), opacity: 0.5, clipContent: true });
    const id = instanceOf(root, frame, { opacity: 0.5 });
    override(id, ':opacity', 0.5);
    painted();
    expect(scene.hitTest({ x: 110, y: 100 })).toBe(`${id}/${plate}`);
    expect(scene.pathTo(`${id}/${plate}`)).toEqual([frame, id, `${id}/${plate}`]);
    expect(paintedAs('Plate')[0]!.opacity).toBe(2);
    set(id, 'locked', true);
    painted();
    expect(scene.hitTest({ x: 110, y: 100 })).toBe(frame);
    set(id, 'visible', false);
    expect(paintedAs('Plate')).toEqual([]);
  });

  it('gives its layers to an export one by one', () => {
    const { root, plate } = button();
    const id = instanceOf(root);
    override(id, ':opacity', 0.5);
    painted();
    const whole = scene.cutOut([id])!;
    expect(whole.nodes.map((node) => node.id)).toHaveLength(3);
    expect(whole.nodes[0]!.scopes).toHaveLength(1);
    const part = scene.cutOut([`${id}/${plate}`])!;
    expect(part.nodes.map((node) => node.id)).toEqual([`${id}/${plate}`]);
    expect(part.nodes[0]!.scopes).toHaveLength(0);
    expect(part.area).toEqual(box(104, 54, 192, 52));
  });
});

describe('changes of an instance', () => {
  it('touch only that instance and win over the component', () => {
    const { root, plate, label } = button();
    const [first, second] = [instanceOf(root), instanceOf(root)];
    override(first, `${label}:characters`, 'Quit');
    override(first, `${plate}:fills`, BLUE);
    override(first, `${label}:textStyle.fontSize`, 30);
    set(label, 'characters', 'Start');
    const texts = Object.fromEntries(painted().map((node) => [node.id, node.text ?? node.color]));
    expect(texts[`${first}/${label}`]).toBe('Quit');
    expect(texts[`${second}/${label}`]).toBe('Start');
    expect(texts[`${first}/${plate}`]).toEqual([0, 0, 1]);
    expect(texts[`${second}/${plate}`]).toEqual([0, 0, 0]);
    expect(scene.getNode(`${first}/${label}`)!.properties.textStyle).toMatchObject({
      fontSize: 30,
      fontFamily: 'Inter',
    });
    override(first, `${label}:characters`, undefined);
    painted();
    expect(scene.getNode(`${first}/${label}`)!.properties.characters).toBe('Start');
  });

  it('survive renaming, reordering, moving and regrouping in the component', () => {
    const { root, plate, label } = button();
    const id = instanceOf(root);
    override(id, `${label}:characters`, 'Quit');
    set(label, 'name', 'Title');
    change((current) => current.moveNode(label, root, 0));
    expect(painted().map((node) => node.text)).toEqual([undefined, 'Quit', undefined]);
    const group = add('GROUP', root, { name: 'Group' });
    change((current) => {
      current.moveNode(label, group);
      current.moveNode(plate, group);
    });
    expect(paintedAs('Title')).toEqual([expect.objectContaining({ text: 'Quit' })]);
  });

  it('wait while their layer is gone and come back with it', () => {
    const { root, label } = button();
    const id = instanceOf(root);
    override(id, `${label}:characters`, 'Quit');
    painted();
    change((current) => current.deleteNode(label));
    expect(painted().map((node) => node.name)).toEqual(['Button', 'Plate']);
    expect(store.undoLocal()).toBe(true);
    expect(paintedAs('Label')).toEqual([expect.objectContaining({ text: 'Quit' })]);
  });

  it('move on to another component by the names of the layers', () => {
    const { root, label } = button();
    const other = button();
    change((current) => {
      current.setProperty(other.root, 'name', 'Pressed');
      current.setProperty(other.label, 'characters', 'Pressed');
    });
    const id = instanceOf(root);
    override(id, `${label}:characters`, 'Quit');
    set(id, 'componentRef', other.root);
    painted();
    expect(scene.getNode(`${id}/${other.label}`)!.properties.characters).toBe('Quit');
    override(id, `${other.label}:characters`, 'Stop');
    painted();
    expect(scene.getNode(`${id}/${other.label}`)!.properties.characters).toBe('Stop');
    set(id, 'componentRef', root);
    painted();
    expect(scene.getNode(`${id}/${label}`)!.properties.characters).toBe('Quit');
  });

  it('look the same whether the page was open all along or is opened now', () => {
    const { root, plate, label } = button();
    const id = instanceOf(root, page, { transform: { matrix: [-1, 0, 0, 1, 0, 0], rotation: 30, x: 0, y: 0 } });
    painted();
    override(id, `${label}:characters`, 'Quit');
    override(id, `${plate}:visible`, false);
    override(id, ':size', { width: 260, height: 90 });
    painted();
    set(plate, 'constraints', { horizontal: 'STRETCH', vertical: 'SCALE' });
    set(root, 'clipContent', true);
    set(root, 'cornerRadius', 8);
    scene.rebuild();
    expect(JSON.stringify(scene.getRenderTree())).toBe(pictureOf(store));
  });
});

describe('an instance inside of a component', () => {
  function popup() {
    const inner = button();
    const root = add('COMPONENT', library, { name: 'Popup', bounds: box(0, 0, 400, 300) });
    const ok = add('INSTANCE', root, { name: 'Ok', componentRef: inner.root, bounds: box(10, 200, 200, 60) });
    const cancel = add('INSTANCE', root, { name: 'Cancel', componentRef: inner.root, bounds: box(210, 200, 200, 60) });
    return { root, ok, cancel, inner };
  }

  it('follows the innermost component and takes changes from every level', () => {
    const { root, ok, cancel, inner } = popup();
    const id = instanceOf(root, page, { bounds: box(0, 0, 400, 300) });
    override(ok, `${inner.label}:characters`, 'Okay');
    override(cancel, `${inner.label}:characters`, 'Cancel');
    override(id, `${cancel}/${inner.label}:characters`, 'No');
    override(id, `${ok}/${inner.plate}:fills`, BLUE);
    const texts = () => paintedAs('Label').map((node) => node.text);
    expect(texts()).toEqual(['Okay', 'No']);
    set(inner.plate, 'fills', RED);
    expect(paintedAs('Plate').map((node) => node.color)).toEqual([
      [0, 0, 1],
      [1, 0, 0],
    ]);
    expect(scene.pathTo(`${id}/${ok}/${inner.label}`)).toEqual([id, `${id}/${ok}`, `${id}/${ok}/${inner.label}`]);
    override(id, `${ok}:visible`, false);
    expect(texts()).toEqual(['No']);
  });

  it('can show another component', () => {
    const { root, ok, inner } = popup();
    const icon = add('COMPONENT', library, { name: 'Icon', bounds: box(0, 0, 20, 20) });
    const id = instanceOf(root);
    override(id, `${ok}:componentRef`, icon);
    expect(paintedAs('Icon')).toHaveLength(1);
    expect(paintedAs('Label')).toHaveLength(1);
    set(icon, 'fills', BLUE);
    expect(paintedAs('Icon')[0]!.color).toEqual([0, 0, 1]);
    expect(scene.getNode(`${id}/${ok}`)).toMatchObject({ component: icon });
    expect(inner.root).not.toBe(icon);
  });

  it('never goes round in circles, and everyone sees the same', () => {
    const [a, b] = [button(), button()];
    set(a.root, 'name', 'A');
    set(b.root, 'name', 'B');
    const [showsA, showsB] = [instanceOf(a.root), instanceOf(b.root)];
    painted();
    const other = DocumentStore.fromSnapshot(store.snapshot());
    // Each of them is fine on its own.
    const inA = add('INSTANCE', a.root, { componentRef: b.root });
    const inB = add('INSTANCE', b.root, { componentRef: a.root }, other);
    const mine = store.exportUpdates();
    store.importRemote(other.exportUpdates());
    other.importRemote(mine);
    painted();
    expect(scene.getNode(`${showsA}/${inA}`)!.problem).toBe('cycle');
    expect(scene.getNode(`${showsB}/${inB}`)!.problem).toBe('cycle');
    expect(scene.getNode(`${showsA}/${inA}`)!.visible).toBe(true);
    scene.rebuild();
    const shown = JSON.stringify(scene.getRenderTree());
    expect(pictureOf(other)).toBe(shown);
    const reversed = sceneOf(other, library);
    reversed.rebuild();
    reversed.setPage(page);
    reversed.rebuild();
    expect(JSON.stringify(reversed.getRenderTree())).toBe(shown);
    change((current) => current.deleteNode(inB));
    painted();
    expect(scene.getNode(`${showsA}/${inA}`)!.problem).toBeUndefined();
  });

  it('stops when components multiply without end', () => {
    let inner = button().root;
    for (let depth = 0; depth < 20; depth += 1) {
      const root = add('COMPONENT', library, { name: `Level ${depth}` });
      add('INSTANCE', root, { componentRef: inner });
      add('INSTANCE', root, { componentRef: inner });
      inner = root;
    }
    instanceOf(inner);
    const nodes = painted();
    expect(nodes.length).toBeGreaterThan(1000);
    expect(nodes.length).toBeLessThan(50_000);
  });
});

describe('a component that is gone', () => {
  it('goes on being shown, also after the file was opened again', () => {
    const { root } = button();
    const id = instanceOf(root);
    const before = painted();
    change((current) => current.deleteNode(library));
    expect(painted()).toEqual(before);
    const copy = DocumentStore.fromSnapshot(store.snapshot());
    expect(painted(sceneOf(copy))).toEqual(before);
    expect(scene.components.isRemoved(root)).toBe(true);
    expect(scene.getNode(id)!.problem).toBeUndefined();
  });
  it('leaves a mark when nothing is known about it', () => {
    const id = instanceOf('5@5');
    expect(painted()).toHaveLength(1);
    expect(scene.getNode(id)!.problem).toBe('missing');
  });
});

describe('a component property', () => {
  it('decides about the layers that refer to it', () => {
    const { root, plate, label } = button();
    set(label, 'propertyReferences', { characters: 'p1' });
    set(plate, 'propertyReferences', { visible: 'p2' });
    const id = instanceOf(root);
    expect(paintedAs('Label')[0]!.text).toBe('Play');
    override(id, '#p1', 'Quit');
    override(id, '#p2', false);
    expect(painted().map((node) => node.text)).toEqual([undefined, 'Quit']);
    set(label, 'characters', 'Start');
    override(id, '#p1', undefined);
    expect(paintedAs('Label')[0]!.text).toBe('Start');
  });
});

describe('a new size', () => {
  it('moves the layers by their constraints', () => {
    const { root, plate, label } = button();
    set(plate, 'constraints', { horizontal: 'STRETCH', vertical: 'STRETCH' });
    set(label, 'constraints', { horizontal: 'CENTER', vertical: 'MAX' });
    const id = instanceOf(root);
    override(id, ':size', { width: 300, height: 100 });
    const at = Object.fromEntries(painted().map((node) => [node.name, node.at]));
    expect(at.Plate).toEqual([104, 54, 292, 92]);
    expect(at.Label).toEqual([170, 110, 100, 20]);
  });
  it('goes on into frames, groups and instances', () => {
    const inner = button();
    set(inner.plate, 'constraints', { horizontal: 'STRETCH', vertical: 'MIN' });
    const root = add('COMPONENT', library, { name: 'Card', bounds: box(0, 0, 400, 100) });
    const stretch = { horizontal: 'STRETCH', vertical: 'MIN' };
    const frame = add('FRAME', root, { bounds: box(0, 0, 400, 100), constraints: stretch });
    add('INSTANCE', frame, { componentRef: inner.root, bounds: box(100, 0, 200, 60), constraints: stretch });
    const group = add('GROUP', root, { constraints: { horizontal: 'SCALE', vertical: 'MIN' } });
    add('RECTANGLE', group, { name: 'Part', bounds: box(200, 0, 100, 10) });
    const id = instanceOf(root, page, { bounds: box(0, 0, 400, 100) });
    override(id, ':size', { width: 800, height: 100 });
    const at = Object.fromEntries(painted().map((node) => [node.name, node.at]));
    expect(at.Button).toEqual([100, 0, 600, 60]);
    expect(at.Plate).toEqual([104, 4, 592, 52]);
    expect(at.Part).toEqual([400, 0, 200, 10]);
  });
});
