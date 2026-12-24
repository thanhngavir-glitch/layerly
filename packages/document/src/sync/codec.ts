import { VersionVector } from 'loro-crdt/nodejs/index.js';

export type JoinMessage = { type: 'join'; fileId: string; version: string; appVersion: string };
export type ClientMessage = JoinMessage | { type: 'update'; clientSeq: number; update: string } | { type: 'presence'; data: string } | { type: 'ping' };
export type ServerMessage = { type: 'welcome'; role: 'editor' | 'viewer'; peers: string[] } | { type: 'sync'; update: string } | { type: 'ack'; clientSeq: number } | { type: 'pong' } | { type: 'update'; clientId: string; clientSeq: number; update: string } | { type: 'presence'; clientId: string; data: string } | { type: 'event'; event: string; payload?: unknown } | { type: 'error'; code: string; message: string };
export function encodeBytes(bytes: Uint8Array): string { let binary = ''; for (const byte of bytes) binary += String.fromCharCode(byte); return btoa(binary); }
export function decodeBytes(value: string): Uint8Array { const binary = atob(value); const result = new Uint8Array(binary.length); for (let index = 0; index < binary.length; index += 1) result[index] = binary.charCodeAt(index); return result; }
export function encodeVersion(version: { encode(): Uint8Array }): string { return encodeBytes(version.encode()); }
export function decodeVersion(value: string): VersionVector { return VersionVector.decode(decodeBytes(value)); }
