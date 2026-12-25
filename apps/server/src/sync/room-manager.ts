import { mkdir, open as openFile, readFile, rename, unlink } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { gunzipSync, gzipSync } from 'node:zlib';
import { join as pathJoin } from 'node:path';
import { and, asc, desc, eq, gt, lt, sql } from 'drizzle-orm';
import { CURRENT_SCHEMA_VERSION, DocumentStore, type NodeTree } from '@design-studio/document';
import type { Database } from '../db/index.js';
import { docSnapshots, docUpdates, files, type User } from '../db/schema.js';
import { roleFor, type Role } from '../modules/permissions/index.js';
import { encodeBytes, type ServerMessage } from './protocol.js';

type SocketLike = {
  send(data: string): void;
  close(code?: number, reason?: string): void;
  on(event: string, listener: (...args: any[]) => void): void;
  off?(event: string, listener: (...args: any[]) => void): void;
  readyState?: number;
};
type Client = { socket: SocketLike; user: User; id: string; role: Role; joined: boolean };
type Room = {
  fileId: string;
  doc: DocumentStore;
  clients: Map<SocketLike, Client>;
  /** Updates applied to `doc` that the newest snapshot does not contain. */
  updateCount: number;
  /** Database writes that have started and not finished yet. */
  writes: Set<Promise<unknown>>;
  snapshotTimer?: ReturnType<typeof setTimeout>;
  lastUpdateId: number;
  persisting?: Promise<void>;
};
type RoomLogger = { error: (...args: any[]) => void };

export class RoomManager {
  private readonly rooms = new Map<string, Room>();
  private readonly opening = new Map<string, Promise<Room>>();
  private readonly background = new Set<Promise<void>>();
  constructor(
    private readonly db: Database,
    private readonly dataDir: string,
    private readonly appVersion: string,
    private readonly logger: RoomLogger = { error: () => undefined },
    private readonly snapshotRetentionMs = 24 * 3_600_000,
  ) {}

  async open(fileId: string): Promise<Room> {
    const existing = this.rooms.get(fileId);
    if (existing) return existing;
    const pending = this.opening.get(fileId);
    if (pending) return pending;
    const opening = this.loadRoom(fileId).finally(() => this.opening.delete(fileId));
    this.opening.set(fileId, opening);
    return opening;
  }

  /** Fills a file that has never been edited. Running it again changes nothing. */
  async seedFile(fileId: string, withSample: boolean): Promise<void> {
    const room = await this.open(fileId);
    const page = room.doc.getChildren()[0];
    if (!withSample || !page || room.doc.getNodeIds().length > 1) return;
    room.doc.transact('demo-seed', (current) => {
      const frame = current.createNode('FRAME', page, {
        name: 'Welcome frame',
        bounds: { x: 160, y: 120, width: 520, height: 320 },
        fills: [{ type: 'SOLID', color: { r: 1, g: 1, b: 1, a: 1 } }],
        clipContent: true,
      });
      current.createNode('RECTANGLE', frame, {
        name: 'Blue rectangle',
        bounds: { x: 32, y: 36, width: 190, height: 120 },
        cornerRadius: 12,
        fills: [{ type: 'SOLID', color: { r: 0.16, g: 0.47, b: 0.82, a: 1 } }],
      });
      current.createNode('ELLIPSE', frame, {
        name: 'Purple ellipse',
        bounds: { x: 290, y: 70, width: 150, height: 150 },
        fills: [{ type: 'SOLID', color: { r: 0.63, g: 0.42, b: 0.9, a: 1 } }],
      });
    });
    room.updateCount += 1;
    await this.persistSnapshot(room);
  }

  /** Fills the first page of a file nobody has opened yet. */
  async fillFile(fileId: string, content: readonly NodeTree[]): Promise<void> {
    const room = await this.open(fileId);
    const page = room.doc.getChildren()[0];
    room.doc.transact('fill', (doc) => {
      for (const tree of content) doc.createTree(tree, page);
    });
    room.updateCount += 1;
    await this.persistSnapshot(room);
  }

  private async loadRoom(fileId: string): Promise<Room> {
    const file = (await this.db.select().from(files).where(eq(files.id, fileId)).limit(1))[0];
    if (!file) throw new Error('File not found');
    const snapshots = await this.db
      .select()
      .from(docSnapshots)
      .where(eq(docSnapshots.fileId, fileId))
      .orderBy(desc(docSnapshots.createdAt));
    let doc: DocumentStore | undefined;
    let lastUpdateId = 0;
    for (const snapshot of snapshots) {
      try {
        doc = DocumentStore.fromSnapshot(gunzipSync(await readFile(snapshot.path)));
        lastUpdateId = snapshot.updateId;
        break;
      } catch (error) {
        this.logger.error(
          {
            event: 'snapshot_read_failed',
            fileId,
            path: snapshot.path,
            error: error instanceof Error ? error.message : String(error),
          },
          'Unable to read document snapshot',
        );
      }
    }
    if (!doc && snapshots.length > 0)
      throw new Error(`No readable snapshot exists for file ${fileId}`);
    doc ??= new DocumentStore();
    const updates = await this.db
      .select()
      .from(docUpdates)
      .where(and(eq(docUpdates.fileId, fileId), gt(docUpdates.id, lastUpdateId)))
      .orderBy(asc(docUpdates.id));
    for (const update of updates) {
      doc.importRemote(new Uint8Array(update.bytes));
      lastUpdateId = update.id;
    }
    const normalized = this.normalize(doc);
    if (normalized) {
      // Clients build on these operations, so they must be stored before anyone sees them.
      const inserted = await this.db
        .insert(docUpdates)
        .values({ fileId, clientSeq: 0, bytes: Buffer.from(normalized) })
        .returning({ id: docUpdates.id });
      lastUpdateId = inserted[0]?.id ?? lastUpdateId;
    }
    const room: Room = {
      fileId,
      doc,
      clients: new Map(),
      updateCount: normalized ? 1 : 0,
      writes: new Set(),
      lastUpdateId,
    };
    this.rooms.set(fileId, room);
    return room;
  }

  async join(
    socket: SocketLike,
    user: User,
    fileId: string,
    clientId: string,
    appVersion: string,
    version = '',
    roleOverride?: Role,
  ): Promise<Client> {
    void version;
    if (appVersion !== this.appVersion) {
      this.send(socket, {
        type: 'error',
        code: 'APP_VERSION_MISMATCH',
        message: 'This version is out of date. Reload the page.',
      });
      socket.close(1008, 'app version mismatch');
      throw new Error('app version mismatch');
    }
    const file = (await this.db.select().from(files).where(eq(files.id, fileId)).limit(1))[0];
    if (!file) {
      this.send(socket, { type: 'error', code: 'NOT_FOUND', message: 'This file no longer exists.' });
      socket.close(1008, 'file not found');
      throw new Error('File not found');
    }
    let room = await this.open(fileId);
    // The last person may have left, and the room been released, while we waited.
    while (this.rooms.get(fileId) !== room) room = await this.open(fileId);
    const client: Client = {
      socket,
      user,
      id: clientId,
      role: roleOverride ?? roleFor(user, file) ?? 'viewer',
      joined: true,
    };
    room.clients.set(socket, client);
    this.send(socket, {
      type: 'welcome',
      role: client.role,
      peers: [...room.clients.values()].filter((item) => item !== client).map((item) => item.id),
    });
    // Each browser has its own peer id, so a fresh client version cannot be used as
    // the server's common baseline. Sending the complete update set guarantees a
    // newly joined editor receives the same document before local edits begin.
    const initial = room.doc.exportUpdates();
    if (initial.byteLength > 0) this.send(socket, { type: 'sync', update: encodeBytes(initial) });
    this.broadcast(
      room,
      { type: 'event', event: 'presence_joined', payload: { clientId } },
      socket,
    );
    return client;
  }

  async update(client: Client, clientSeq: number, bytes: Uint8Array): Promise<void> {
    const room = this.roomOf(client);
    if (!room || !client.joined) throw new Error('not joined');
    if (client.role === 'viewer') {
      this.send(client.socket, {
        type: 'error',
        code: 'READ_ONLY',
        message: 'You can only view this file.',
      });
      return;
    }
    // Importing before the insert keeps one promise for snapshots: every stored update id up to
    // `lastUpdateId` is already part of `doc`.
    room.doc.importRemote(bytes);
    room.updateCount += 1;
    const write = this.db
      .insert(docUpdates)
      .values({ fileId: room.fileId, clientSeq, bytes: Buffer.from(bytes) })
      .returning({ id: docUpdates.id });
    const tracked = write.then(
      (rows) => {
        room.lastUpdateId = Math.max(room.lastUpdateId, rows[0]?.id ?? 0);
      },
      (error: unknown) => {
        // Without an ack the client sends the update again after it reconnects.
        client.socket.close(1011, 'update not stored');
        throw error;
      },
    );
    room.writes.add(tracked);
    try {
      await tracked;
    } finally {
      room.writes.delete(tracked);
    }
    this.send(client.socket, { type: 'ack', clientSeq });
    this.broadcast(
      room,
      { type: 'update', clientId: client.id, clientSeq, update: encodeBytes(bytes) },
      client.socket,
    );
    this.scheduleSnapshot(room);
  }

  presence(client: Client, data: string): void {
    const room = this.roomOf(client);
    if (room) this.broadcast(room, { type: 'presence', clientId: client.id, data }, client.socket);
  }

  /** Tells everyone who has the file open about something outside of the document. */
  announce(fileId: string, event: string, payload?: unknown): void {
    const room = this.rooms.get(fileId);
    if (room) this.broadcast(room, { type: 'event', event, payload });
  }

  /** Tells one person in every file that they have open. */
  tell(userId: string, event: string, payload?: unknown): void {
    for (const room of this.rooms.values())
      for (const client of room.clients.values())
        if (client.user.id === userId) this.send(client.socket, { type: 'event', event, payload });
  }

  leave(client: Client): void {
    const room = this.roomOf(client);
    if (!room) return;
    room.clients.delete(client.socket);
    this.broadcast(room, {
      type: 'event',
      event: 'presence_left',
      payload: { clientId: client.id },
    });
    if (room.clients.size === 0) this.runInBackground(this.releaseIfEmpty(room));
  }

  /** Disconnects everyone from a file that has been deleted and forgets its document. */
  async closeFile(fileId: string): Promise<void> {
    await this.opening.get(fileId)?.catch(() => undefined);
    const room = this.rooms.get(fileId);
    if (!room) return;
    this.rooms.delete(fileId);
    room.updateCount = 0;
    if (room.snapshotTimer) clearTimeout(room.snapshotTimer);
    for (const client of room.clients.values()) {
      this.send(client.socket, {
        type: 'error',
        code: 'NOT_FOUND',
        message: 'This file no longer exists.',
      });
      client.socket.close(1008, 'file deleted');
    }
    room.clients.clear();
    await Promise.allSettled([...room.writes, room.persisting]);
    room.doc.dispose();
  }

  /** Disconnects a person whose sessions were revoked. A still valid session reconnects by itself. */
  closeUser(userId: string): void {
    for (const room of this.rooms.values())
      for (const client of [...room.clients.values()])
        if (client.user.id === userId) {
          client.socket.close(1008, 'session revoked');
          this.leave(client);
        }
  }

  /** Resolves when no room is being saved or released. */
  async idle(): Promise<void> {
    while (this.background.size > 0) await Promise.allSettled([...this.background]);
  }

  async close(): Promise<void> {
    await this.idle();
    for (const room of [...this.rooms.values()]) {
      room.clients.clear();
      await this.releaseIfEmpty(room);
    }
  }

  private roomOf(client: Client): Room | undefined {
    for (const room of this.rooms.values())
      if (room.clients.get(client.socket) === client) return room;
    return undefined;
  }

  private async releaseIfEmpty(room: Room): Promise<void> {
    if (room.snapshotTimer) clearTimeout(room.snapshotTimer);
    room.snapshotTimer = undefined;
    await Promise.allSettled([...room.writes]);
    // A failed snapshot is only logged: the update rows it would have replaced are still stored.
    if (room.updateCount > 0) await this.persistSnapshot(room);
    if (room.clients.size > 0 || this.rooms.get(room.fileId) !== room) return;
    this.rooms.delete(room.fileId);
    room.doc.dispose();
  }

  private runInBackground(task: Promise<void>): void {
    const tracked = task.finally(() => this.background.delete(tracked));
    this.background.add(tracked);
  }

  /** Brings a stored document up to date and returns the operations that did it, if any. */
  private normalize(doc: DocumentStore): Uint8Array | undefined {
    const before = doc.version();
    const version = Number(doc.doc.getMap('meta').get('schemaVersion') ?? 0);
    const roots = doc.getChildren();
    const hasPage = roots.some((id) => doc.getNode(id, false)?.type === 'PAGE');
    if (version >= CURRENT_SCHEMA_VERSION && hasPage) return undefined;
    doc.transact('server-migration', (store) => {
      if (version < CURRENT_SCHEMA_VERSION)
        store.doc.getMap('meta').set('schemaVersion', CURRENT_SCHEMA_VERSION);
      if (hasPage) return;
      const page = store.createNode('PAGE', undefined, { name: 'Page 1' });
      for (const id of roots) store.moveNode(id, page);
    });
    return doc.exportUpdates(before);
  }
  private scheduleSnapshot(room: Room): void {
    if (room.updateCount >= 500) {
      this.runInBackground(this.persistSnapshot(room));
      return;
    }
    if (!room.snapshotTimer)
      room.snapshotTimer = setTimeout(() => {
        room.snapshotTimer = undefined;
        this.runInBackground(this.persistSnapshot(room));
      }, 60_000);
  }
  /** Never rejects: a snapshot is an optimisation over the stored updates. */
  private async persistSnapshot(room: Room): Promise<void> {
    if (room.persisting) await room.persisting;
    if (room.persisting) return room.persisting;
    room.persisting = this.writeSnapshot(room)
      .catch((error: unknown) => {
        this.logger.error(
          {
            event: 'snapshot_write_failed',
            fileId: room.fileId,
            error: error instanceof Error ? error.message : String(error),
          },
          'Unable to save document snapshot',
        );
      })
      .finally(() => {
        room.persisting = undefined;
      });
    return room.persisting;
  }
  private async writeSnapshot(room: Room): Promise<void> {
    if (room.updateCount === 0) return;
    // Read together, before the first await: edits that arrive later belong to the next snapshot.
    const snapshot = gzipSync(room.doc.snapshot());
    const updateId = room.lastUpdateId;
    const covered = room.updateCount;
    const dir = pathJoin(this.dataDir, 'snapshots', room.fileId);
    await mkdir(dir, { recursive: true });
    const path = pathJoin(dir, `${Date.now()}-${randomUUID()}.loro.gz`);
    const tempPath = `${path}.tmp`;
    const handle = await openFile(tempPath, 'w');
    try {
      await handle.write(snapshot);
      await handle.sync();
    } finally {
      await handle.close();
    }
    await rename(tempPath, path);
    await this.db
      .insert(docSnapshots)
      .values({ fileId: room.fileId, path, updateId });
    await this.cleanupSnapshots(room.fileId, path);
    const retained = await this.db
      .select({ updateId: docSnapshots.updateId })
      .from(docSnapshots)
      .where(eq(docSnapshots.fileId, room.fileId))
      .orderBy(asc(docSnapshots.updateId))
      .limit(1);
    const oldestRetainedUpdateId = retained[0]?.updateId;
    if (typeof oldestRetainedUpdateId === 'number' && oldestRetainedUpdateId > 0)
      await this.db
        .delete(docUpdates)
        .where(
          and(
            eq(docUpdates.fileId, room.fileId),
            sql`${docUpdates.id} <= ${oldestRetainedUpdateId}`,
          ),
        );
    await this.db.update(files).set({ updatedAt: new Date() }).where(eq(files.id, room.fileId));
    room.updateCount = Math.max(0, room.updateCount - covered);
  }
  private async cleanupSnapshots(fileId: string, currentPath: string): Promise<void> {
    const cutoff = new Date(Date.now() - this.snapshotRetentionMs);
    const old = await this.db
      .select()
      .from(docSnapshots)
      .where(and(eq(docSnapshots.fileId, fileId), lt(docSnapshots.createdAt, cutoff)));
    for (const snapshot of old) {
      if (snapshot.path === currentPath) continue;
      try {
        await unlink(snapshot.path);
      } catch {
        /* already absent */
      }
      await this.db.delete(docSnapshots).where(eq(docSnapshots.id, snapshot.id));
    }
  }
  private send(socket: SocketLike, message: ServerMessage): void {
    if (socket.readyState === undefined || socket.readyState === 1)
      socket.send(JSON.stringify(message));
  }
  private broadcast(room: Room, message: ServerMessage, except?: SocketLike): void {
    for (const client of room.clients.values())
      if (client.socket !== except) this.send(client.socket, message);
  }
}

export type { Client as RoomClient };
