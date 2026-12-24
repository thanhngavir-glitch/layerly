import { z } from 'zod';
export const syncMessageSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('join'), fileId: z.string().uuid(), version: z.string().default(''), appVersion: z.string().min(1).max(100) }),
  z.object({ type: z.literal('update'), clientSeq: z.number().int().nonnegative(), update: z.string().min(1) }),
  z.object({ type: z.literal('presence'), data: z.string() }),
  z.object({ type: z.literal('ping') }),
]);
export type SyncMessage = z.infer<typeof syncMessageSchema>;
export type ServerMessage =
  | { type: 'welcome'; role: 'editor' | 'viewer'; peers: string[] }
  | { type: 'sync'; update: string }
  | { type: 'ack'; clientSeq: number }
  | { type: 'pong' }
  | { type: 'update'; clientId: string; update: string; clientSeq: number }
  | { type: 'presence'; clientId: string; data: string }
  | { type: 'event'; event: string; payload?: unknown }
  | { type: 'error'; code: string; message: string };
export function encodeBytes(bytes: Uint8Array): string { return Buffer.from(bytes).toString('base64'); }
export function decodeBytes(value: string): Uint8Array { return new Uint8Array(Buffer.from(value, 'base64')); }
