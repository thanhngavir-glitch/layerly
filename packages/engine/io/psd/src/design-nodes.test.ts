import { describe, expect, it } from 'vitest';
import { moveNodes } from './arrange.js';
import { toDesignNodes, type DesignNode, type DesignTarget } from './design-nodes.js';
import { walkNodes, type PsdNode, type Rect } from './manifest.js';
import { group, layer } from './test-nodes.js';

const at = (x: number, y = 0, width = 10, height = 10): Rect => ({ x, y, width, height });
const everything: DesignTarget = { blends: new Set(['multiply']), masks: true, clipping: true };

/** Names from back to front. A merged picture lists what is in it. */
const outline = (nodes: readonly DesignNode[]): unknown[] =>
  nodes.map(({ name, children, picture }) => {
    if (children) return { [name]: outline(children) };
    if (picture?.kind !== 'merged') return name;
    return [...walkNodes(picture.nodes)]
      .filter(({ node }) => !node.children)
      .map(({ node }) => node.name)
      .join('+');
  });

describe('nodes for a design file', () => {
  it('keeps the tree, the places and the pictures', () => {
    const photo = layer('photo', { frame: at(5, 6, 20, 30), opacity: 0.5, locked: true });
    const off = layer('off', { visible: false, frame: at(100) });
    const tree = [photo, group('g', [layer('a', { frame: at(40) }), off], { opacity: 0.4 })];
    const { nodes, bounds, notes } = toDesignNodes(tree);
    expect(outline(nodes)).toEqual(['photo', { g: ['a', 'off'] }]);
    expect(nodes[0]).toMatchObject({
      ...at(5, 6, 20, 30),
      id: photo.id,
      kind: 'picture',
      visible: true,
      locked: true,
      opacity: 1,
      picture: { kind: 'stored', hash: 'photo', bytes: 100 },
    });
    expect(nodes[1]).toMatchObject({ ...at(40, 0, 70, 10), kind: 'group', opacity: 0.4 });
    expect(nodes[1]!.children![1]!.visible).toBe(false);
    expect(bounds).toEqual(at(5, 0, 105, 36));
    expect(notes).toEqual([]);
  });

  it('follows what was moved and what was switched off', () => {
    const a = layer('a');
    const b = layer('b');
    const moved = moveNodes([a, b], new Set([b.id]), { x: 7, y: -3 });
    const { nodes } = toDesignNodes(moved, { isVisible: ({ id }) => id !== a.id });
    expect(nodes.map(({ x, y, visible }) => [x, y, visible])).toEqual([
      [0, 0, false],
      [7, -3, true],
    ]);
  });

  it('leaves out what has no picture and says so', () => {
    const levels = layer('levels', { kind: 'adjustment', picture: undefined });
    const empty = layer('empty', { picture: undefined, frame: at(0, 0, 0, 0) });
    const { nodes, notes, bounds } = toDesignNodes([levels, group('g', [empty])]);
    expect(nodes).toEqual([]);
    expect(bounds).toEqual(at(0, 0, 0, 0));
    expect(notes.map(({ reason, name }) => [reason, name])).toEqual([
      ['adjustment', 'levels'],
      ['empty', 'empty'],
      ['empty', 'g'],
    ]);
  });

  it('mentions letters whose edges are mixed differently, and passes on other warnings', () => {
    const text = layer('text', { blendsAsText: true, warnings: ['bevel'] });
    const { nodes, notes } = toDesignNodes([text]);
    expect(nodes[0]!.warnings).toEqual(['bevel']);
    expect(notes).toEqual([
      { reason: 'text-edges', id: text.id, name: 'text', layers: 1, hidden: 0 },
    ]);
  });
});

describe('clipping and masks', () => {
  const clippedTree = () => [
    layer('base', { shape: { ...at(0), hash: 'outline', bytes: 1 } }),
    layer('cut', { clipped: true, frame: at(5) }),
    layer('hidden', { clipped: true, visible: false }),
    layer('next'),
  ];
  const mask = { outside: 0, picture: { ...at(0, 0, 5, 5), hash: 'mask', bytes: 1 } };

  it('puts a layer and those clipped to it into one picture', () => {
    const { nodes, notes } = toDesignNodes(clippedTree());
    expect(outline(nodes)).toEqual(['base+cut', 'next']);
    // Nothing is seen outside of what the others are clipped to.
    expect(nodes[0]).toMatchObject(at(0));
    expect(notes).toMatchObject([{ reason: 'clipping', name: 'base', layers: 3, hidden: 1 }]);
  });

  it('keeps them apart when the target can clip', () => {
    const { nodes, notes } = toDesignNodes(clippedTree(), { target: everything });
    expect(outline(nodes)).toEqual(['base', 'cut', 'hidden', 'next']);
    expect(nodes.map(({ clipped }) => clipped)).toEqual([false, true, true, false]);
    expect(nodes[0]!.shape?.hash).toBe('outline');
    expect(notes).toEqual([]);
  });

  it('says that a hidden layer is not clipped any more', () => {
    const tree = [layer('base'), layer('cut', { clipped: true, visible: false })];
    const { nodes, notes } = toDesignNodes(tree);
    expect(nodes.map(({ name, clipped }) => [name, clipped])).toEqual([
      ['base', false],
      ['cut', false],
    ]);
    expect(notes).toMatchObject([{ reason: 'unclipped', name: 'cut', hidden: 1 }]);
    expect(toDesignNodes(tree, { target: everything }).notes).toEqual([]);
  });

  it('puts a group with a mask into one picture, and only that group', () => {
    const tree = [group('g', [layer('a'), layer('b')], { mask, opacity: 0.5 }), layer('c')];
    const merged = toDesignNodes(tree);
    expect(outline(merged.nodes)).toEqual(['a+b', 'c']);
    // The opacity is drawn into the picture.
    expect(merged.nodes[0]).toMatchObject({ name: 'g', opacity: 1 });
    expect(merged.notes).toMatchObject([{ reason: 'mask', name: 'g', layers: 2 }]);
    const kept = toDesignNodes(tree, { target: everything });
    expect(outline(kept.nodes)).toEqual([{ g: ['a', 'b'] }, 'c']);
    expect(kept.nodes[0]!.mask).toEqual(mask);
  });

  it('keeps a merged picture hidden when its layer is, but draws it', () => {
    const tree = [group('g', [layer('a')], { mask, visible: false })];
    const [node] = toDesignNodes(tree).nodes;
    expect(node!.visible).toBe(false);
    expect(node!.picture).toMatchObject({ kind: 'merged', nodes: [{ visible: true }] });
  });
});

describe('blend modes', () => {
  const multiply = (name: string, frame = at(0)) => layer(name, { blend: 'multiply', frame });

  it('merges only what the layer blends with', () => {
    const tree = [layer('left'), layer('right', { frame: at(50) }), multiply('shade', at(5))];
    const { nodes, notes } = toDesignNodes(tree);
    expect(outline(nodes)).toEqual(['right', 'left+shade']);
    expect(nodes[1]).toMatchObject({ ...at(0, 0, 15, 10), name: 'shade', blend: 'normal' });
    expect(notes).toMatchObject([{ reason: 'blend', name: 'shade', layers: 2 }]);
  });

  it('keeps layers on the backdrop in front of the picture', () => {
    const tree = [
      layer('paper', { frame: at(0, 0, 100, 10) }),
      layer('title', { frame: at(50) }),
      layer('dot', { frame: at(55) }),
      multiply('shade'),
      layer('top', { frame: at(0) }),
    ];
    expect(outline(toDesignNodes(tree).nodes)).toEqual(['paper+shade', 'title', 'dot', 'top']);
  });

  it('keeps a layer in front that lies only on another one in front', () => {
    const tree = [
      layer('paper'),
      layer('mid', { frame: at(8, 0, 20) }),
      layer('top', { frame: at(25, 0, 15) }),
      multiply('shade', at(0, 0, 5)),
    ];
    expect(outline(toDesignNodes(tree).nodes)).toEqual(['paper+shade', 'mid', 'top']);
  });

  it('merges everything between two layers of the picture', () => {
    const tree = [
      layer('paper', { frame: at(0, 0, 10, 10) }),
      layer('lower', { frame: at(5, 0, 20, 10) }),
      layer('upper', { frame: at(20, 0, 20, 10) }),
      layer('end', { frame: at(35, 0, 20, 10) }),
      layer('shadow', { frame: at(0, 0, 2, 10) }),
      // Lies on the paper and on the end, which are connected by those between.
      layer('far', { frame: at(200) }),
      group('split', [multiply('one', at(0, 0, 3, 10)), multiply('two', at(45))]),
    ];
    expect(outline(toDesignNodes(tree).nodes)).toEqual([
      'far',
      'paper+lower+upper+end+shadow+one+two',
    ]);
  });

  it('draws it as Normal when nothing is below, and keeps what the target can do', () => {
    const alone = toDesignNodes([layer('far', { frame: at(50) }), multiply('shade')]);
    expect(outline(alone.nodes)).toEqual(['far', 'shade']);
    expect(alone.nodes[1]!.blend).toBe('normal');
    expect(alone.notes).toMatchObject([{ reason: 'as-normal', name: 'shade', layers: 1 }]);
    const kept = toDesignNodes([layer('a'), multiply('shade')], { target: everything });
    expect(kept.nodes[1]).toMatchObject({ blend: 'multiply', picture: { kind: 'stored' } });
  });

  it('takes along the backdrop of a mode that the target knows', () => {
    const tree = [layer('paper'), multiply('shade', at(8)), layer('light', { frame: at(15) })];
    tree.push(layer('glow', { blend: 'screen', frame: at(17) }));
    const { nodes } = toDesignNodes(tree, { target: everything });
    expect(outline(nodes)).toEqual(['paper+shade+light+glow']);
  });

  it('merges a group whose layers blend with what is below it', () => {
    const inside = () => group('g', [layer('a', { frame: at(50) }), multiply('shade')]);
    expect(outline(toDesignNodes([layer('paper'), inside()]).nodes)).toEqual(['paper+a+shade']);
    // With nothing below the group, only what is in it counts.
    expect(outline(toDesignNodes([inside()]).nodes)).toEqual([{ g: ['a', 'shade'] }]);
    // A group with an opacity of its own does not let it through.
    const closed = { ...inside(), opacity: 0.5 };
    expect(outline(toDesignNodes([layer('paper'), closed]).nodes)).toEqual([
      'paper',
      { g: ['a', 'shade'] },
    ]);
  });

  it('merges a clipped layer with a mode that the target lacks', () => {
    const cut = layer('cut', { clipped: true, blend: 'screen' });
    const { nodes, notes } = toDesignNodes([layer('base'), cut], { target: everything });
    expect(outline(nodes)).toEqual(['base+cut']);
    expect(notes).toMatchObject([{ reason: 'blend', name: 'base' }]);
  });

  it('ignores hidden layers', () => {
    const off = { ...multiply('off'), visible: false };
    const under = layer('under', { visible: false });
    const { nodes, notes } = toDesignNodes([layer('a'), off]);
    expect(outline(nodes)).toEqual(['a', 'off']);
    // It would look different once it is switched on.
    expect(notes).toMatchObject([{ reason: 'as-normal', name: 'off', hidden: 1 }]);
    expect(outline(toDesignNodes([layer('a'), under, multiply('shade')]).nodes)).toEqual([
      'a+shade',
      'under',
    ]);
  });
});

describe('a part of the document', () => {
  it('gives only the picked layers, in their order', () => {
    const [a, b, c] = [layer('a'), layer('b', { frame: at(30) }), layer('c')];
    const tree = [a, group('g', [b, c])];
    const { nodes, bounds } = toDesignNodes(tree, { ids: new Set([c.id, a.id]) });
    expect(outline(nodes)).toEqual(['a', 'c']);
    expect(bounds).toEqual(at(0));
  });

  it('gives a clipped layer whole when what it was clipped to is not picked', () => {
    const [base, cut, other] = [layer('base'), layer('cut', { clipped: true }), layer('other')];
    const tree = [other, base, cut];
    const take = (...nodes: PsdNode[]) =>
      toDesignNodes(tree, { ids: new Set(nodes.map(({ id }) => id)) });
    const pick = (...nodes: PsdNode[]) => outline(take(...nodes).nodes);
    expect(take(cut).notes).toMatchObject([{ reason: 'unclipped', name: 'cut', hidden: 0 }]);
    expect(pick(cut)).toEqual(['cut']);
    expect(pick(other, cut)).toEqual(['other', 'cut']);
    expect(pick(base, cut)).toEqual(['base+cut']);
  });
});
