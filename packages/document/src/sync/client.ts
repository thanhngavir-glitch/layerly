import type { DocumentStore } from '../store.js';
import { decodeBytes, encodeBytes, encodeVersion, type ServerMessage } from './codec.js';

type SocketLike = {
  readyState: number;
  send(data: string): void;
  close(): void;
  onopen: (() => void) | null;
  onmessage: ((event: { data: string }) => void) | null;
  onclose: ((event?: { code?: number; reason?: string }) => void) | null;
  onerror: (() => void) | null;
};
type SocketFactory = (url: string) => SocketLike;

/** `saved` means the server has stored every local change. */
export type SyncStatus = 'connecting' | 'offline' | 'saving' | 'saved';
export type SyncFailure = 'not-found' | 'unauthorized';
/** What became of changes that the server had not confirmed when the connection ended for good. */
export type UnsentFate = 'none' | 'kept' | 'lost';

/** Where changes wait that the server had not confirmed when their page went away. */
export type UnsentChanges = {
  read(): Uint8Array[];
  write(updates: readonly Uint8Array[]): void;
};

export type SyncClientOptions = {
  url: string;
  fileId: string;
  appVersion: string;
  socketFactory?: SocketFactory;
  maxBackoffMs?: number;
  unsent?: UnsentChanges;
  onPresence?: (clientId: string, data: Uint8Array) => void;
  onEvent?: (event: string, payload: unknown) => void;
  onRole?: (role: 'editor' | 'viewer') => void;
  onStatus?: (status: SyncStatus) => void;
  /** The connection cannot recover by itself. */
  onFatal?: (reason: SyncFailure, unsent: UnsentFate) => void;
};

const FLUSH_DELAY_MS = 25;
const FIRST_BACKOFF_MS = 100;
const HEARTBEAT_MS = 2500;
const SILENCE_LIMIT_MS = 5000;

export class DocumentSyncClient {
  private socket?: SocketLike;
  private unsubscribe?: () => void;
  private flushTimer?: ReturnType<typeof setTimeout>;
  private reconnectTimer?: ReturnType<typeof setTimeout>;
  private heartbeatTimer?: ReturnType<typeof setInterval>;
  private backoffMs = FIRST_BACKOFF_MS;
  private welcomed = false;
  /** Whether the content of the file has arrived. Right after the welcome it is still missing. */
  private hasContent = false;
  /** Whether the content has arrived once since the page was opened. */
  private wasOpen = false;
  private nextSeq = 1;
  private readonly pending = new Map<number, Uint8Array>();
  private stopped = true;
  private networkDown = false;
  private flushedOperations = 0;
  private lastHeardAt = 0;
  private status: SyncStatus = 'connecting';

  constructor(
    private readonly store: DocumentStore,
    private readonly options: SyncClientOptions,
  ) {}

  start(): void {
    if (!this.stopped) return;
    this.stopped = false;
    for (const bytes of this.options.unsent?.read() ?? []) this.pending.set(this.nextSeq++, bytes);
    this.unsubscribe = this.store.onChange((event) => {
      if (event.origin !== 'remote' && event.origin !== 'snapshot') this.scheduleFlush();
    });
    this.heartbeatTimer = setInterval(() => this.heartbeat(), HEARTBEAT_MS);
    this.connect();
  }

  stop(): void {
    if (this.stopped) return;
    this.flush();
    this.stopped = true;
    clearTimeout(this.flushTimer);
    clearTimeout(this.reconnectTimer);
    clearInterval(this.heartbeatTimer);
    this.unsubscribe?.();
    this.dropSocket();
  }

  /** Whether closing now would lose changes the server does not have yet. */
  get hasUnsavedChanges(): boolean {
    return this.pending.size > 0 || this.store.localOperationCount() > this.flushedOperations;
  }

  sendPresence(data: Uint8Array): void {
    if (this.canSend())
      this.socket!.send(JSON.stringify({ type: 'presence', data: encodeBytes(data) }));
  }

  /** Call when the environment reports that the network is gone. */
  networkOffline(): void {
    this.networkDown = true;
    this.connectionLost();
  }

  /** Call when the environment reports that the network is back. */
  networkOnline(): void {
    this.networkDown = false;
    this.backoffMs = FIRST_BACKOFF_MS;
    if (this.stopped || this.welcomed) return;
    clearTimeout(this.reconnectTimer);
    this.reconnectTimer = undefined;
    this.connect();
  }

  private connect(): void {
    if (this.stopped || this.networkDown) return;
    this.dropSocket();
    const factory =
      this.options.socketFactory ?? ((url) => new WebSocket(url) as unknown as SocketLike);
    const socket = factory(this.options.url);
    this.socket = socket;
    this.lastHeardAt = Date.now();
    socket.onopen = () =>
      socket.send(
        JSON.stringify({
          type: 'join',
          fileId: this.options.fileId,
          version: encodeVersion(this.store.version()),
          appVersion: this.options.appVersion,
        }),
      );
    socket.onmessage = (event) => {
      this.lastHeardAt = Date.now();
      this.handleMessage(JSON.parse(event.data) as ServerMessage);
    };
    socket.onclose = (event) => {
      if (event?.code === 1008 && event.reason === 'unauthorized') this.fail('unauthorized');
      else this.connectionLost();
    };
    socket.onerror = () => this.connectionLost();
  }

  private handleMessage(message: ServerMessage): void {
    switch (message.type) {
      case 'welcome':
        this.welcomed = true;
        this.backoffMs = FIRST_BACKOFF_MS;
        this.options.onRole?.(message.role);
        // Nothing of a viewer is ever confirmed.
        if (message.role === 'viewer') this.forgetUnsent();
        for (const [clientSeq, bytes] of this.pending) this.sendUpdate(clientSeq, bytes);
        this.flush();
        break;
      case 'sync':
        this.store.importRemote(decodeBytes(message.update));
        // Those of the page before are not part of this document yet. All others change nothing.
        for (const bytes of this.pending.values()) this.store.importRemote(bytes);
        this.hasContent = true;
        this.wasOpen = true;
        this.reportStatus();
        break;
      case 'update':
        this.store.importRemote(decodeBytes(message.update));
        break;
      case 'ack':
        this.pending.delete(message.clientSeq);
        if (this.pending.size === 0) this.options.unsent?.write([]);
        this.reportStatus();
        break;
      case 'presence':
        this.options.onPresence?.(message.clientId, decodeBytes(message.data));
        break;
      case 'event':
        this.options.onEvent?.(message.event, message.payload);
        break;
      case 'error':
        if (message.code === 'NOT_FOUND') this.fail('not-found');
        break;
      case 'pong':
        break;
    }
  }

  private scheduleFlush(): void {
    if (this.flushTimer || this.stopped) return;
    this.flushTimer = setTimeout(() => this.flush(), FLUSH_DELAY_MS);
    this.reportStatus();
  }

  /**
   * Call when the page is about to go. Sends what is waiting, and keeps what is not confirmed for
   * the next page, because the connection may close before everything has left.
   */
  leave(): void {
    this.flush();
    this.options.unsent?.write([...this.pending.values()]);
  }

  /** Sends pending changes now. */
  flush(): void {
    clearTimeout(this.flushTimer);
    this.flushTimer = undefined;
    if (this.stopped) return;
    const operations = this.store.localOperationCount();
    if (operations > this.flushedOperations) {
      const bytes = this.store.exportLocalUpdates(this.flushedOperations);
      this.flushedOperations = operations;
      const clientSeq = this.nextSeq++;
      this.pending.set(clientSeq, bytes);
      if (this.canSend()) this.sendUpdate(clientSeq, bytes);
    }
    this.reportStatus();
  }

  private sendUpdate(clientSeq: number, bytes: Uint8Array): void {
    this.socket?.send(
      JSON.stringify({ type: 'update', clientSeq, update: encodeBytes(bytes) }),
    );
  }

  private canSend(): boolean {
    return this.welcomed && this.socket?.readyState === 1;
  }

  private heartbeat(): void {
    if (!this.socket) return;
    if (Date.now() - this.lastHeardAt >= SILENCE_LIMIT_MS) this.connectionLost();
    else if (this.canSend()) this.socket.send(JSON.stringify({ type: 'ping' }));
  }

  /** Closing can take a long time on a dead network, so stop listening first. */
  private dropSocket(): void {
    const socket = this.socket;
    this.socket = undefined;
    this.welcomed = false;
    this.hasContent = false;
    if (!socket) return;
    socket.onopen = socket.onmessage = socket.onclose = socket.onerror = null;
    socket.close();
  }

  private connectionLost(): void {
    this.dropSocket();
    if (this.stopped) return;
    this.setStatus('offline');
    if (this.reconnectTimer || this.networkDown) return;
    const delay = this.backoffMs;
    this.backoffMs = Math.min(this.backoffMs * 2, this.options.maxBackoffMs ?? 3000);
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = undefined;
      this.connect();
    }, delay);
  }

  private keepUnsent(): UnsentFate {
    if (this.pending.size === 0) return 'none';
    const { unsent } = this.options;
    unsent?.write([...this.pending.values()]);
    return unsent && unsent.read().length >= this.pending.size ? 'kept' : 'lost';
  }

  private forgetUnsent(): void {
    this.pending.clear();
    this.options.unsent?.write([]);
  }

  private fail(reason: SyncFailure): void {
    this.stop();
    // Nobody says whether the file is gone or became private. In a private one these changes still
    // have a place, once it can be opened again. A page that never got in has none to keep.
    if (reason === 'not-found' && !this.wasOpen) this.forgetUnsent();
    this.options.onFatal?.(reason, this.keepUnsent());
  }

  private reportStatus(): void {
    if (!this.hasContent) return;
    this.setStatus(this.pending.size > 0 || this.flushTimer ? 'saving' : 'saved');
  }

  private setStatus(status: SyncStatus): void {
    if (this.status === status) return;
    this.status = status;
    this.options.onStatus?.(status);
  }
}
