import {
  isInsideInstance,
  splitId,
  type DocumentStore,
  type NodeProperties,
  type NodeTree,
  type NodeType,
  type TextRunStyle,
} from '@design-studio/document';
import {
  applyMatrix,
  DEGREES,
  intersectsRect,
  invertMatrix,
  multiplyMatrix,
  rectCenter,
  rotateMatrix,
  transformRect,
  translateMatrix,
  unionRects,
  type Matrix,
  type Network,
  type Point,
  type Rect,
} from '@design-studio/geometry';
import type { TextShaper } from '@design-studio/renderer-api';
import {
  fitTo,
  localTransform,
  placementFor,
  SceneGraph,
  textBlock,
  tidy,
  type Placement,
  type SceneNode,
} from '@design-studio/scene';
import { ComponentCommands, type CommandKit } from './component-commands.js';
import { ComponentPropertyCommands } from './component-property-commands.js';
import { canHold, cargoOf, isOpen, type Cargo } from './containers.js';
import { copyLayer, CopyInserter, type CopiedNode } from './copying.js';
import {
  isPartOfInstance,
  styleInInstance,
  typeInInstance,
  writeToInstance,
} from './instance-writing.js';
import {
  fitNetwork,
  freeze,
  mirrorPlacement,
  parentTransform,
  stretch,
  type Patch,
  type Patches,
} from './placement.js';
import { inPaintOrder, topmost, type SelectionState } from './selection.js';
import { initialLook, picturePaint } from './tools.js';

export type AlignEdge = 'left' | 'center' | 'right' | 'top' | 'middle' | 'bottom';
export type ZOrder = 'front' | 'back' | 'forward' | 'backward';
export type ClipboardContent = {
  nodes: { node: CopiedNode; transform: Matrix; bounds: Rect }[];
  /** The layers that were copied, so that pasting does not put a copy inside its original. */
  sourceIds: string[];
};
export interface ClipboardPort {
  read(): ClipboardContent | undefined;
  write(content: ClipboardContent): void;
}
export type PlacedPicture = { name: string; hash: string; width: number; height: number };
const PASTE_OFFSET = 10;
const PICTURE_GAP = 20;
const NO_BOX: Rect = { x: 0, y: 0, width: 0, height: 0 };

class MemoryClipboard implements ClipboardPort {
  private content?: ClipboardContent;
  read(): ClipboardContent | undefined {
    return this.content;
  }
  write(content: ClipboardContent): void {
    this.content = content;
  }
}

/**
 * Every change a user makes to the document. Each method is one undo step, except between
 * `beginGesture` and `endGesture`, where everything together is one step.
 */
export class CommandBus {
  private running = false;
  private gesture?: { changed: boolean };
  /** Texts whose size has to be worked out again before the current command ends. */
  private readonly unfitted = new Set<string>();
  /** Without one, texts keep the size they have. */
  shaper?: TextShaper;
  private pasteCount = 0;
  private pastedIds: string[] = [];
  readonly components: ComponentCommands;
  /** The properties and variants of components. */
  readonly properties: ComponentPropertyCommands;
  /** Called when instances were pasted into a file that does not have their component. */
  onPlainPaste?: (count: number) => void;

  constructor(
    private readonly store: DocumentStore,
    private readonly getSelection: () => SelectionState,
    private readonly setSelection: (selection: SelectionState) => void,
    private readonly scene: SceneGraph = new SceneGraph(store),
    private readonly refreshScene: () => void = () => void scene.rebuild(),
    private readonly clipboard: ClipboardPort = new MemoryClipboard(),
  ) {
    const kit: CommandKit = {
      store,
      scene,
      asOneStep: (work) => this.asOneStep(work),
      run: (origin, work) => this.run(origin, work),
      node: (id) => this.node(id),
      write: (id, patch) => this.write(id, patch),
      place: (node, world, parentId) => this.place(node, world, parentId),
      arrange: (ids, parentId, index) => this.arrange(ids, parentId, index),
      wrap: (ids, type, name) => this.wrap(ids, type, name),
      ungroup: (ids) => this.ungroup([...ids]),
      landingAt: (point, cargo) => this.landingAt(point, cargo),
      select: (ids) => this.setSelection({ nodeIds: [...ids], anchor: ids[0] }),
    };
    this.components = new ComponentCommands(kit);
    this.properties = new ComponentPropertyCommands(kit, this.components);
  }

  // ---- Creating and editing

  create(
    type: NodeType,
    bounds: Rect,
    parentId: string | null | undefined = this.scene.pageId,
    properties: Partial<NodeProperties> = {},
  ): string {
    let id = '';
    this.run('create', () => {
      const look = { ...initialLook(type), ...properties };
      const name = this.freeName(look.name ?? defaultName(type));
      id = this.store.createNode(type, parentId ?? undefined, { ...look, name, bounds });
      if (type === 'TEXT') this.unfitted.add(id);
    });
    this.setSelection({ nodeIds: [id], anchor: id });
    return id;
  }

  update(nodeId: string, key: keyof NodeProperties, value: unknown): void {
    this.edit([nodeId], () => ({ [key]: value }) as Patch);
  }

  /** Changes several layers in one step. Unchanged values are not written. */
  edit(nodeIds: readonly string[], change: (node: SceneNode) => Patch): void {
    this.run('edit', () => {
      for (const id of nodeIds) {
        const node = this.node(id);
        if (node) this.write(id, change(node));
      }
    });
  }

  applyPatches(patches: Patches): void {
    this.run('edit', () => {
      for (const [id, patch] of patches) this.write(id, patch);
    });
  }

  rename(nodeId: string, name: string): void {
    const trimmed = name.trim();
    if (!trimmed) return;
    if (this.properties.setOf(nodeId)) this.properties.renameVariant(nodeId, trimmed);
    else this.update(nodeId, 'name', trimmed);
  }

  setVisible(nodeIds: string | readonly string[], visible: boolean): void {
    this.edit([nodeIds].flat(), () => ({ visible }));
  }

  setLocked(nodeIds: string | readonly string[], locked: boolean): void {
    this.edit([nodeIds].flat(), () => ({ locked }));
  }

  /** Hides the layers, or shows them again when all of them are hidden already. */
  toggleVisible(nodeIds = this.selectedIds()): void {
    const hide = nodeIds.some((id) => this.node(id)?.properties.visible);
    this.setVisible(nodeIds, !hide);
  }

  toggleLocked(nodeIds = this.selectedIds()): void {
    const lock = nodeIds.some((id) => !this.node(id)?.properties.locked);
    this.setLocked(nodeIds, lock);
  }

  // ---- Text

  /** Replaces characters of a text. */
  typeText(nodeId: string, start: number, end: number, value: string): void {
    this.run('type', () => {
      const node = this.node(nodeId);
      if (node && isInsideInstance(nodeId))
        return this.write(nodeId, typeInInstance(this.scene, node, { start, end, value }));
      this.store.replaceText(nodeId, start, end, value);
      this.unfitted.add(nodeId);
    });
  }

  /** Changes how texts look, or only the characters in `range`. */
  styleText(
    nodeIds: readonly string[],
    style: TextRunStyle,
    range?: { start: number; end: number },
  ): void {
    this.run('style-text', () => {
      for (const id of nodeIds) {
        const node = this.node(id);
        if (node?.type !== 'TEXT') continue;
        this.unfitted.add(id);
        const { characters, textStyle } = node.properties;
        const isPart = range && (range.start > 0 || range.end < characters.length);
        const area = isPart ? range : { start: 0, end: characters.length };
        // When the whole text gets the look, no part of it needs one of its own any more.
        const own = isPart ? style : unset(style);
        if (isInsideInstance(id)) this.write(id, styleInInstance(this.scene, node, area, own));
        else this.store.styleText(id, area.start, area.end, own);
        if (isPart) continue;
        const { fills, ...rest } = style;
        if (fills) this.write(id, { fills });
        if (Object.keys(rest).length > 0) this.write(id, { textStyle: { ...textStyle, ...rest } });
      }
    });
  }

  /** Changes what belongs to a whole text, such as its alignment. */
  setTextLayout(nodeIds: readonly string[], change: Partial<NodeProperties['textStyle']>): void {
    this.edit(nodeIds, ({ type, properties }) =>
      type === 'TEXT' ? { textStyle: { ...properties.textStyle, ...change } } : {},
    );
  }

  // ---- Vectors

  /** Adds a layer with points given in the world. */
  createVector(network: Network, parentId: string | null, look: Partial<NodeProperties>): string {
    this.sync();
    const toParent = invertMatrix(parentTransform(this.scene, parentId));
    const start: Placement = {
      bounds: { x: 0, y: 0, width: 0, height: 0 },
      transform: { matrix: [1, 0, 0, 1, 0, 0], rotation: 0, x: 0, y: 0 },
    };
    const { bounds, ...rest } = fitNetwork(network, toParent, start);
    return this.create('VECTOR', bounds, parentId, { ...look, ...rest });
  }

  /**
   * Gives a layer other points, which turns a simple shape into a vector. `frame` leads from the
   * coordinates of the points to the parent and is the layer's own place unless it says otherwise.
   */
  setNetwork(nodeId: string, network: Network, frame?: Matrix, change: Patch = {}): void {
    this.run('edit-vector', () => {
      const node = this.node(nodeId);
      if (!node || isInsideInstance(nodeId)) return;
      const { properties } = node;
      const patch = fitNetwork(network, frame ?? localTransform(properties), properties);
      this.write(nodeId, { ...patch, ...change });
      if (node.type === 'VECTOR') return;
      this.store.setType(nodeId, 'VECTOR');
      this.write(nodeId, { cornerRadius: 0, cornerRadii: [0, 0, 0, 0] });
    });
  }

  // ---- Position, size and rotation

  /** Moves layers by a distance in the world. */
  move(nodeIds: readonly string[], dx: number, dy: number): void {
    this.transform(nodeIds, translateMatrix(dx, dy));
  }

  /** Applies a movement or rotation given in world coordinates. */
  transform(nodeIds: readonly string[], change: Matrix): void {
    this.run('transform', () => {
      for (const id of topmost(this.scene, nodeIds)) {
        const node = this.node(id);
        if (node) this.place(node, multiplyMatrix(change, node.transform), node.parentId);
      }
    });
  }

  /** Puts layers at an exact place in the world, inside the parent they already have. */
  placeInWorld(items: readonly { id: string; transform: Matrix }[]): void {
    this.run('transform', () => {
      for (const { id, transform } of items) {
        const node = this.node(id);
        if (node) this.place(node, transform, node.parentId);
      }
    });
  }

  /** The box shown in the panel: upright, in the coordinates of the parent. */
  static boxInParent(node: SceneNode): Rect {
    if (node.type !== 'GROUP') return node.properties.bounds;
    return transformRect(localTransform(node.properties), node.box);
  }

  setPosition(nodeIds: readonly string[], { x, y }: Partial<Point>): void {
    this.edit(nodeIds, (node) => {
      const box = CommandBus.boxInParent(node);
      const { bounds } = node.properties;
      return {
        bounds: {
          ...bounds,
          x: tidy(bounds.x + (x === undefined ? 0 : x - box.x)),
          y: tidy(bounds.y + (y === undefined ? 0 : y - box.y)),
        },
      };
    });
  }

  resize(nodeId: string, width: number, height: number): void {
    this.setSize([nodeId], { width, height });
  }

  /** Keeps the top left corner in place, also for rotated layers. */
  setSize(
    nodeIds: readonly string[],
    { width, height }: { width?: number; height?: number },
    keepRatio = false,
  ): void {
    const patches: Patches = new Map();
    this.sync();
    for (const id of nodeIds) {
      const frozen = freeze(this.scene, id);
      if (!frozen) continue;
      const { box } = frozen;
      const least = frozen.type === 'LINE' ? 0 : 1;
      const factor = {
        x: width === undefined || !box.width ? 1 : Math.max(least, width) / box.width,
        y: height === undefined || !box.height ? 1 : Math.max(least, height) / box.height,
      };
      if (keepRatio && width !== undefined && height === undefined) factor.y = factor.x;
      if (keepRatio && height !== undefined && width === undefined) factor.x = factor.y;
      stretch(frozen, factor, { x: box.x, y: box.y }, patches);
      if (frozen.type === 'LINE') openFlatLine(frozen.properties, patches.get(id)!, width, height);
    }
    this.applyPatches(patches);
  }

  /** Sets the rotation in degrees. The centre of each layer stays where it is. */
  setRotation(nodeIds: readonly string[], degrees: number): void {
    this.run('rotate', () => {
      for (const id of nodeIds) {
        const node = this.node(id);
        if (node) this.rotateBy([id], degrees - node.properties.transform.rotation);
      }
    });
  }

  rotate(nodeId: string, degrees: number): void {
    this.setRotation([nodeId], degrees);
  }

  /** Turns the layers together about the centre of everything they cover. */
  rotateBy(nodeIds: readonly string[], degrees: number): void {
    const center = this.centerOf(nodeIds);
    if (center && degrees) this.transform(nodeIds, rotationAbout(center, degrees));
  }

  flip(nodeIds: string | readonly string[], axis: 'x' | 'y'): void {
    this.run('flip', () => {
      const ids = topmost(this.scene, [nodeIds].flat());
      const center = this.centerOf(ids);
      if (!center) return;
      for (const id of ids) {
        const node = this.node(id)!;
        const toParent = invertMatrix(parentTransform(this.scene, node.parentId));
        const about = applyMatrix(toParent, center);
        this.write(id, mirrorPlacement(node.properties, about, axis === 'x', axis === 'y'));
      }
    });
  }

  /** Lines layers up with each other. A single layer lines up with the frame it is in. */
  align(nodeIds: readonly string[], edge: AlignEdge): void {
    this.run('align', () => {
      const nodes = topmost(this.scene, nodeIds).map((id) => this.node(id)!);
      const parent = nodes[0]?.parentId ? this.node(nodes[0].parentId) : undefined;
      const area =
        nodes.length > 1
          ? unionRects(nodes.map((node) => node.bounds))
          : parent && parent.type !== 'PAGE'
            ? parent.bounds
            : undefined;
      if (!area) return;
      for (const node of nodes) {
        const box = node.bounds;
        const [from, to] = [rectCenter(box), rectCenter(area)];
        let [dx, dy] = [0, 0];
        if (edge === 'left') dx = area.x - box.x;
        else if (edge === 'center') dx = to.x - from.x;
        else if (edge === 'right') dx = area.x + area.width - (box.x + box.width);
        else if (edge === 'top') dy = area.y - box.y;
        else if (edge === 'middle') dy = to.y - from.y;
        else dy = area.y + area.height - (box.y + box.height);
        this.move([node.id], dx, dy);
      }
    });
  }

  // ---- Structure

  /** Puts layers into another parent without moving them on the canvas. */
  reparent(nodeIds: string | readonly string[], parentId: string | null, index?: number): void {
    this.run('reparent', () => {
      const target = new Set(parentId ? [parentId] : []);
      const own = [nodeIds].flat().filter((id) => !isInsideInstance(id));
      const ids = inPaintOrder(this.scene, topmost(this.scene, own)).filter(
        (id) => this.node(id) && !(parentId && this.scene.isWithin(parentId, new Set([id]))),
      );
      if (parentId && !this.node(parentId)) return;
      // Putting layers in another order inside their component is always fine.
      const arriving = ids.filter((id) => this.node(id)!.parentId !== parentId);
      if (!canHold(this.scene, parentId, cargoOf(this.scene, arriving)) && arriving.length > 0) return;
      const left = new Set<string>();
      for (const id of ids) {
        const node = this.node(id)!;
        if (node.parentId && !target.has(node.parentId)) left.add(node.parentId);
        if (node.parentId === parentId) continue;
        this.place(node, node.transform, parentId);
        const [from, to] = [node.parentId, parentId].map((each) => each && this.node(each));
        if (from && from.type === 'COMPONENT_SET') this.properties.leaveSet(id, from.id);
        if (to && to.type === 'COMPONENT_SET') this.properties.joinSet(id, to.id);
      }
      this.arrange(ids, parentId, index);
      this.removeEmptyGroups(left);
    });
  }

  delete(nodeIds = this.selectedIds()): void {
    if (nodeIds.length === 0) return;
    this.run('delete', () => {
      const parents = new Set<string>();
      const ids = topmost(this.scene, nodeIds);
      const own = ids.filter((id) => !isInsideInstance(id));
      for (const id of own) {
        const parent = this.node(id)?.parentId;
        if (parent) parents.add(parent);
      }
      this.components.remove(own);
      this.removeEmptyGroups(parents);
      // An instance has all the layers of its component, but it does not have to show them.
      this.setVisible(ids.filter(isInsideInstance), false);
    });
    this.setSelection({ nodeIds: nodeIds.filter(isInsideInstance) });
  }

  group(nodeIds = this.selectedIds()): string | undefined {
    return this.wrap(nodeIds, 'GROUP');
  }

  /** Puts a new frame around the layers. */
  frameSelection(nodeIds = this.selectedIds()): string | undefined {
    return this.wrap(nodeIds, 'FRAME');
  }

  /** Dissolves groups and frames. Their layers take their place. */
  ungroup(nodeIds = this.selectedIds()): void {
    const released: string[] = [];
    this.run('ungroup', () => {
      for (const id of topmost(this.scene, nodeIds)) {
        const node = this.node(id);
        if (!node || node.children.length === 0 || isInsideInstance(id)) continue;
        if (node.type !== 'GROUP' && node.type !== 'FRAME' && node.type !== 'SECTION') continue;
        const children = [...node.children];
        const index = this.scene.childrenOf(node.parentId).indexOf(id);
        for (const child of children) {
          const inner = this.node(child);
          if (inner) this.place(inner, inner.transform, node.parentId);
        }
        this.arrange(children, node.parentId, index);
        this.store.deleteNode(id);
        released.push(...children);
      }
    });
    if (released.length > 0) this.setSelection({ nodeIds: released, anchor: released[0] });
  }

  reorder(nodeIds: readonly string[], order: ZOrder): void {
    this.run('reorder', () => {
      const byParent = new Map<string | null, string[]>();
      const own = nodeIds.filter((id) => !isInsideInstance(id));
      for (const id of inPaintOrder(this.scene, own)) {
        const parent = this.node(id)?.parentId ?? null;
        byParent.set(parent, [...(byParent.get(parent) ?? []), id]);
      }
      for (const [parent, ids] of byParent) {
        const siblings = this.scene.childrenOf(parent);
        const others = siblings.filter((id) => !ids.includes(id));
        const first = siblings.indexOf(ids[0]!);
        const last = siblings.indexOf(ids.at(-1)!);
        const below = others.filter((id) => siblings.indexOf(id) < first).length;
        const above = others.filter((id) => siblings.indexOf(id) < last).length;
        const index = {
          front: others.length,
          back: 0,
          forward: Math.min(others.length, above + 1),
          backward: Math.max(0, below - 1),
        }[order];
        this.arrange(ids, parent, index);
      }
    });
  }

  bringToFront(nodeIds: string | readonly string[]): void {
    this.reorder([nodeIds].flat(), 'front');
  }

  sendToBack(nodeIds: string | readonly string[]): void {
    this.reorder([nodeIds].flat(), 'back');
  }

  // ---- Clipboard

  copy(nodeIds = this.selectedIds()): void {
    this.sync();
    const ids = inPaintOrder(this.scene, topmost(this.scene, nodeIds));
    if (ids.length === 0) return;
    this.pasteCount = 0;
    this.pastedIds = [];
    this.clipboard.write({
      sourceIds: ids,
      nodes: ids.map((id) => {
        const { transform, bounds } = this.scene.getNode(id)!;
        return { node: copyLayer(this.scene, id, { isPortable: true }), transform, bounds };
      }),
    });
  }

  get canPaste(): boolean {
    return Boolean(this.clipboard.read());
  }

  /** Pastes next to the selection, into a selected frame, or centred on `at`. */
  paste({ at, view, parentId }: { at?: Point; view?: Rect; parentId?: string | null } = {}): string[] {
    const content = this.clipboard.read();
    if (!content) return [];
    this.sync();
    const inserter = new CopyInserter(
      this.store,
      content.nodes.map(({ node }) => node),
    );
    const parent = this.pasteParent(content, inserter.cargo, parentId);
    const area = unionRects(content.nodes.map((item) => item.bounds))!;
    this.pasteCount += 1;
    const shift = PASTE_OFFSET * this.pasteCount;
    let offset = { x: shift, y: shift };
    const landing = { ...area, x: area.x + shift, y: area.y + shift };
    const frame = parent ? this.scene.getNode(parent) : undefined;
    const visible = frame && frame.type !== 'PAGE' ? frame.bounds : view;
    const center = at ?? (visible && !intersectsRect(landing, visible) ? rectCenter(visible) : undefined);
    if (center) {
      const middle = rectCenter(area);
      offset = { x: Math.round(center.x - middle.x), y: Math.round(center.y - middle.y) };
    }
    const ids: string[] = [];
    this.run('paste', () => {
      const toParent = invertMatrix(parentTransform(this.scene, parent));
      for (const { node, transform } of content.nodes) {
        const world = multiplyMatrix(translateMatrix(offset.x, offset.y), transform);
        const local = multiplyMatrix(toParent, world);
        ids.push(inserter.insert(node, parent, placementFor(local, node.properties)));
      }
      inserter.connect();
    });
    if (inserter.plainCount > 0) this.onPlainPaste?.(inserter.plainCount);
    this.pastedIds.push(...ids);
    this.setSelection({ nodeIds: ids, anchor: ids[0] });
    return ids;
  }

  /** Copies the layers right above their originals, moved by `offset`. */
  duplicate(nodeIds = this.selectedIds(), offset: Point = { x: PASTE_OFFSET, y: PASTE_OFFSET }): string[] {
    const copies: string[] = [];
    this.run('duplicate', () => {
      const own = nodeIds.filter((id) => !isInsideInstance(id));
      for (const id of inPaintOrder(this.scene, topmost(this.scene, own))) {
        const node = this.node(id)!;
        const toParent = invertMatrix(parentTransform(this.scene, node.parentId));
        const world = multiplyMatrix(translateMatrix(offset.x, offset.y), node.transform);
        const placement = placementFor(multiplyMatrix(toParent, world), node.properties);
        if (this.properties.setOf(id)) {
          copies.push(this.properties.copyVariant(id, placement.bounds));
          continue;
        }
        const source = copyLayer(this.scene, id, { isPortable: false });
        const inserter = new CopyInserter(this.store, [source]);
        const copy = inserter.insert(source, node.parentId, placement);
        inserter.connect();
        const index = this.store.getChildren(node.parentId ?? undefined).indexOf(id) + 1;
        this.arrange([copy], node.parentId, index);
        copies.push(copy);
      }
    });
    if (copies.length > 0) this.setSelection({ nodeIds: copies, anchor: copies[0] });
    return copies;
  }

  /** Adds pictures as rectangles in a row around `center`, inside the frame that is there. */
  placePictures(pictures: readonly PlacedPicture[], center: Point): string[] {
    const ids: string[] = [];
    this.run('place-pictures', () => {
      const { parentId, toParent } = this.landingAt(center);
      const total = pictures.reduce((sum, { width }) => sum + width, PICTURE_GAP * (pictures.length - 1));
      let left = center.x - total / 2;
      for (const { name, hash, width, height } of pictures) {
        const world = translateMatrix(Math.round(left), Math.round(center.y - height / 2));
        ids.push(
          this.store.createNode('RECTANGLE', parentId ?? undefined, {
            ...placementFor(multiplyMatrix(toParent, world), upright({ x: 0, y: 0, width, height })),
            name: this.freeName(name, ids),
            fills: [picturePaint(hash)],
          }),
        );
        left += width + PICTURE_GAP;
      }
    });
    if (ids.length > 0) this.setSelection({ nodeIds: ids, anchor: ids[0] });
    return ids;
  }

  /**
   * Adds layers that were made somewhere else, with their middle at `center` and inside the frame
   * that is there. They keep their places relative to each other, and their names.
   */
  placeTrees(trees: readonly NodeTree[], center: Point): string[] {
    const boxes = trees.map(({ properties }) => ({ ...NO_BOX, ...properties.bounds }));
    const area = unionRects(boxes);
    if (!area) return [];
    const ids: string[] = [];
    this.run('place-trees', () => {
      const { parentId, toParent } = this.landingAt(center);
      const middle = rectCenter(area);
      const [left, top] = [Math.round(center.x - middle.x), Math.round(center.y - middle.y)];
      trees.forEach((tree, at) => {
        const box = boxes[at]!;
        const world = translateMatrix(left + box.x, top + box.y);
        const place = placementFor(multiplyMatrix(toParent, world), upright(box));
        const properties = { ...tree.properties, ...place };
        ids.push(this.store.createTree({ ...tree, properties }, parentId ?? undefined));
      });
    });
    this.setSelection({ nodeIds: ids, anchor: ids[0] });
    return ids;
  }

  // ---- Pages

  addPage(): string {
    let id = '';
    this.run('add-page', () => {
      const names = new Set(this.pages().map((page) => page.name));
      let number = names.size + 1;
      while (names.has(`Page ${number}`)) number += 1;
      id = this.store.createNode('PAGE', undefined, { name: `Page ${number}` });
    });
    return id;
  }

  /** The last page cannot be deleted. */
  deletePage(pageId: string): boolean {
    if (this.pages().length < 2) return false;
    this.run('delete-page', () => this.components.remove([pageId]));
    return true;
  }

  renamePage(pageId: string, name: string): void {
    const trimmed = name.trim();
    if (!trimmed) return;
    this.run('rename-page', () => this.store.setProperty(pageId, 'name', trimmed));
  }

  pages(): { id: string; name: string }[] {
    return this.store
      .getChildren()
      .filter((id) => this.store.getProperty<string>(id, 'type' as 'name') === 'PAGE')
      .map((id) => ({ id, name: this.store.getProperty<string>(id, 'name') ?? 'Page' }));
  }

  // ---- History

  undo(): boolean {
    return this.travel(() => this.store.undoLocal());
  }

  redo(): boolean {
    return this.travel(() => this.store.redoLocal());
  }

  /** Everything until `endGesture` becomes a single undo step. */
  beginGesture(): void {
    if (this.gesture) return;
    this.gesture = { changed: false };
    this.store.groupStart();
  }

  endGesture(): void {
    if (!this.gesture) return;
    this.gesture = undefined;
    this.store.groupEnd();
  }

  /** Takes back everything since `beginGesture`. */
  cancelGesture(): void {
    const changed = this.gesture?.changed;
    this.endGesture();
    if (changed) this.undo();
  }

  // ---- Helpers

  private selectedIds(): string[] {
    return [...this.getSelection().nodeIds];
  }

  private asOneStep(work: () => void): void {
    if (this.gesture) return work();
    this.beginGesture();
    try {
      work();
    } finally {
      this.endGesture();
    }
  }

  private sync(): void {
    if (this.scene.stale) this.refreshScene();
  }

  private node(id: string): SceneNode | undefined {
    this.sync();
    return this.scene.getNode(id);
  }

  /** Writes made while another command runs belong to that command. */
  private run(origin: string, work: () => void): void {
    if (this.running) return work();
    this.sync();
    this.running = true;
    const before = this.store.localOperationCount();
    try {
      this.store.transact(origin, () => {
        work();
        this.fitTexts();
      });
    } finally {
      this.unfitted.clear();
      this.running = false;
    }
    if (this.gesture && this.store.localOperationCount() > before) this.gesture.changed = true;
    this.sync();
  }

  /** Gives changed texts the size of what they say now, as part of the same step. */
  private fitTexts(): void {
    for (const id of this.unfitted) {
      const node = this.store.getNode(id, false);
      if (!node || !this.shaper || node.properties.textAutoResize === 'NONE') continue;
      const block = textBlock(node.properties);
      // With a stand-in for a font that is still loading, the size would be wrong for good.
      if (!this.shaper.isReady(block)) continue;
      const bounds = fitTo(node.properties, this.shaper.measure(block));
      if (bounds !== node.properties.bounds) this.store.setProperty(id, 'bounds', bounds);
    }
  }

  private travel(step: () => boolean): boolean {
    this.endGesture();
    const done = step();
    // Read it now: bringing the scene up to date drops selected layers that are gone.
    const selection = this.store.getSelection(this.store.peerId);
    this.sync();
    if (done && selection) this.setSelection(selection);
    return done;
  }

  private write(id: string, patch: Patch): void {
    const node = this.scene.getNode(id);
    const current = node?.properties;
    if (node && isPartOfInstance(node)) return writeToInstance(this.store, node, patch);
    if (node?.type === 'TEXT') this.unfitted.add(id);
    for (const [key, value] of Object.entries(patch) as [keyof NodeProperties, never][])
      if (!current || JSON.stringify(current[key]) !== JSON.stringify(value))
        this.store.setProperty(id, key, value);
  }

  /** Where something goes that is dropped at this point of the world. */
  private landingAt(point: Point, cargo?: Cargo): { parentId: string | null; toParent: Matrix } {
    const accepts = (node: SceneNode) =>
      isOpen(node) && (!cargo || canHold(this.scene, node.id, cargo));
    const parentId = this.scene.containerAt(point, accepts) ?? this.scene.pageId;
    return { parentId, toParent: invertMatrix(parentTransform(this.scene, parentId)) };
  }

  /** Gives a node its place in the world, expressed in the coordinates of `parentId`. */
  private place(node: SceneNode, world: Matrix, parentId: string | null): void {
    const toParent = invertMatrix(parentTransform(this.scene, parentId));
    this.write(node.id, placementFor(multiplyMatrix(toParent, world), node.properties));
  }

  /** Puts `ids`, back to front, at `index` among the children that are not being moved. */
  private arrange(ids: readonly string[], parentId: string | null, index?: number): void {
    const moving = new Set(ids);
    const others = this.store.getChildren(parentId ?? undefined).filter((id) => !moving.has(id));
    const start = Math.min(index ?? others.length, others.length);
    const siblings = this.store.getChildren(parentId ?? undefined);
    let previous = start > 0 ? siblings.indexOf(others[start - 1]!) : -1;
    for (const id of ids) {
      const from = siblings.indexOf(id);
      if (from >= 0 && from < previous) previous -= 1;
      const to = previous + 1;
      if (from !== to) {
        this.store.moveNode(id, parentId ?? undefined, to);
        if (from >= 0) siblings.splice(from, 1);
        siblings.splice(to, 0, id);
      }
      previous = to;
    }
  }

  private removeEmptyGroups(parents: Iterable<string>): void {
    for (const id of parents) {
      if (this.store.getChildren(id).length > 0) continue;
      const node = this.store.getNode(id, false);
      if (node?.type !== 'GROUP' && node?.type !== 'COMPONENT_SET') continue;
      this.store.deleteNode(id);
      if (node.parentId) this.removeEmptyGroups([node.parentId]);
    }
  }

  private wrap(
    nodeIds: readonly string[],
    type: 'GROUP' | 'FRAME' | 'COMPONENT' | 'COMPONENT_SET',
    name = this.freeName(defaultName(type)),
  ): string | undefined {
    this.sync();
    if (nodeIds.some(isInsideInstance)) return undefined;
    const ids = inPaintOrder(this.scene, topmost(this.scene, nodeIds));
    const front = ids.at(-1) && this.scene.getNode(ids.at(-1)!);
    // A set has nothing but variants in it.
    if (!front || this.properties.setOf(front.id)) return undefined;
    // Layers from elsewhere come along, and not everything can be inside of a component.
    const arriving = ids.filter((id) => this.scene.getNode(id)!.parentId !== front.parentId);
    if (!canHold(this.scene, front.parentId, cargoOf(this.scene, arriving))) return undefined;
    let wrapper = '';
    this.run(type === 'GROUP' ? 'group' : 'frame-selection', () => {
      const parentId = front.parentId;
      const world = parentTransform(this.scene, parentId);
      const toParent = invertMatrix(world);
      const nodes = ids.map((id) => this.scene.getNode(id)!);
      const area = unionRects(
        nodes.map((node) => transformRect(multiplyMatrix(toParent, node.transform), node.box)),
      )!;
      const bounds = {
        x: tidy(area.x),
        y: tidy(area.y),
        width: tidy(area.width),
        height: tidy(area.height),
      };
      const moving = new Set(ids);
      const siblings = this.scene.childrenOf(parentId);
      const index = siblings
        .slice(0, siblings.indexOf(front.id))
        .filter((id) => !moving.has(id)).length;
      wrapper = this.store.createNode(type, parentId ?? undefined, {
        name,
        bounds,
      });
      const inside = invertMatrix(multiplyMatrix(world, translateMatrix(bounds.x, bounds.y)));
      const left = new Set<string>();
      nodes.forEach((node) => {
        if (node.parentId && node.parentId !== parentId) left.add(node.parentId);
        this.write(node.id, placementFor(multiplyMatrix(inside, node.transform), node.properties));
        this.store.moveNode(node.id, wrapper);
      });
      this.arrange([wrapper], parentId, index);
      this.removeEmptyGroups(left);
    });
    this.setSelection({ nodeIds: [wrapper], anchor: wrapper });
    return wrapper;
  }

  private centerOf(nodeIds: readonly string[]): Point | undefined {
    const nodes = nodeIds.map((id) => this.node(id)).filter((node) => !!node);
    if (nodes.length === 1)
      return applyMatrix(nodes[0]!.transform, rectCenter(nodes[0]!.box));
    const area = unionRects(nodes.map((node) => node.bounds));
    return area && rectCenter(area);
  }

  /** "Rectangle", then "Rectangle 2" and so on, unique on the page. */
  private freeName(base: string, created: readonly string[] = []): string {
    const taken = new Set(created.map((id) => this.store.getProperty<string>(id, 'name')!));
    const visit = (id: string) => {
      const node = this.scene.getNode(id);
      if (!node) return;
      taken.add(node.name);
      node.children.forEach(visit);
    };
    this.scene.topLevel().forEach(visit);
    if (!taken.has(base)) return base;
    let number = 2;
    while (taken.has(`${base} ${number}`)) number += 1;
    return `${base} ${number}`;
  }

  /** Where pasted layers go: into the wanted place, or the closest one around it that takes them. */
  private pasteParent(
    content: ClipboardContent,
    cargo: Cargo,
    wanted?: string | null,
  ): string | null {
    const selected = this.selectedIds();
    // Next to an instance is as close as anything gets to the layers inside of it.
    const front = selected.length > 0 ? splitId(selected.at(-1)!).instanceId : undefined;
    const node = front ? this.scene.getNode(front) : undefined;
    const own = new Set([...content.sourceIds, ...this.pastedIds]);
    let parent = wanted ?? null;
    if (wanted === undefined && node) {
      parent = isOpen(node) && selected.length === 1 ? node.id : node.parentId;
      while (parent && this.scene.isWithin(parent, own))
        parent = this.scene.getNode(parent)?.parentId ?? null;
    }
    while (parent && !canHold(this.scene, parent, cargo))
      parent = this.scene.getNode(parent)?.parentId ?? null;
    return parent ?? this.scene.pageId;
  }
}

/** A layer that is neither turned nor mirrored. */
function upright(bounds: Rect): Placement {
  return { bounds, transform: { matrix: [1, 0, 0, 1, 0, 0], rotation: 0, x: 0, y: 0 } };
}

function defaultName(type: NodeType): string {
  return type.charAt(0) + type.slice(1).toLowerCase();
}

export function rotationAbout(center: Point, degrees: number): Matrix {
  return multiplyMatrix(
    multiplyMatrix(translateMatrix(center.x, center.y), rotateMatrix(degrees * DEGREES)),
    translateMatrix(-center.x, -center.y),
  );
}

/** A horizontal or vertical line has no extent to multiply, so its end point is moved. */
function openFlatLine(
  { bounds, points }: NodeProperties,
  patch: Patch,
  width: number | undefined,
  height: number | undefined,
): void {
  const flat = {
    x: !bounds.width && width ? width : undefined,
    y: !bounds.height && height ? height : undefined,
  };
  if (flat.x === undefined && flat.y === undefined) return;
  const size = patch.bounds ?? bounds;
  patch.bounds = { ...size, width: flat.x ?? size.width, height: flat.y ?? size.height };
  patch.points = (patch.points ?? points).map((point, index, all) => ({
    x: flat.x !== undefined && index === all.length - 1 ? flat.x : point.x,
    y: flat.y !== undefined && index === all.length - 1 ? flat.y : point.y,
  }));
}

/** Takes a style away again, so that characters follow their layer. */
function unset(style: TextRunStyle): Partial<Record<keyof TextRunStyle, undefined>> {
  return Object.fromEntries(Object.keys(style).map((key) => [key, undefined]));
}
