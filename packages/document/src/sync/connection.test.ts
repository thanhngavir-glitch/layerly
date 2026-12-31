import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DocumentStore } from '../store.js';
import { DocumentSyncClient, type SyncClientOptions, type SyncStatus } from './client.js';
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

  describe('when the page goes away', () => {
    let kept: Uint8Array[];
    const unsent = {
      read: () => kept,
      write: (updates: readonly Uint8Array[]) => void (kept = [...updates]),
    };
    /** Another page with the same file. What `draw` does happens there from now on. */
    const open = (onFatal?: SyncClientOptions['onFatal']) => {
      store = DocumentStore.replica();
      const socket = new FakeSocket();
      client = new DocumentSyncClient(store, {
        ...{ url: 'ws://test/sync', fileId: 'file', appVersion: '0.1.0', unsent },
        ...{ socketFactory: () => socket, onStatus: (status) => statuses.push(status) },
        ...(onFatal && { onFatal }),
      });
      client.start();
      return socket;
    };
    const names = (of: DocumentStore) => of.toJSON().nodes.map(({ properties }) => properties.name);
    beforeEach(() => {
      client.stop();
      store.dispose();
      kept = [];
    });

    it('sends a change at once that was still waiting', () => {
      const socket = open();
      socket.accept(content);
      draw('late');
      expect(socket.updates()).toHaveLength(0);
      client.leave();
      expect(socket.updates()).toHaveLength(1);
    });

    it('shows and sends a change on the next page that did not arrive', () => {
      open().accept(content);
      draw('late');
      client.leave();
      const next = open();
      // It may be reloaded again before it has a connection.
      client.leave();
      expect(kept).toHaveLength(1);
      statuses = [];
      next.accept(content);
      expect(names(store)).toContain('late');
      expect(statuses).toEqual(['saving']);
      for (const { update } of next.updates()) content.importRemote(decodeBytes(update));
      expect(names(content)).toContain('late');
      next.ackAll();
      expect(statuses).toEqual(['saving', 'saved']);
      expect(kept).toEqual([]);
    });

    it('has nothing to send for somebody who may only look by now', () => {
      open().accept(content);
      draw('late');
      client.leave();
      const next = open();
      next.readyState = 1;
      next.receive({ type: 'welcome', role: 'viewer', peers: [] });
      next.deliver('sync', content);
      expect(next.updates()).toHaveLength(0);
      expect(names(store)).not.toContain('late');
      expect(client.hasUnsavedChanges).toBe(false);
      expect(kept).toEqual([]);
    });

    it('keeps nothing for a file that is gone', () => {
      open().accept(content);
      draw('late');
      client.leave();
      open().receive({ type: 'error', code: 'NOT_FOUND', message: 'gone' });
      expect(kept).toEqual([]);
    });

    it('keeps what was not confirmed when the file becomes private, until it is public again', () => {
      const fates: string[] = [];
      const socket = open((_reason, unsent) => fates.push(unsent));
      socket.accept(content);
      draw('confirmed');
      vi.advanceTimersByTime(100);
      for (const { update } of socket.updates()) content.importRemote(decodeBytes(update));
      socket.ackAll();
      draw('late');
      socket.receive({ type: 'error', code: 'NOT_FOUND', message: 'gone' });
      expect(fates).toEqual(['kept']);
      expect(kept).toHaveLength(1);
      const next = open();
      next.accept(content);
      for (const { update } of next.updates()) content.importRemote(decodeBytes(update));
      expect(names(content)).toContain('late');
      next.ackAll();
      expect(kept).toEqual([]);
    });

    it('says when a change is lost because there is no room to keep it', () => {
      const fates: string[] = [];
      const write = vi.spyOn(unsent, 'write').mockImplementation(() => undefined);
      const socket = open((_reason, fate) => fates.push(fate));
      socket.accept(content);
      draw('late');
      socket.receive({ type: 'error', code: 'NOT_FOUND', message: 'gone' });
      expect(fates).toEqual(['lost']);
      write.mockRestore();
    });

    it('has nothing to report when everything was confirmed', () => {
      const fates: string[] = [];
      const socket = open((_reason, fate) => fates.push(fate));
      socket.accept(content);
      socket.receive({ type: 'error', code: 'NOT_FOUND', message: 'gone' });
      expect(fates).toEqual(['none']);
    });
  });
});
