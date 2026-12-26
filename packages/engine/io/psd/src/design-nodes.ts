import { topmost } from './arrange.js';
import {
  walkNodes,
  warningsWithin,
  type PsdMask,
  type PsdNode,
  type PsdWarning,
  type Rect,
} from './manifest.js';
import { intersectRect, unionRect } from './pixels.js';

/** What the design file these nodes are for can draw. The rest is put into pictures. */
export type DesignTarget = {
  /** Blend modes besides Normal, by their Photoshop names, such as `multiply`. */
  blends: ReadonlySet<string>;
  /** Whether a group can have a picture as its mask. */
  masks: boolean;
  /** Whether a picture can be cut to the one below it. */
  clipping: boolean;
};

/** The state of the editor before it has effects and masks. */
export const PLAIN_TARGET: DesignTarget = { blends: new Set(), masks: false, clipping: false };

export type DesignPicture =
  /** A picture of the library that can be used as it is. */
  | { kind: 'stored'; hash: string; bytes: number }
  /** Still to be drawn, by putting these nodes together within the box of the design node. Its edges can be empty. */
  | {
      kind: 'merged';
      nodes: readonly PsdNode[];
      /** The numbers of all layers it stands for, also of those that are not drawn. */
      layers: readonly number[];
      /** The numbers of those that are switched on and off with it. */
      shown: readonly number[];
    };

export type DesignNode = Rect & {
  /** The number of the layer in the file. A merged picture has that of the layer it is named after. */
  id: number;
  kind: 'group' | 'picture';
  name: string;
  visible: boolean;
  locked: boolean;
  /** Of a group. That of a layer is in its picture already, so it is 1 there. */
  opacity: number;
  blend: string;
  /** Only when the target can do it. Without, a hidden one shows all of itself once it is on. */
  clipped: boolean;
  mask?: PsdMask;
  /**
   * What others are clipped to, when that is not the outline of the picture. Only when the target
   * can do it.
   */
  shape?: PsdNode['shape'];
  picture?: DesignPicture;
  /** What already looks different from Photoshop in the library. */
  warnings: PsdWarning[];
  /** From back to front, with places in the document and not in the group. */
  children?: DesignNode[];
};

export type DesignNote = {
  /**
   * `mask`, `clipping` and `blend`: layers became one picture, because the target cannot draw
   * this. `text-edges`: the soft edges of letters are mixed a little differently. `empty`: left
   * out, because nothing of it can be seen. `adjustment`: left out, because it is not a picture.
   * `as-normal`: has a blend mode that the target lacks and is drawn as Normal. That makes no
   * difference now, because it is hidden or has nothing below, but it may once that changes.
   * `unclipped`: shows all of itself, because it is hidden or was picked without the layer that
   * it is clipped to.
   */
  reason:
    | 'mask'
    | 'clipping'
    | 'blend'
    | 'text-edges'
    | 'empty'
    | 'adjustment'
    | 'as-normal'
    | 'unclipped';
  id: number;
  name: string;
  /** How many layers are affected. More than one means that they cannot be moved separately. */
  layers: number;
  /** How many of them are hidden and therefore missing from the picture. */
  hidden: number;
  /** The names of the layers and groups that became one picture, from front to back. */
  parts?: string[];
};

export type DesignTree = {
  /** Around everything that is visible or could be made visible. */
  bounds: Rect;
  /** From back to front. */
  nodes: DesignNode[];
  notes: DesignNote[];
};

export type DesignOptions = {
  target?: DesignTarget;
  /** What is switched on now, when that is different from the file. */
  isVisible?: (node: PsdNode) => boolean;
  /** Only these layers and groups. Everything when it is missing. */
  ids?: ReadonlySet<number>;
};

type Reason = 'mask' | 'clipping' | 'blend';

/** What has to stay together: a layer with those clipped to it, or several of these. */
type Block = {
  /** Each starts with the layer that the others are clipped to. From back to front. */
  runs: PsdNode[][];
  /** Why it has to become one picture. */
  cause?: { reason: Reason; node: PsdNode };
};

const isPlainBlend = (blend: string) => blend === 'normal' || blend === 'pass through';

/** A group whose layers see what is below the group, the way it is drawn by the library. */
const isOpenGroup = ({ children, blend, opacity, mask }: PsdNode) =>
  children !== undefined && blend === 'pass through' && opacity >= 1 && !mask;

/**
 * Describes a document, as it is arranged now, by groups and pictures that a design file can
 * have. What the target cannot draw is merged into one picture, so that the design looks the same,
 * and is listed in the notes. Nothing is drawn here.
 */
export function toDesignNodes(
  nodes: readonly PsdNode[],
  { target = PLAIN_TARGET, isVisible = ({ visible }) => visible, ids }: DesignOptions = {},
): DesignTree {
  const notes: DesignNote[] = [];
  /** About one layer that stays on its own. */
  const note = (reason: DesignNote['reason'], { id, name, visible }: PsdNode) => {
    notes.push({ reason, id, name, layers: 1, hidden: visible ? 0 : 1 });
  };
  const isKnown = (blend: string) => isPlainBlend(blend) || target.blends.has(blend);

  const settle = (node: PsdNode): PsdNode => ({
    ...node,
    visible: isVisible(node),
    ...(node.children && { children: node.children.map(settle) }),
  });
  let roots = (ids ? topmost(nodes, ids) : [...nodes]).map(settle);
  // What a layer was clipped to may not have been picked with it.
  if (ids)
    roots = roots.map((node, at) => {
      if (hasBase(nodes, roots, at)) return node;
      note('unclipped', node);
      return { ...node, clipped: false };
    });

  /** Joins blocks until every blend mode the target lacks has its backdrop in the same picture. */
  const mergeBlends = (blocks: Block[]): Block[] => {
    let all = blocks;
    for (const block of blocks) {
      const reach = reachOf(block, target.blends);
      const at = all.indexOf(block);
      const joined = new Set(all.slice(0, at).filter((other) => touches(other, reach)));
      if (joined.size === 0) continue;
      joined.add(block);
      const upToBlock = all.slice(0, at + 1);
      const inFront = gather(upToBlock, joined);
      const [node] = blendsIn(block.runs[0]![0]!, target.blends);
      const merged: Block = {
        runs: upToBlock.filter((each) => joined.has(each)).flatMap(({ runs }) => runs),
        cause: { reason: 'blend', node: node! },
      };
      const rest = upToBlock.filter((each) => !joined.has(each));
      all = [
        ...rest.filter((each) => !inFront.has(each)),
        merged,
        ...rest.filter((each) => inFront.has(each)),
        ...all.slice(at + 1),
      ];
    }
    return all;
  };

  const convertAll = (siblings: readonly PsdNode[]): DesignNode[] => {
    const blocks = runsOf(siblings).map((run): Block => {
      const [base, ...clipped] = run as [PsdNode, ...PsdNode[]];
      const shown = clipped.filter(({ visible }) => visible);
      const blended = shown.flatMap((node) => blendsIn(node, target.blends));
      let reason: Reason | undefined;
      if (shown.length > 0 && !target.clipping) reason = 'clipping';
      else if (base.mask && !target.masks) reason = 'mask';
      else if (blended.length > 0) reason = 'blend';
      return { runs: [run], ...(reason && { cause: { reason, node: base } }) };
    });
    return mergeBlends(blocks).flatMap((block) =>
      block.cause ? merge(block, block.cause) : block.runs[0]!.flatMap(convert),
    );
  };

  const merge = ({ runs }: Block, { reason, node }: Required<Block>['cause']): DesignNode[] => {
    const [first] = runs[0] as [PsdNode];
    const isAlone = runs.length === 1;
    const drawn = drawnTogether(runs);
    const layers = [...walkNodes(runs.flat())].filter((each) => !each.node.children);
    const shown = [...walkNodes(drawn)].filter(
      (each) => !each.node.children && [each.node, ...each.parents].every(isShown),
    );
    const box = drawn
      .filter((each) => !each.clipped)
      .reduce<Rect | undefined>((all, each) => unionRect(all, shownBox(each)), undefined);
    if (!box || !shown.some((each) => each.node.picture)) return leaveOut(node, 'empty');
    const { id, name } = node;
    const hidden = layers.length - shown.length;
    if (isAlone && !isKnown(first.blend)) note('as-normal', first);
    const parts = runs.flat().map((each) => each.name);
    notes.push({ reason, id, name, layers: layers.length, hidden, parts: parts.reverse() });
    const warnings = new Set(drawn.flatMap((each) => [...warningsWithin(each)]));
    return [
      {
        ...box,
        id,
        kind: 'picture',
        name,
        visible: !isAlone || first.visible,
        locked: runs.every(([base]) => base!.locked),
        opacity: 1,
        blend: isAlone && target.blends.has(first.blend) ? first.blend : 'normal',
        clipped: false,
        picture: {
          ...{ kind: 'merged', nodes: drawn, layers: runs.flat().map((each) => each.id) },
          shown: isAlone
            ? [first.id]
            : drawn
                .filter((each) => runs.some(([base]) => base!.id === each.id))
                .map((each) => each.id),
        },
        warnings: [...warnings],
      },
    ];
  };

  const leaveOut = (node: PsdNode, reason: 'empty' | 'adjustment'): DesignNode[] => {
    note(reason, node);
    return [];
  };

  const noteLosses = (node: PsdNode) => {
    if (!isKnown(node.blend)) note('as-normal', node);
    if (node.clipped && !target.clipping) note('unclipped', node);
  };

  const convert = (node: PsdNode): DesignNode[] => {
    const { id, name, visible, locked = false, warnings, picture, mask, shape } = node;
    const clipped = node.clipped && target.clipping;
    const common = { id, name, visible, locked, warnings, clipped };
    // With nothing below, every blend mode looks like Normal.
    const blend = isKnown(node.blend) ? node.blend : 'normal';
    if (node.children) {
      const children = convertAll(node.children);
      if (children.length === 0) return leaveOut(node, 'empty');
      noteLosses(node);
      const box = children.reduce<Rect | undefined>(
        (all, child) => unionRect(all, child),
        undefined,
      )!;
      const { x, y, width, height } = box;
      const place = { x, y, width, height };
      return [{ ...common, ...place, kind: 'group', opacity: node.opacity, blend, mask, children }];
    }
    if (!picture) return leaveOut(node, node.kind === 'adjustment' ? 'adjustment' : 'empty');
    noteLosses(node);
    if (node.blendsAsText && visible) note('text-edges', node);
    const { hash, bytes, ...place } = picture;
    return [
      {
        ...common,
        ...place,
        kind: 'picture',
        opacity: 1,
        blend,
        ...(target.clipping && shape && { shape }),
        picture: { kind: 'stored', hash, bytes },
      },
    ];
  };

  const converted = convertAll(roots);
  const { x, y, width, height } = converted.reduce<Rect>(
    (all, node) => (all.width ? unionRect(all, node)! : node),
    { x: 0, y: 0, width: 0, height: 0 },
  );
  return { bounds: { x, y, width, height }, nodes: converted, notes };
}

const isShown = ({ visible }: PsdNode) => visible;

/** A hidden one on its own is drawn as it would look, so that it can be switched on. */
function drawnTogether(runs: readonly PsdNode[][]): PsdNode[] {
  const [[first, ...clipped], ...others] = runs as [[PsdNode, ...PsdNode[]], ...PsdNode[][]];
  if (others.length === 0)
    return [{ ...first, visible: true, blend: 'normal' }, ...clipped.filter(isShown)];
  return runs.filter(([base]) => base!.visible).flatMap((run) => run.filter(isShown));
}

/** What has to be drawn for siblings that a design file shows as one picture. */
export const nodesOfPicture = (siblings: readonly PsdNode[]): PsdNode[] =>
  drawnTogether(runsOf(siblings));

/** Splits siblings into layers with those clipped to them. */
function runsOf(nodes: readonly PsdNode[]): PsdNode[][] {
  const runs: PsdNode[][] = [];
  for (const node of nodes) {
    if (node.clipped && runs.length > 0) runs.at(-1)!.push(node);
    else runs.push([node]);
  }
  return runs;
}

/** The box of everything that a node shows. */
function shownBox({ frame, children }: PsdNode): Rect | undefined {
  if (!children) return frame.width && frame.height ? frame : undefined;
  return children
    .filter(isShown)
    .reduce<Rect | undefined>((all, child) => unionRect(all, shownBox(child)), undefined);
}

/** The visible layers whose blend mode is not in the list and reaches what is below the node. */
function blendsIn(node: PsdNode, known: ReadonlySet<string> | undefined, isOpen = true): PsdNode[] {
  if (!node.visible) return [];
  if (isOpen && isOpenGroup(node))
    return runsOf(node.children!).flatMap(([base, ...clipped]) =>
      blendsIn(base!, known, !clipped.some(isShown)),
    );
  return isPlainBlend(node.blend) || known?.has(node.blend) ? [] : [node];
}

const frames = ({ runs }: Block): Rect[] => runs.map(([base]) => base!.frame);

function touches({ runs }: Block, boxes: readonly Rect[]): boolean {
  return runs.some(([base]) => {
    const box = base!.visible && shownBox(base!);
    return Boolean(box) && boxes.some((each) => intersectRect(each, box as Rect));
  });
}

const boxesOf = ({ runs }: Block): Rect[] =>
  runs.flatMap(([base]) => (base!.visible && shownBox(base!)) || []);

/** The boxes in which a block has to see what is below it, for blend modes not in the list. */
function reachOf({ runs }: Block, known?: ReadonlySet<string>): Rect[] {
  // Several of them are only together because everything they need is there as well.
  if (runs.length > 1) return [];
  const [base, ...clipped] = runs[0] as [PsdNode, ...PsdNode[]];
  return blendsIn(base, known, !clipped.some(isShown)).map(({ frame }) => frame);
}

/**
 * Adds to the joined blocks what has to come along: the backdrop of every blend mode, and what
 * lies between two of them, because one picture is either below or above it. Returns those that
 * lie on top of the joined ones and therefore have to be in front of the picture.
 */
function gather(blocks: readonly Block[], joined: Set<Block>): Set<Block> {
  for (;;) {
    const inFront = new Set<Block>();
    const hidden: Block[] = [];
    blocks.forEach((block, at) => {
      if (joined.has(block)) return;
      const boxes = boxesOf(block);
      const isOnTop = blocks
        .slice(0, at)
        .some(
          (other) => (joined.has(other) || inFront.has(other)) && touches(other, frames(block)),
        );
      if (isOnTop && boxes.length > 0) inFront.add(block);
      else if (isOnTop) hidden.push(block);
    });
    const { size } = joined;
    blocks.forEach((block, at) => {
      if (joined.has(block)) return;
      const boxes = boxesOf(block);
      const isNeeded = blocks
        .slice(at + 1)
        .some(
          (other) =>
            joined.has(other) &&
            (touches(block, reachOf(other)) || (inFront.has(block) && touches(other, boxes))),
        );
      if (isNeeded) joined.add(block);
    });
    if (joined.size === size) return new Set([...inFront, ...hidden]);
  }
}

/** Whether the picked node is clipped to one that was picked as well. */
function hasBase(all: readonly PsdNode[], picked: readonly PsdNode[], at: number): boolean {
  const node = picked[at]!;
  if (!node.clipped) return true;
  let before = at - 1;
  while (before >= 0 && picked[before]!.clipped) before -= 1;
  return before >= 0 && baseOf(all, node.id) === picked[before]!.id;
}

function baseOf(nodes: readonly PsdNode[], id: number): number | undefined {
  let base: number | undefined;
  for (const node of nodes) {
    if (!node.clipped) base = node.id;
    if (node.id === id) return base;
    const inside = node.children && baseOf(node.children, id);
    if (inside !== undefined) return inside;
  }
  return undefined;
}
