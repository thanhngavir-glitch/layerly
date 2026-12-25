import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DocumentStore } from '../store.js';
import { DocumentSyncClient, type SyncStatus } from './client.js';
import { decodeBytes } from './codec.js';

class FakeSocket {
  readyState = 0;
  readonly sent: any[] = [];
  closed = false;
  onopen: (() => void) | null = null;
  onmessage: ((event: { data: string }) => void) | null = null;
  onclose: ((event?: { code?: number; reason?: string }) => void) | null = null;
  onerror: (() => void) | null = null;
  send(data: string): void {
    this.sent.push(JSON.parse(data));
  }
  close(): void {
    this.closed = true;
  }
  receive(message: object): void {
    this.onmessage?.({ data: JSON.stringify(message) });
  }
  welcome(): void {
    this.readyState = 1;
    this.onopen?.();
    this.receive({ type: 'welcome', role: 'editor', peers: [] });
  }
  accept(content = new DocumentStore()): void {
    this.welcome();
    this.deliver('sync', content);
  }
  deliver(type: 'sync' | 'update', content: DocumentStore): void {
    const update = Buffer.from(content.exportUpdates()).toString('base64');
    this.receive({ type, update });
  }
  updates(): { clientSeq: number; update: string }[] {
    return this.sent.filter((message) => message.type === 'update');
  }
  ackAll(): void {
    for (const { clientSeq } of this.updates()) this.receive({ type: 'ack', clientSeq });
  }
}

describe('sync connection', () => {
  let store: DocumentStore;
  let content: DocumentStore;
  let sockets: FakeSocket[];
  let statuses: SyncStatus[];
  let fatal: string[];
  let client: DocumentSyncClient;
  const last = () => sockets[sockets.length - 1]!;
  const draw = (name: string) =>
    store.transact('draw', (current) => {
      current.createNode('RECTANGLE', undefined, { name });
    });

  beforeEach(() => {
    vi.useFakeTimers();
    store = DocumentStore.replica();
    sockets = [];
    statuses = [];
    fatal = [];
    client = new DocumentSyncClient(store, {
      url: 'ws://test/sync',
      fileId: 'file',
      appVersion: '0.1.0',
      socketFactory: () => {
        const socket = new FakeSocket();
        sockets.push(socket);
        return socket;
      },
      onStatus: (status) => statuses.push(status),
      onFatal: (reason) => fatal.push(reason),
    });
    client.start();
    content = new DocumentStore();
    last().accept(content);
  });
  afterEach(() => {
    client.stop();
    store.dispose();
    vi.useRealTimers();
  });

  it('reports saved only after the server acknowledged every update', () => {
    expect(statuses.at(-1)).toBe('saved');
    draw('one');
    vi.advanceTimersByTime(100);
    expect(statuses.at(-1)).toBe('saving');
    last().ackAll();
    expect(statuses.at(-1)).toBe('saved');
  });

  it('has nothing to save when somebody else changes the file', () => {
    content.transact('seed', (current) => {
      current.createNode('FRAME', undefined, { name: 'remote-frame' });
    });
    last().deliver('update', content);
    vi.advanceTimersByTime(100);
    expect(statuses).toEqual(['saved']);
    expect(last().updates()).toHaveLength(0);
  });

  it('is not ready before the content of the file has arrived', () => {
    last().onclose?.();
    vi.advanceTimersByTime(200);
    last().welcome();
    expect(statuses.at(-1)).toBe('offline');
    last().accept();
    expect(statuses.at(-1)).toBe('saved');
  });

  it('sends each local change once and never echoes remote changes', () => {
    const remote = content;
    remote.transact('seed', (current) => {
      current.createNode('FRAME', undefined, { name: 'remote-frame' });
    });
    last().deliver('update', remote);
    draw('one');
    vi.advanceTimersByTime(100);
    draw('two');
    vi.advanceTimersByTime(100);
    const [first, second] = last().updates();
    const mirror = new DocumentStore();
    mirror.importRemote(remote.exportUpdates());
    mirror.importRemote(decodeBytes(first!.update));
    mirror.importRemote(decodeBytes(second!.update));
    expect(mirror.toJSON().nodes).toHaveLength(3);
    const onlyLocal = new DocumentStore();
    onlyLocal.importRemote(decodeBytes(first!.update));
    onlyLocal.importRemote(decodeBytes(second!.update));
    const names = onlyLocal.toJSON().nodes.map((node: { properties: { name: string } }) => node.properties.name);
    expect(names).not.toContain('remote-frame');
    const onlySecond = new DocumentStore();
    onlySecond.importRemote(decodeBytes(second!.update));
    expect(onlySecond.toJSON().nodes).toHaveLength(0);
  });

  it('goes offline when the network drops, then resends unacknowledged work', () => {
    client.networkOffline();
    expect(statuses.at(-1)).toBe('offline');
    draw('offline');
    vi.advanceTimersByTime(1000);
    expect(statuses.at(-1)).toBe('offline');
    client.networkOnline();
    last().accept();
    vi.advanceTimersByTime(100);
    expect(last().updates()).toHaveLength(1);
    expect(statuses.at(-1)).toBe('saving');
    last().ackAll();
    expect(statuses.at(-1)).toBe('saved');
  });

  it('notices a silent connection through missing heartbeat replies', () => {
    vi.advanceTimersByTime(3000);
    expect(last().sent.some((message) => message.type === 'ping')).toBe(true);
    last().receive({ type: 'pong' });
    vi.advanceTimersByTime(2000);
    expect(statuses.at(-1)).toBe('saved');
    vi.advanceTimersByTime(6000);
    expect(statuses).toContain('offline');
    expect(sockets.length).toBeGreaterThan(1);
  });

  it('stops reconnecting to a file that no longer exists', () => {
    last().receive({ type: 'error', code: 'NOT_FOUND', message: 'gone' });
    last().onclose?.({ code: 1008, reason: 'file deleted' });
    vi.advanceTimersByTime(20_000);
    expect(fatal).toEqual(['not-found']);
    expect(sockets).toHaveLength(1);
  });

  it('stops when the session is no longer valid', () => {
    last().onclose?.({ code: 1008, reason: 'unauthorized' });
    vi.advanceTimersByTime(20_000);
    expect(fatal).toEqual(['unauthorized']);
    expect(sockets).toHaveLength(1);
  });
});
