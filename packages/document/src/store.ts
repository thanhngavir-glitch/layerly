// eslint-disable-next-line @typescript-eslint/triple-slash-reference
/// <reference path="./external-shims.d.ts" />
import { LoroDoc, LoroMap, LoroText, UndoManager, type LoroEventBatch, type TreeID, type Value, type VersionVector } from 'loro-crdt/nodejs/index.js';
import { CURRENT_SCHEMA_VERSION, defaultNodeProperties, migrateDocument, nodePropertiesSchema, type DocumentJSON, type NodeProperties, type NodeType } from './schema.js';

export type ChangeEvent = { nodeId: string; key: string; origin: string };
export type Selection = { nodeIds: string[]; anchor?: string };
export type Transaction = (store: DocumentStore) => void;
const DEFAULT_PROPERTIES = defaultNodeProperties();

export function ensureMergeableMap(parent: LoroMap, key: string): LoroMap {
  return parent.ensureMergeableMap(key);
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

  constructor(peerId = Math.floor(Math.random() * 2 ** 30), existingDoc?: LoroDoc, resetOnSubscribe = false) {
    this.doc = existingDoc ?? new LoroDoc();
    this.doc.setPeerId(peerId);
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

  static fromSnapshot(bytes: Uint8Array, peerId = Math.floor(Math.random() * 2 ** 30)): DocumentStore {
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

  createNode(type: NodeType, parentId?: string, properties: Partial<NodeProperties> = {}): string {
    const node = this.tree.createNode(parentId as TreeID | undefined);
    const data = node.data as LoroMap;
    data.set('type', type);
    const merged = { ...DEFAULT_PROPERTIES, ...properties } as NodeProperties;
    for (const [key, value] of Object.entries(merged)) {
      if (key === 'characters') {
        const text = data.ensureMergeableText('characters');
        if (value) text.insert(0, String(value));
      } else if (key === 'overrides' || key === 'componentProperties') {
        const map = data.ensureMergeableMap(key);
        for (const [childKey, childValue] of Object.entries((value ?? {}) as Record<string, Value>)) map.set(childKey, childValue);
      } else {
        data.set(key, value);
      }
    }
    return node.id;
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
    const children = node ? node.children() : this.tree.getNodes();
    return (children ?? []).map((child: { id: string }) => child.id);
  }

  parentOf(nodeId: string): string | null {
    const node = this.tree.getNodeByID(nodeId as TreeID);
    return node?.parent()?.id ?? null;
  }

  getNode(nodeId: string, validate = true): { id: string; type: NodeType; parentId: string | null; properties: NodeProperties } | undefined {
    const node = this.tree.getNodeByID(nodeId as TreeID);
    if (!node || node.isDeleted()) return undefined;
    const raw = Object.fromEntries(node.data.entries()) as Record<string, unknown>;
    const text = node.data.get('characters');
    if (text instanceof LoroText) raw.characters = text.toString();
    for (const key of ['overrides', 'componentProperties']) {
      const value = node.data.get(key) as { toJSON?: () => unknown } | undefined;
      if (value && typeof value.toJSON === 'function') raw[key] = value.toJSON();
    }
    const properties = validate ? nodePropertiesSchema.parse(raw) : { ...DEFAULT_PROPERTIES, ...raw } as NodeProperties;
    return { id: nodeId, type: (raw.type as NodeType) ?? 'FRAME', parentId: this.parentOf(nodeId), properties };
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

  setProperty(nodeId: string, key: keyof NodeProperties, value: unknown): void {
    const node = this.tree.getNodeByID(nodeId as TreeID);
    if (!node) throw new Error(`Unknown node ${nodeId}`);
    if (key === 'characters') {
      const text = (node.data as LoroMap).ensureMergeableText('characters');
      text.splice(0, text.length, String(value ?? ''));
    } else {
      node.data.set(key, value as Value);
    }
  }

  getProperty<T = unknown>(nodeId: string, key: keyof NodeProperties): T | undefined {
    const value = this.tree.getNodeByID(nodeId as TreeID)?.data.get(key);
    return (value instanceof LoroText ? value.toString() : value) as T | undefined;
  }

  exportUpdates(from?: VersionVector): Uint8Array {
    return this.doc.export(from ? { mode: 'update', from } : { mode: 'update' });
  }

  importRemote(bytes: Uint8Array): void {
    this.doc.import(bytes);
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
    const origin = batch.origin ?? (batch.by === 'import' ? 'remote' : this.transactionOrigin);
    for (const event of batch.events) {
      const treeId = event.path.find((part: string | number): part is string => typeof part === 'string' && part.includes('@'));
      if (event.diff.type === 'map') {
        const nodeId = treeId ?? '*';
        for (const key of Object.keys(event.diff.updated)) this.emit({ nodeId, key, origin });
      } else if (event.diff.type === 'tree') {
        for (const change of event.diff.diff) this.emit({ nodeId: change.target, key: '__tree', origin });
      } else if (event.diff.type === 'text') {
        this.emit({ nodeId: treeId ?? '*', key: 'characters', origin });
      }
    }
  }

  private emit(event: ChangeEvent): void {
    for (const listener of this.listeners) listener(event);
  }
}
