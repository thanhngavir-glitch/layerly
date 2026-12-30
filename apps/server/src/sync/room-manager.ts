import { randomUUID } from 'node:crypto';
import { gunzipSync, gzipSync } from 'node:zlib';
import { and, asc, desc, eq, gt, lt, sql } from 'drizzle-orm';
import { CURRENT_SCHEMA_VERSION, DocumentStore, type NodeTree } from '@design-studio/document';
import type { Database } from '../db/index.js';
import { docSnapshots, docUpdates, files, type FileRecord, type User } from '../db/schema.js';
import { fileRoleFor, type Role } from '../modules/permissions/index.js';
import { readAll, StorageError, type ObjectStorage } from '../storage/index.js';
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
  /** How often in a row the storage did not take a snapshot. */
  failures: number;
};
type RoomLogger = { error: (...args: any[]) => void };

const SNAPSHOT_AFTER_UPDATES = 500;
const SNAPSHOT_AFTER_MS = 60_000;
const FIRST_RETRY_MS = 2000;
/** Stopping the server must not depend on the storage. Everything is in the database as well. */
const CLOSE_LIMIT_MS = 6000;

/**
 * Where a snapshot is in the storage. The database remembers a place in the data folder or in a
 * bucket. This finds the same snapshot after the files have moved from one to the other.
 */
export function snapshotKey(address: string): string | undefined {
  return /(?:^|\/)(snapshots\/[\w-]+\/[\w.-]+)$/.exec(address)?.[1];
}

export class RoomManager {
  private readonly rooms = new Map<string, Room>();
  private readonly opening = new Map<string, Promise<Room>>();
  private readonly background = new Set<Promise<void>>();
  private isClosing = false;
  /** Grows whenever somebody decides anew who may open a file. */
  private accessChanges = 0;

  constructor(
    private readonly db: Database,
    private readonly storage: ObjectStorage,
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
    await this.fill(room, 'demo-seed', (current) => {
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
  }

  /** Fills the first page of a file nobody has opened yet. */
  async fillFile(fileId: string, content: readonly NodeTree[]): Promise<void> {
    const room = await this.open(fileId);
    const page = room.doc.getChildren()[0];
    await this.fill(room, 'fill', (doc) => {
      for (const tree of content) doc.createTree(tree, page);
    });
  }

  /** Gives a file that nobody has opened yet the whole document of another one. */
  async copyFile(from: string, to: string): Promise<void> {
    const bytes = Buffer.from(await this.read(from, (doc) => doc.exportUpdates()));
    await this.db.insert(docUpdates).values({ fileId: to, clientSeq: 0, bytes });
  }

  /** Whether somebody is looking at a file right now. */
  isInUse(fileId: string): boolean {
    return (this.rooms.get(fileId)?.clients.size ?? 0) > 0;
  }

  /** Looks at a document as it is at this moment. `look` must not wait for anything. */
  async read<T>(fileId: string, look: (doc: DocumentStore) => T): Promise<T> {
    const room = await this.enter(fileId);
    const result = look(room.doc);
    if (room.clients.size === 0) this.runInBackground(this.releaseIfEmpty(room));
    return result;
  }

  /**
   * Changes a document for everybody. Nothing happens when `change` returns nothing. `store` saves
   * what belongs to the change, and either both are stored or none of them.
   */
  async change<T>(
    fileId: string,
    origin: string,
    change: (doc: DocumentStore) => T | undefined,
    store: (tx: Pick<Database, 'insert' | 'update'>, result: T) => Promise<unknown>,
  ): Promise<T | undefined> {
    const room = await this.enter(fileId);
    const before = room.doc.version();
    let result: T | undefined;
    room.doc.transact(origin, (doc) => (result = change(doc)));
    if (result !== undefined) {
      const done = result;
      const bytes = room.doc.exportUpdates(before);
      room.updateCount += 1;
      const write = this.db.transaction(async (tx) => {
        const [stored] = await tx
          .insert(docUpdates)
          .values({ fileId, clientSeq: 0, bytes: Buffer.from(bytes) })
          .returning({ id: docUpdates.id });
        await store(tx, done);
        return stored!.id;
      });
      room.writes.add(write);
      try {
        const id = await write;
        room.lastUpdateId = Math.max(room.lastUpdateId, id);
      } catch (error) {
        // The document here has something that is not stored, so it is read again.
        this.forget(room, (client) => client.socket.close(1011, 'update not stored'));
        throw error;
      } finally {
        room.writes.delete(write);
      }
      const update = encodeBytes(bytes);
      this.broadcast(room, { type: 'update', clientId: 'server', clientSeq: 0, update });
      this.scheduleSnapshot(room);
    }
    if (room.clients.size === 0) this.runInBackground(this.releaseIfEmpty(room));
    return result;
  }

  /** The room may be released while somebody waits for it. */
  private async enter(fileId: string): Promise<Room> {
    let room = await this.open(fileId);
    while (this.rooms.get(fileId) !== room) room = await this.open(fileId);
    return room;
  }

  /** Stored like the changes of people, so that it does not depend on a snapshot. */
  private async fill(room: Room, origin: string, change: (doc: DocumentStore) => void) {
    const before = room.doc.version();
    room.doc.transact(origin, change);
    room.updateCount += 1;
    const bytes = Buffer.from(room.doc.exportUpdates(before));
    const [stored] = await this.db
      .insert(docUpdates)
      .values({ fileId: room.fileId, clientSeq: 0, bytes })
      .returning({ id: docUpdates.id });
    room.lastUpdateId = Math.max(room.lastUpdateId, stored?.id ?? 0);
    this.runInBackground(this.persistSnapshot(room));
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
      const key = snapshotKey(snapshot.path);
      // Being unable to ask says nothing about the snapshot. An older one, or an empty document,
      // would look like lost work, so then the file does not open for now.
      const stored = key && (await readAll(this.storage, key));
      try {
        if (!stored) throw new Error('It is not in the storage');
        doc = DocumentStore.fromSnapshot(gunzipSync(stored));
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
    const updates = await this.db
      .select()
      .from(docUpdates)
      .where(and(eq(docUpdates.fileId, fileId), gt(docUpdates.id, lastUpdateId)))
      .orderBy(asc(docUpdates.id));
    const isNew = !doc && updates.length === 0;
    doc ??= isNew ? new DocumentStore() : DocumentStore.replica();
    for (const update of updates) {
      const bytes = new Uint8Array(update.bytes);
      const beginning = doc.importRemote(bytes) ? undefined : DocumentStore.beginningBefore(bytes);
      if (beginning) doc.importRemote(beginning);
      lastUpdateId = update.id;
    }
    const normalized = this.normalize(doc, isNew);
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
      updateCount: updates.length + (normalized ? 1 : 0),
      writes: new Set(),
      lastUpdateId,
      failures: 0,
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
    let room: Room | undefined;
    let allowed: Role | null | undefined;
    let known: number;
    do {
      // Whoever comes in while a file becomes private is in no room yet, so nobody sends them away.
      known = this.accessChanges;
      const [file] = await this.db.select().from(files).where(eq(files.id, fileId)).limit(1);
      allowed = file && fileRoleFor(user, file);
      if (!allowed) {
        if (room?.clients.size === 0) this.runInBackground(this.releaseIfEmpty(room));
        this.refuse(socket);
        throw new Error('File not found');
      }
      room = await this.enter(fileId);
    } while (known !== this.accessChanges);
    const client: Client = {
      socket,
      user,
      id: clientId,
      role: roleOverride ?? allowed,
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
    this.forget(room, (client) => {
      this.send(client.socket, {
        type: 'error',
        code: 'NOT_FOUND',
        message: 'This file no longer exists.',
      });
      client.socket.close(1008, 'file deleted');
    });
  }

  /**
   * Disconnects everyone who may not open a file any more, after that was stored. What they drew and
   * the server has confirmed stays, and everybody else goes on working.
   */
  accessChanged(file: FileRecord): void {
    this.accessChanges += 1;
    for (const client of [...(this.rooms.get(file.id)?.clients.values() ?? [])]) {
      if (fileRoleFor(client.user, file)) continue;
      this.refuse(client.socket);
      this.leave(client);
    }
  }

  /** Says the same whether there is no such file or it is not for this person. */
  private refuse(socket: SocketLike): void {
    this.send(socket, { type: 'error', code: 'NOT_FOUND', message: 'This file no longer exists.' });
    socket.close(1008, 'file not found');
  }

  private forget(room: Room, sendAway: (client: Client) => void): void {
    this.rooms.delete(room.fileId);
    room.updateCount = 0;
    if (room.snapshotTimer) clearTimeout(room.snapshotTimer);
    for (const client of room.clients.values()) sendAway(client);
    room.clients.clear();
    // A snapshot that is being saved may take long, and nobody has to wait for it.
    const isFree = Promise.allSettled([...room.writes, room.persisting]);
    this.runInBackground(isFree.then(() => room.doc.dispose()));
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

  /** Saves what is open, unless the storage takes too long. Nothing is lost then. */
  async close(limitMs = CLOSE_LIMIT_MS): Promise<void> {
    this.isClosing = true;
    const saveAll = async () => {
      await this.idle();
      for (const room of [...this.rooms.values()]) {
        room.clients.clear();
        await this.releaseIfEmpty(room);
      }
    };
    let timer: ReturnType<typeof setTimeout> | undefined;
    const limit = new Promise<void>((resolve) => {
      timer = setTimeout(resolve, limitMs);
    });
    await Promise.race([saveAll(), limit]);
    clearTimeout(timer);
    for (const room of this.rooms.values()) clearTimeout(room.snapshotTimer);
    this.isClosing = false;
  }

  /**
   * Finds out whether the files moved together with the settings. The newest snapshot is enough:
   * without it the wrong place is configured, or nothing was copied there yet.
   */
  async checkStorage(): Promise<void> {
    const [newest] = await this.db
      .select({ path: docSnapshots.path })
      .from(docSnapshots)
      .orderBy(desc(docSnapshots.createdAt))
      .limit(1);
    const key = newest && snapshotKey(newest.path);
    if (!key || newest.path === this.storage.address(key)) return;
    if (!(await this.storage.head(key)))
      throw new StorageError(
        'The documents in the database are not in this storage. Copy the files first with: pnpm storage:migrate',
      );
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
    if (this.rooms.get(room.fileId) !== room) return;
    // While the storage is away, a file can only be opened as long as it stays here.
    if (room.clients.size > 0 || (room.failures > 0 && !this.isClosing)) {
      if (room.updateCount > 0) this.scheduleSnapshot(room);
      return;
    }
    this.rooms.delete(room.fileId);
    room.doc.dispose();
  }

  private runInBackground(task: Promise<void>): void {
    const tracked = task.finally(() => this.background.delete(tracked));
    this.background.add(tracked);
  }

  /**
   * Brings a stored document up to date and returns the operations that did it, if any. For a new
   * document these are all of them: what comes later cannot be read without the first ones.
   */
  private normalize(doc: DocumentStore, isNew: boolean): Uint8Array | undefined {
    const before = isNew ? undefined : doc.version();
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
    // After a failure the timer decides, and not everyone who draws in the meantime.
    if (room.updateCount >= SNAPSHOT_AFTER_UPDATES && room.failures === 0) {
      this.runInBackground(this.persistSnapshot(room));
      return;
    }
    const retry = FIRST_RETRY_MS * 2 ** (room.failures - 1);
    const delay = room.failures > 0 ? Math.min(retry, SNAPSHOT_AFTER_MS) : SNAPSHOT_AFTER_MS;
    if (!room.snapshotTimer)
      room.snapshotTimer = setTimeout(() => {
        room.snapshotTimer = undefined;
        const isEmpty = room.clients.size === 0;
        this.runInBackground(isEmpty ? this.releaseIfEmpty(room) : this.persistSnapshot(room));
      }, delay);
  }
  /** Never rejects: a snapshot is an optimisation over the stored updates. */
  private async persistSnapshot(room: Room): Promise<void> {
    if (room.persisting) await room.persisting;
    if (room.persisting) return room.persisting;
    room.persisting = this.writeSnapshot(room)
      .then(() => {
        room.failures = 0;
      })
      .catch((error: unknown) => {
        // Other problems, like a file that was deleted, do not go away by waiting.
        if (error instanceof StorageError) {
          room.failures += 1;
          clearTimeout(room.snapshotTimer);
          room.snapshotTimer = undefined;
          if (this.rooms.get(room.fileId) === room && room.clients.size > 0)
            this.scheduleSnapshot(room);
        }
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
    const key = `snapshots/${room.fileId}/${Date.now()}-${randomUUID()}.loro.gz`;
    await this.storage.write(key, snapshot);
    // The updates are deleted because of this copy, so it is read back before that.
    if (!(await readAll(this.storage, key))?.equals(snapshot))
      throw new StorageError('The storage did not keep the snapshot as it was sent');
    const path = this.storage.address(key);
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
        const key = snapshotKey(snapshot.path);
        if (key) await this.storage.remove(key);
      } catch {
        // It is still known, so the next cleanup finds it again.
        continue;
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
