import type { LoroDoc, LoroMap, LoroText, LoroTree, UndoManager, Value, VersionVector } from 'loro-crdt/nodejs/index.js';
import type { DocumentJSON, NodeInput, NodeProperties, NodeType, TextRunStyle } from './src/schema.js';

export type { Color, DocumentJSON, ExportSetting, ImageScaleMode, NodeInput, NodeProperties, NodeType, Paint, Stroke, StyledRange, TextRunStyle, VectorNetwork } from './src/schema.js';
export type TextDelta = { retain?: number; insert?: string; delete?: number }[];
export type ChangeEvent = { nodeId: string; key: string; origin: string; parents?: (string | null)[]; delta?: TextDelta };
export type Selection = { nodeIds: string[]; anchor?: string };
export type PropertyValue = NodeProperties[keyof NodeProperties];

export declare const CURRENT_SCHEMA_VERSION: number;
export declare const nodeTypes: readonly NodeType[];
export declare const defaultNodeProperties: () => NodeProperties;
export declare const defaultDocument: () => DocumentJSON;
export declare const migrateDocument: (input: object) => DocumentJSON;
export declare function ensureMergeableMap(parent: LoroMap, key: string): LoroMap;

export declare class DocumentStore {
  readonly doc: LoroDoc;
  readonly tree: LoroTree;
  readonly undo: UndoManager;
  readonly peerId: string;
  constructor(peerId?: number);
  static replica(peerId?: number): DocumentStore;
  static fromSnapshot(bytes: Uint8Array, peerId?: number): DocumentStore;
  onChange(listener: (event: ChangeEvent) => void): () => void;
  transact(origin: string, fn: (store: DocumentStore) => void): void;
  createNode(type: NodeType, parentId?: string, properties?: NodeInput): string;
  deleteNode(nodeId: string): void;
  moveNode(nodeId: string, parentId?: string, index?: number): void;
  parentOf(nodeId: string): string | null;
  getNode(nodeId: string, validate?: boolean): DocumentJSON['nodes'][number] | undefined;
  setType(nodeId: string, type: NodeType): void;
  setProperty(nodeId: string, key: keyof NodeProperties, value: PropertyValue): void;
  getProperty<T extends PropertyValue = PropertyValue>(nodeId: string, key: keyof NodeProperties): T | undefined;
  getNodeIds(): string[];
  getChildren(nodeId?: string): string[];
  getText(nodeId: string): LoroText;
  insertText(nodeId: string, index: number, value: string, marks?: Record<string, Value>): void;
  replaceText(nodeId: string, start: number, end: number, value: string): void;
  styleText(nodeId: string, start: number, end: number, style: Partial<Record<keyof TextRunStyle, unknown>>): void;
  version(): VersionVector;
  exportUpdates(from?: VersionVector): Uint8Array;
  localOperationCount(): number;
  hasLocalChanges(): boolean;
  exportLocalUpdates(fromCount: number): Uint8Array;
  importRemote(bytes: Uint8Array): void;
  snapshot(): Uint8Array;
  dispose(): void;
  get colorProfile(): DocumentJSON['colorProfile'];
  setColorProfile(profile: DocumentJSON['colorProfile']): void;
  toJSON(): DocumentJSON;
  setSelection(peer: string, selection: Selection): void;
  getSelection(peer: string): Selection | undefined;
  groupStart(): void;
  groupEnd(): void;
  undoLocal(): boolean;
  redoLocal(): boolean;
}
