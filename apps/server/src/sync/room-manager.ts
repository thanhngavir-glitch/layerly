import { mkdir, open as openFile, readFile, rename, unlink } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { gunzipSync, gzipSync } from 'node:zlib';
import { join as pathJoin } from 'node:path';
import { and, asc, desc, eq, gt, lt, sql } from 'drizzle-orm';
import { CURRENT_SCHEMA_VERSION, decodeVersion, DocumentStore } from '@design-studio/document';
import type { Database } from '../db/index.js';
import { docSnapshots, docUpdates, files, type User } from '../db/schema.js';
import { roleFor, type Role } from '../modules/permissions/index.js';
import { encodeBytes, type ServerMessage } from './protocol.js';

type SocketLike = { send(data: string): void; close(code?: number, reason?: string): void; on(event: string, listener: (...args: any[]) => void): void; off?(event: string, listener: (...args: any[]) => void): void; readyState?: number };
type Client = { socket: SocketLike; user: User; id: string; role: Role; joined: boolean };
type Room = { fileId: string; doc: DocumentStore; clients: Map<SocketLike, Client>; updateCount: number; snapshotTimer?: ReturnType<typeof setTimeout>; lastUpdateId: number; persisting?: Promise<void>; closing?: boolean };
type RoomLogger = { error: (...args: any[]) => void };

export class RoomManager {
  private readonly rooms = new Map<string, Room>();
  private readonly opening = new Map<string, Promise<Room>>();
  constructor(private readonly db: Database, private readonly dataDir: string, private readonly appVersion: string, private readonly logger: RoomLogger = { error: () => undefined }, private readonly snapshotRetentionMs = 24 * 3_600_000) {}

  async open(fileId: string): Promise<Room> {
    const existing = this.rooms.get(fileId);
    if (existing) return existing;
    const pending = this.opening.get(fileId);
    if (pending) return pending;
    const opening = this.loadRoom(fileId).finally(() => this.opening.delete(fileId));
    this.opening.set(fileId, opening);
    return opening;
  }

  private async loadRoom(fileId: string): Promise<Room> {
    const file = (await this.db.select().from(files).where(eq(files.id, fileId)).limit(1))[0];
    if (!file) throw new Error('File not found');
    const snapshots = await this.db.select().from(docSnapshots).where(eq(docSnapshots.fileId, fileId)).orderBy(desc(docSnapshots.createdAt));
    let doc: DocumentStore | undefined;
    let lastUpdateId = 0;
    for (const snapshot of snapshots) {
      try {
        doc = DocumentStore.fromSnapshot(gunzipSync(await readFile(snapshot.path)), Math.floor(Math.random() * 2 ** 30));
        lastUpdateId = snapshot.updateId;
        break;
      } catch (error) {
        this.logger.error({ event: 'snapshot_read_failed', fileId, path: snapshot.path, error: error instanceof Error ? error.message : String(error) }, 'Unable to read document snapshot');
      }
    }
    if (!doc && snapshots.length > 0) throw new Error(`No readable snapshot exists for file ${fileId}`);
    doc ??= new DocumentStore(Math.floor(Math.random() * 2 ** 30));
    const updates = await this.db.select().from(docUpdates).where(and(eq(docUpdates.fileId, fileId), gt(docUpdates.id, lastUpdateId))).orderBy(asc(docUpdates.id));
    for (const update of updates) { doc.importRemote(new Uint8Array(update.bytes)); lastUpdateId = update.id; }
    this.migrate(doc);
    const room: Room = { fileId, doc, clients: new Map(), updateCount: 0, lastUpdateId };
    this.rooms.set(fileId, room);
    return room;
  }

  async join(socket: SocketLike, user: User, fileId: string, clientId: string, appVersion: string, version = '', roleOverride?: Role): Promise<Client> {
    const room = await this.open(fileId);
    if (appVersion !== this.appVersion) { this.send(socket, { type: 'error', code: 'APP_VERSION_MISMATCH', message: 'Ứng dụng đã cũ, hãy tải lại' }); socket.close(1008, 'app version mismatch'); throw new Error('app version mismatch'); }
    const file = (await this.db.select().from(files).where(eq(files.id, fileId)).limit(1))[0];
    if (!file) throw new Error('File not found');
    const client: Client = { socket, user, id: clientId, role: roleOverride ?? roleFor(user, file) ?? 'viewer', joined: true };
    room.clients.set(socket, client);
    this.send(socket, { type: 'welcome', role: client.role, peers: [...room.clients.values()].filter(item => item !== client).map(item => item.id) });
    let initial: Uint8Array; try { initial = version ? room.doc.exportUpdates(decodeVersion(version)) : room.doc.exportUpdates(); } catch { initial = room.doc.exportUpdates(); }
    if (initial.byteLength > 0) this.send(socket, { type: 'sync', update: encodeBytes(initial) });
    this.broadcast(room, { type: 'event', event: 'presence_joined', payload: { clientId } }, socket);
    return client;
  }

  async update(client: Client, clientSeq: number, bytes: Uint8Array): Promise<void> {
    const room = [...this.rooms.values()].find(candidate => candidate.clients.get(client.socket) === client);
    if (!room || !client.joined) throw new Error('not joined');
    if (client.role === 'viewer') { this.send(client.socket, { type: 'error', code: 'READ_ONLY', message: 'Bạn chỉ có quyền xem' }); return; }
    room.doc.importRemote(bytes);
    const inserted = await this.db.transaction(async tx => tx.insert(docUpdates).values({ fileId: room.fileId, clientSeq, bytes: Buffer.from(bytes) }).returning({ id: docUpdates.id }));
    const updateId = inserted[0]?.id;
    if (typeof updateId === 'number') room.lastUpdateId = updateId;
    this.send(client.socket, { type: 'ack', clientSeq });
    this.broadcast(room, { type: 'update', clientId: client.id, clientSeq, update: encodeBytes(bytes) }, client.socket);
    room.updateCount += 1;
    this.scheduleSnapshot(room);
  }

  presence(client: Client, data: string): void { const room = [...this.rooms.values()].find(candidate => candidate.clients.get(client.socket) === client); if (room) this.broadcast(room, { type: 'presence', clientId: client.id, data }, client.socket); }
  leave(client: Client): void { const room = [...this.rooms.values()].find(candidate => candidate.clients.get(client.socket) === client); if (!room) return; room.clients.delete(client.socket); this.broadcast(room, { type: 'event', event: 'presence_left', payload: { clientId: client.id } }); if (room.clients.size === 0 && !room.closing) { if (room.snapshotTimer) clearTimeout(room.snapshotTimer); if (room.updateCount > 0) void this.persistSnapshot(room).finally(() => { if (room.clients.size === 0) { room.doc.dispose(); this.rooms.delete(room.fileId); } }); else { room.doc.dispose(); this.rooms.delete(room.fileId); } } }
  async close(): Promise<void> { for (const room of this.rooms.values()) { room.closing = true; if (room.snapshotTimer) clearTimeout(room.snapshotTimer); await this.persistSnapshot(room); room.doc.dispose(); } this.rooms.clear(); }

  private migrate(doc: DocumentStore): void { const version = Number(doc.doc.getMap('meta').get('schemaVersion') ?? 0); if (version < CURRENT_SCHEMA_VERSION) doc.transact('server-migration', store => store.doc.getMap('meta').set('schemaVersion', CURRENT_SCHEMA_VERSION)); }
  private scheduleSnapshot(room: Room): void { if (room.updateCount >= 500) { void this.persistSnapshot(room); return; } if (!room.snapshotTimer) room.snapshotTimer = setTimeout(() => { room.snapshotTimer = undefined; void this.persistSnapshot(room); }, 60_000); }
  private persistSnapshot(room: Room): Promise<void> { if (room.persisting) return room.persisting; room.persisting = this.writeSnapshot(room).finally(() => { room.persisting = undefined; }); return room.persisting; }
  private async writeSnapshot(room: Room): Promise<void> {
    if (room.updateCount === 0) return;
    const snapshot = gzipSync(room.doc.snapshot()); const dir = pathJoin(this.dataDir, 'snapshots', room.fileId); await mkdir(dir, { recursive: true }); const path = pathJoin(dir, `${Date.now()}-${randomUUID()}.loro.gz`); const tempPath = `${path}.tmp`;
    const handle = await openFile(tempPath, 'w');
    try { await handle.write(snapshot); await handle.sync(); } finally { await handle.close(); }
    await rename(tempPath, path);
    await this.db.insert(docSnapshots).values({ fileId: room.fileId, path, updateId: room.lastUpdateId });
    await this.cleanupSnapshots(room.fileId, path);
    const retained = await this.db.select({ updateId: docSnapshots.updateId }).from(docSnapshots).where(eq(docSnapshots.fileId, room.fileId)).orderBy(asc(docSnapshots.updateId)).limit(1);
    const oldestRetainedUpdateId = retained[0]?.updateId;
    if (typeof oldestRetainedUpdateId === 'number' && oldestRetainedUpdateId > 0) await this.db.delete(docUpdates).where(and(eq(docUpdates.fileId, room.fileId), sql`${docUpdates.id} <= ${oldestRetainedUpdateId}`));
    room.updateCount = 0;
  }
  private async cleanupSnapshots(fileId: string, currentPath: string): Promise<void> { const cutoff = new Date(Date.now() - this.snapshotRetentionMs); const old = await this.db.select().from(docSnapshots).where(and(eq(docSnapshots.fileId, fileId), lt(docSnapshots.createdAt, cutoff))); for (const snapshot of old) { if (snapshot.path === currentPath) continue; try { await unlink(snapshot.path); } catch { /* already absent */ } await this.db.delete(docSnapshots).where(eq(docSnapshots.id, snapshot.id)); } }
  private send(socket: SocketLike, message: ServerMessage): void { if (socket.readyState === undefined || socket.readyState === 1) socket.send(JSON.stringify(message)); }
  private broadcast(room: Room, message: ServerMessage, except?: SocketLike): void { for (const client of room.clients.values()) if (client.socket !== except) this.send(client.socket, message); }
}

export type { Client as RoomClient };
