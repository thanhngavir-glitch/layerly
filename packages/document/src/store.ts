// eslint-disable-next-line @typescript-eslint/triple-slash-reference
/// <reference path="./external-shims.d.ts" />
import { decodeImportBlobMeta, LoroDoc, LoroMap, LoroText, UndoManager, VersionVector, type LoroEventBatch, type TreeID, type Value } from 'loro-crdt/nodejs/index.js';
import { CURRENT_SCHEMA_VERSION, defaultNodeProperties, migrateDocument, nodePropertiesSchema, paintSchema, strokeSchema, textRunStyleSchema, type DocumentJSON, type NodeInput, type NodeProperties, type NodeTree, type NodeType, type Paint, type StyledRange, type TextRunStyle } from './schema.js';

/** For the `__tree` key, `parents` lists every parent whose children changed; null is the root. */
export type ChangeEvent = {
  nodeId: string;
  key: string;
  origin: string;
  parents?: (string | null)[];
  /** For the `characters` key: what changed, from the start of the text to its end. */
  delta?: TextDelta;
};
export type TextDelta = { retain?: number; insert?: string; delete?: number }[];
export type Selection = { nodeIds: string[]; anchor?: string };
export type ColorProfile = DocumentJSON['colorProfile'];
export type Transaction = (store: DocumentStore) => void;
const DEFAULT_PROPERTIES = defaultNodeProperties();
const DEFAULT_PAINT = paintSchema.omit({ type: true }).parse({});
const DEFAULT_STROKE = strokeSchema.parse({});
const RUN_STYLE_KEYS = Object.keys(textRunStyleSchema.shape) as (keyof TextRunStyle)[];
/** Text typed at the end of a styled range takes over its style. */
const TEXT_MARKS = Object.fromEntries(RUN_STYLE_KEYS.map((key) => [key, { expand: 'after' }]));

function readRanges(text: LoroText): StyledRange[] {
  const ranges: StyledRange[] = [];
  let start = 0;
  for (const { insert, attributes } of text.toDelta() as { insert: string; attributes?: TextRunStyle }[]) {
    const end = start + insert.length;
    if (attributes && Object.keys(attributes).length > 0) ranges.push({ start, end, style: attributes });
    start = end;
  }
  return ranges;
}

function writeRanges(text: LoroText, ranges: readonly StyledRange[]): void {
  for (const { start, end, style } of ranges)
    for (const [key, value] of Object.entries(style))
      if (value !== undefined && end > start && start < text.length)
        text.mark({ start, end: Math.min(end, text.length) }, key, value);
}

/** Fills in what a writer left out, without the cost of checking the whole node. */
function withDefaults(raw: Record<string, unknown>): NodeProperties {
  const properties = { ...DEFAULT_PROPERTIES, ...raw } as NodeProperties;
  const complete = (paint: Paint): Paint => ({ ...DEFAULT_PAINT, ...paint });
  if (properties.fills.length > 0) properties.fills = properties.fills.map(complete);
  if (properties.strokes.length > 0)
    properties.strokes = properties.strokes.map((stroke) => ({
      ...DEFAULT_STROKE,
      ...stroke,
      paints: (stroke.paints ?? []).map(complete),
    }));
  return properties;
}

export function ensureMergeableMap(parent: LoroMap, key: string): LoroMap {
  return parent.ensureMergeableMap(key);
}

/** Peer ids must not repeat between sessions of one file, so use the full safe integer range. */
function randomPeerId(): number {
  return Math.floor(Math.random() * Number.MAX_SAFE_INTEGER);
}

export class DocumentStore {
  readonly doc: LoroDoc;
  readonly tree;
  readonly undo: UndoManager;
  readonly peerId: string;
  private readonly listeners = new Set<(event: ChangeEvent) => void>();
  private readonly selections = new Map<string, Selection>();
  private readonly resetOnSubscribe: boolean;
  private unsubscribe?: () => void;
  private transactionOrigin = 'local';
  private disposed = false;

  constructor(peerId = randomPeerId(), existingDoc?: LoroDoc, resetOnSubscribe = false) {
    this.doc = existingDoc ?? new LoroDoc();
    this.doc.setPeerId(peerId);
    this.doc.configTextStyle(TEXT_MARKS);
    this.doc.configDefaultTextStyle({ expand: 'after' });
    this.peerId = this.doc.peerIdStr;
    this.tree = this.doc.getTree('tree');
    this.tree.enableFractionalIndex(0.5);
    this.resetOnSubscribe = resetOnSubscribe;
    if (!existingDoc) {
      const meta = this.doc.getMap('meta');
      meta.set('schemaVersion', CURRENT_SCHEMA_VERSION);
      meta.set('colorProfile', 'srgb');
    }
    this.undo = new UndoManager(this.doc, {
      mergeInterval: 0,
      maxUndoSteps: 200,
      onPush: () => ({ value: this.selectionForUndo() as unknown as Value, cursors: [] }),
      onPop: (_isUndo: boolean, value: { value: Value }) => this.restoreSelection(value.value as unknown as Selection),
    });
    this.unsubscribe = this.doc.subscribe((batch: LoroEventBatch) => this.emitBatch(batch));
  }

  /** An empty store for joining a document that already exists elsewhere. */
  static replica(peerId = randomPeerId()): DocumentStore {
    return new DocumentStore(peerId, new LoroDoc());
  }

  /**
   * Every new document begins with the same operations, apart from who wrote them. The server once
   * stored only what came after them, and nothing works without them. This makes them again.
   */
  static beginningBefore(update: Uint8Array): Uint8Array | undefined {
    const { partialStartVersionVector } = decodeImportBlobMeta(update, false);
    for (const [peer, count] of partialStartVersionVector.toJSON()) {
      if (count === 0) continue;
      const beginning = new DocumentStore(Number(peer));
      const bytes = beginning.localOperationCount() === count ? beginning.exportUpdates() : undefined;
      beginning.dispose();
      if (bytes) return bytes;
    }
    return undefined;
  }

  static fromSnapshot(bytes: Uint8Array, peerId = randomPeerId()): DocumentStore {
    const doc = LoroDoc.fromSnapshot(bytes);
    return new DocumentStore(peerId, doc, true);
  }

  onChange(listener: (event: ChangeEvent) => void): () => void {
    if (this.disposed) throw new Error('DocumentStore has been disposed');
    this.listeners.add(listener);
    if (this.resetOnSubscribe) listener({ nodeId: '*', key: 'reset', origin: 'snapshot' });
    return () => this.listeners.delete(listener);
  }

  transact(origin: string, fn: Transaction): void {
    this.transactionOrigin = origin;
    this.doc.setNextCommitOrigin(origin);
    try {
      fn(this);
      if (this.doc.getPendingTxnLength() > 0) this.doc.commit({ origin });
    } finally {
      this.transactionOrigin = 'local';
    }
  }

  createNode(type: NodeType, parentId?: string, properties: NodeInput = {}): string {
    const node = this.tree.createNode(parentId as TreeID | undefined);
    const data = node.data as LoroMap;
    data.set('type', type);
    const merged = { ...DEFAULT_PROPERTIES, ...properties } as NodeProperties;
    for (const [key, value] of Object.entries(merged)) {
      if (key === 'characters') {
        const text = data.ensureMergeableText('characters');
        if (value) text.insert(0, String(value));
        writeRanges(text, merged.styledRanges);
      } else if (key === 'styledRanges') {
        // Kept as marks on the text, written together with the characters.
      } else if (key === 'overrides' || key === 'componentProperties') {
        const map = data.ensureMergeableMap(key);
        for (const [childKey, childValue] of Object.entries((value ?? {}) as Record<string, Value>)) map.set(childKey, childValue);
      } else {
        data.set(key, value);
      }
    }
    return node.id;
  }

  /** Creates a layer with everything inside it. */
  createTree({ type, properties, children = [] }: NodeTree, parentId?: string): string {
    const id = this.createNode(type, parentId, properties);
    for (const child of children) this.createTree(child, id);
    return id;
  }

  deleteNode(nodeId: string): void {
    if (this.tree.has(nodeId as TreeID)) this.tree.delete(nodeId as TreeID);
  }

  moveNode(nodeId: string, parentId?: string, index?: number): void {
    this.tree.move(nodeId as TreeID, parentId as TreeID | undefined, index);
  }

  getNodeIds(): string[] {
    return this.tree.getNodes().map((node: { id: string }) => node.id);
  }

  getChildren(nodeId?: string): string[] {
    const node = nodeId ? this.tree.getNodeByID(nodeId as TreeID) : undefined;
    const children = node ? node.children() : nodeId ? [] : this.tree.roots();
    return (children ?? []).map((child: { id: string }) => child.id);
  }

  parentOf(nodeId: string): string | null {
    const node = this.tree.getNodeByID(nodeId as TreeID);
    return node?.parent()?.id ?? null;
  }

  /** Quicker than reading the whole layer, and it also works after the layer was deleted. */
  typeOf(nodeId: string): NodeType | undefined {
    return this.tree.getNodeByID(nodeId as TreeID)?.data.get('type');
  }

  /** Whether the layer once existed and was deleted, by itself or with something around it. */
  isDeleted(nodeId: string): boolean {
    return this.tree.getNodeByID(nodeId as TreeID)?.isDeleted() ?? false;
  }

  /**
   * What a layer looks like, also after it was deleted. Its content stays in the document, so
   * whatever still refers to it can go on showing it.
   */
  readNode(nodeId: string): { id: string; type: NodeType; properties: NodeProperties } | undefined {
    const node = this.tree.getNodeByID(nodeId as TreeID);
    return node && this.read(nodeId, node.data as LoroMap, false);
  }

  getNode(nodeId: string, validate = true): { id: string; type: NodeType; parentId: string | null; properties: NodeProperties } | undefined {
    const node = this.tree.getNodeByID(nodeId as TreeID);
    if (!node || node.isDeleted()) return undefined;
    return { ...this.read(nodeId, node.data as LoroMap, validate), parentId: this.parentOf(nodeId) };
  }

  private read(id: string, data: LoroMap, validate: boolean) {
    const raw = Object.fromEntries(data.entries()) as Record<string, unknown>;
    const text = data.get('characters');
    if (text instanceof LoroText) {
      raw.characters = text.toString();
      if (raw.characters) raw.styledRanges = readRanges(text);
    }
    for (const key of ['overrides', 'componentProperties']) {
      const value = data.get(key) as { toJSON?: () => unknown } | undefined;
      if (value && typeof value.toJSON === 'function') raw[key] = value.toJSON();
    }
    const { type = 'FRAME', ...own } = raw;
    const properties = validate ? nodePropertiesSchema.parse(own) : withDefaults(own);
    return { id, type: type as NodeType, properties };
  }

  getText(nodeId: string): LoroText {
    const node = this.tree.getNodeByID(nodeId as TreeID);
    if (!node) throw new Error(`Unknown node ${nodeId}`);
    return (node.data as LoroMap).ensureMergeableText('characters');
  }

  insertText(nodeId: string, index: number, value: string, marks: Record<string, Value> = {}): void {
    const text = this.getText(nodeId);
    text.insert(index, value);
    for (const [key, mark] of Object.entries(marks)) text.mark({ start: index, end: index + value.length }, key, mark);
  }

  /** Writes only the characters that change, so what others type at the same time is kept. */
  replaceText(nodeId: string, start: number, end: number, value: string): void {
    const text = this.getText(nodeId);
    if (value) text.insert(end, value);
    if (end > start) text.delete(start, end - start);
  }

  /** Styles some characters. A key set to undefined follows the layer again. */
  styleText(nodeId: string, start: number, end: number, style: Partial<Record<keyof TextRunStyle, unknown>>): void {
    const text = this.getText(nodeId);
    const range = { start: Math.max(0, start), end: Math.min(end, text.length) };
    if (range.end <= range.start) return;
    for (const [key, value] of Object.entries(style))
      if (value === undefined) text.unmark(range, key);
      else text.mark(range, key, value as Value);
  }

  /** Turns a layer into another kind, for example when a rectangle gets points of its own. */
  setType(nodeId: string, type: NodeType): void {
    this.tree.getNodeByID(nodeId as TreeID)?.data.set('type', type);
  }

  setProperty(nodeId: string, key: keyof NodeProperties, value: unknown): void {
    const node = this.tree.getNodeByID(nodeId as TreeID);
    if (!node) throw new Error(`Unknown node ${nodeId}`);
    if (key === 'characters') {
      (node.data as LoroMap).ensureMergeableText('characters').update(String(value ?? ''));
    } else if (key === 'styledRanges') {
      const text = this.getText(nodeId);
      for (const style of RUN_STYLE_KEYS) if (text.length > 0) text.unmark({ start: 0, end: text.length }, style);
      writeRanges(text, value as StyledRange[]);
    } else {
      node.data.set(key, value as Value);
    }
  }

  /** Forgets a property that a layer does not have to have. */
  clearProperty(nodeId: string, key: keyof NodeProperties): void {
    const data = this.tree.getNodeByID(nodeId as TreeID)?.data as LoroMap | undefined;
    if (data?.get(key) !== undefined) data!.delete(key);
  }

  /** Writes one entry, so that people who change different ones do not get in each other's way. */
  setEntry(nodeId: string, map: 'overrides' | 'componentProperties', key: string, value: unknown): void {
    const node = this.tree.getNodeByID(nodeId as TreeID);
    if (!node) throw new Error(`Unknown node ${nodeId}`);
    const entries = (node.data as LoroMap).ensureMergeableMap(map);
    if (value !== undefined) entries.set(key, value as Value);
    else if (entries.get(key) !== undefined) entries.delete(key);
  }

  getProperty<T = unknown>(nodeId: string, key: keyof NodeProperties): T | undefined {
    const value = this.tree.getNodeByID(nodeId as TreeID)?.data.get(key);
    return (value instanceof LoroText ? value.toString() : value) as T | undefined;
  }

  exportUpdates(from?: VersionVector): Uint8Array {
    return this.doc.export(from ? { mode: 'update', from } : { mode: 'update' });
  }

  /** How many operations this peer has written. */
  localOperationCount(): number {
    return this.version().toJSON().get(this.peerId) ?? 0;
  }

  hasLocalChanges(): boolean {
    return this.localOperationCount() > 0;
  }

  /** Exports only this peer's operations, starting at `fromCount`. */
  exportLocalUpdates(fromCount: number): Uint8Array {
    const known = this.version().toJSON();
    if (fromCount > 0) known.set(this.peerId, fromCount);
    else known.delete(this.peerId);
    return this.exportUpdates(new VersionVector(known));
  }

  /** Returns false when it has to wait for operations that are not here yet. */
  importRemote(bytes: Uint8Array): boolean {
    return !this.doc.import(bytes).pending?.size;
  }

  snapshot(): Uint8Array {
    return this.doc.export({ mode: 'snapshot' });
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.unsubscribe?.();
    this.listeners.clear();
    this.selections.clear();
    this.undo.free();
    this.doc.free();
  }

  version(): VersionVector {
    return this.doc.oplogVersion();
  }

  /** How colours are shown. Everyone who opens the file sees the same. */
  get colorProfile(): ColorProfile {
    return this.doc.getMap('meta').get('colorProfile') === 'display-p3' ? 'display-p3' : 'srgb';
  }

  setColorProfile(profile: ColorProfile): void {
    this.transact('color-profile', () => this.doc.getMap('meta').set('colorProfile', profile));
  }

  toJSON(): DocumentJSON {
    const nodes = this.tree.getNodes().map((item: { id: string }) => this.getNode(item.id)).filter((node: { id: string } | undefined): node is NonNullable<typeof node> => Boolean(node));
    const meta = Object.fromEntries(this.doc.getMap('meta').entries());
    const styles = Object.fromEntries(this.doc.getMap('styles').entries());
    const variables = Object.fromEntries(this.doc.getMap('variables').entries());
    const libraryImports = Object.fromEntries(this.doc.getMap('libraryImports').entries());
    return migrateDocument({ schemaVersion: Number(meta.schemaVersion ?? CURRENT_SCHEMA_VERSION), colorProfile: meta.colorProfile ?? 'srgb', meta, styles, variables, libraryImports, nodes });
  }

  setSelection(peer: string, selection: Selection): void {
    this.selections.set(peer, selection);
  }

  getSelection(peer: string): Selection | undefined {
    return this.selections.get(peer);
  }

  groupStart(): void { this.undo.groupStart(); }
  groupEnd(): void { this.undo.groupEnd(); }
  undoLocal(): boolean { return this.undo.undo(); }
  redoLocal(): boolean { return this.undo.redo(); }

  private selectionForUndo(): Selection {
    return this.selections.get(this.peerId) ?? { nodeIds: [] };
  }

  private restoreSelection(selection: Selection): void {
    if (selection?.nodeIds) this.setSelection(this.peerId, selection);
  }

  private emitBatch(batch: LoroEventBatch): void {
    // Loro gives an empty origin to changes that came from somewhere else.
    const origin = batch.origin || (batch.by === 'import' ? 'remote' : this.transactionOrigin);
    for (const event of batch.events) {
      const treeId = event.path.find((part: string | number): part is string => typeof part === 'string' && part.includes('@'));
      if (event.diff.type === 'map') {
        const nodeId = treeId ?? '*';
        for (const key of Object.keys(event.diff.updated)) this.emit({ nodeId, key, origin });
      } else if (event.diff.type === 'tree') {
        for (const change of event.diff.diff) {
          const parents: (string | null)[] = [];
          if (change.action !== 'delete') parents.push(change.parent ?? null);
          if (change.action !== 'create') parents.push(change.oldParent ?? null);
          this.emit({ nodeId: change.target, key: '__tree', origin, parents });
        }
      } else if (event.diff.type === 'text') {
        this.emit({ nodeId: treeId ?? '*', key: 'characters', origin, delta: event.diff.diff });
      }
    }
  }

  private emit(event: ChangeEvent): void {
    for (const listener of this.listeners) listener(event);
  }
}
