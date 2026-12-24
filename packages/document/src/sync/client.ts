import type { DocumentStore } from '../store.js';
import { decodeBytes, encodeBytes, encodeVersion, type ServerMessage } from './codec.js';

type SocketLike = { readyState: number; send(data: string): void; close(): void; onopen: (() => void) | null; onmessage: ((event: { data: string }) => void) | null; onclose: (() => void) | null; onerror: (() => void) | null };
type SocketFactory = (url: string) => SocketLike;

export type SyncClientOptions = { url: string; fileId: string; appVersion: string; socketFactory?: SocketFactory; maxBackoffMs?: number; onPresence?: (clientId: string, data: Uint8Array) => void; onEvent?: (event: string, payload: unknown) => void; onRole?: (role: 'editor' | 'viewer') => void };
export class DocumentSyncClient {
  private socket?: SocketLike;
  private unsubscribe?: () => void;
  private timer?: ReturnType<typeof setTimeout>;
  private reconnectTimer?: ReturnType<typeof setTimeout>;
  private backoffMs = 100;
  private welcomed = false;
  private nextSeq = 1;
  private readonly pending = new Map<number, Uint8Array>();
  private lastVersion;
  private stopped = true;
  constructor(private readonly store: DocumentStore, private readonly options: SyncClientOptions) { this.lastVersion = store.version(); }
  start(): void { if (!this.stopped) return; this.stopped = false; this.unsubscribe = this.store.onChange(event => { if (event.origin !== 'remote' && event.origin !== 'snapshot') this.scheduleFlush(); }); this.connect(); }
  stop(): void { this.stopped = true; if (this.timer) clearTimeout(this.timer); if (this.reconnectTimer) clearTimeout(this.reconnectTimer); this.unsubscribe?.(); this.socket?.close(); this.socket = undefined; }
  sendPresence(data: Uint8Array): void { if (this.socket?.readyState === 1 && this.welcomed) this.socket.send(JSON.stringify({ type: 'presence', data: encodeBytes(data) })); }
  private connect(): void { if (this.stopped) return; const factory = this.options.socketFactory ?? (url => new WebSocket(url) as unknown as SocketLike); const socket = factory(this.options.url); this.socket = socket; this.welcomed = false; socket.onopen = () => { this.backoffMs = 100; socket.send(JSON.stringify({ type: 'join', fileId: this.options.fileId, version: encodeVersion(this.store.version()), appVersion: this.options.appVersion })); }; socket.onmessage = event => this.handleMessage(JSON.parse(event.data) as ServerMessage); socket.onclose = () => { this.welcomed = false; if (!this.stopped) this.scheduleReconnect(); }; socket.onerror = () => { socket.close(); }; }
  private handleMessage(message: ServerMessage): void { if (message.type === 'welcome') { this.welcomed = true; this.options.onRole?.(message.role); for (const [clientSeq, bytes] of this.pending) this.sendUpdate(clientSeq, bytes); this.scheduleFlush(); } else if (message.type === 'sync' || message.type === 'update') this.store.importRemote(decodeBytes(message.update)); else if (message.type === 'ack') this.pending.delete(message.clientSeq); else if (message.type === 'presence') this.options.onPresence?.(message.clientId, decodeBytes(message.data)); else if (message.type === 'event') this.options.onEvent?.(message.event, message.payload); }
  private scheduleFlush(): void { if (this.timer || this.stopped) return; this.timer = setTimeout(() => { this.timer = undefined; this.flush(); }, 33); }
  private flush(): void { if (this.stopped) return; const bytes = this.store.exportUpdates(this.lastVersion); this.lastVersion = this.store.version(); if (bytes.byteLength === 0) return; const clientSeq = this.nextSeq++; this.pending.set(clientSeq, bytes); if (this.socket?.readyState === 1 && this.welcomed) this.sendUpdate(clientSeq, bytes); }
  private sendUpdate(clientSeq: number, bytes: Uint8Array): void { this.socket?.send(JSON.stringify({ type: 'update', clientSeq, update: encodeBytes(bytes) })); }
  private scheduleReconnect(): void { if (this.reconnectTimer || this.stopped) return; const delay = this.backoffMs; this.backoffMs = Math.min(this.backoffMs * 2, this.options.maxBackoffMs ?? 5000); this.reconnectTimer = setTimeout(() => { this.reconnectTimer = undefined; this.connect(); }, delay); }
}
