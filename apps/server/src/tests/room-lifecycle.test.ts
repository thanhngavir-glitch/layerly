import { randomUUID } from 'node:crypto';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import { DocumentStore } from '@design-studio/document';
import { closeDatabase, type Database, type SqlClient } from '../db/index.js';
import { docUpdates, files, users, type User } from '../db/schema.js';
import { RoomManager } from '../sync/room-manager.js';
import { LocalStorage } from '../storage/index.js';
import { openTestDatabase } from './test-database.js';

let db: Database;
let sql: SqlClient;
let user: User;
let fileId: string;
let rooms: RoomManager;
let logged: unknown[] = [];

class FakeSocket {
  readyState = 1;
  closeCode?: number;
  readonly sent: any[] = [];
  send(data: string): void {
    this.sent.push(JSON.parse(data));
  }
  close(code?: number): void {
    this.closeCode = code;
    this.readyState = 3;
  }
  on(): void {
    /* the manager does not listen on the socket itself */
  }
}
function rectangleUpdate(name: string): Uint8Array {
  const source = new DocumentStore();
  source.transact('draw', (store) => {
    store.createNode('RECTANGLE', undefined, { name });
  });
  const bytes = source.exportUpdates();
  source.dispose();
  return bytes;
}
const join1 = (socket: FakeSocket) => rooms.join(socket, user, fileId, randomUUID(), '0.1.0');
const rectangles = async () => {
  const { doc } = await rooms.open(fileId);
  return doc.getNodeIds().filter((id) => doc.getNode(id, false)!.type === 'RECTANGLE');
};
const removeFile = () => db.delete(files).where(eq(files.id, fileId));

beforeAll(async () => {
  ({ db, sql } = await openTestDatabase('design_studio_rooms_test'));
  user = (
    await db.insert(users).values({ email: 'room@example.com', name: 'Room' }).returning()
  )[0]!;
});
beforeEach(async () => {
  logged = [];
  fileId = (await db.insert(files).values({ ownerId: user.id, name: 'Room' }).returning())[0]!.id;
  const storage = new LocalStorage(mkdtempSync(join(tmpdir(), 'design-studio-rooms-')));
  rooms = new RoomManager(db, storage, '0.1.0', {
    error: (...args: unknown[]) => logged.push(args),
  });
});
afterEach(async () => {
  await rooms.close();
});
afterAll(async () => {
  await closeDatabase(sql);
});

describe('room lifecycle', () => {
  it('closes the sockets of a deleted file without trying to save it', async () => {
    const socket = new FakeSocket();
    const client = await join1(socket);
    await rooms.update(client, 1, rectangleUpdate('gone'));
    await rooms.closeFile(fileId);
    await removeFile();
    rooms.leave(client);
    await rooms.idle();
    expect(socket.closeCode).toBe(1008);
    expect(logged).toEqual([]);
  });
  it('logs a snapshot that cannot be written instead of crashing the process', async () => {
    const client = await join1(new FakeSocket());
    await rooms.update(client, 1, rectangleUpdate('orphan'));
    await removeFile();
    rooms.leave(client);
    await rooms.idle();
    expect(logged).toHaveLength(1);
  });
  it('keeps the document alive for someone who joins while the last leaver is being saved', async () => {
    const first = await join1(new FakeSocket());
    await rooms.update(first, 1, rectangleUpdate('one'));
    rooms.leave(first);
    const socket = new FakeSocket();
    const second = await join1(socket);
    await rooms.idle();
    await rooms.update(second, 1, rectangleUpdate('two'));
    expect(socket.sent.some((message) => message.type === 'ack')).toBe(true);
    expect(await rectangles()).toHaveLength(2);
  });
  it('restores every acknowledged update after rapid leave, join and restart', async () => {
    for (const name of ['one', 'two', 'three']) {
      const client = await join1(new FakeSocket());
      await rooms.update(client, 1, rectangleUpdate(name));
      rooms.leave(client);
    }
    await rooms.close();
    expect(await rectangles()).toHaveLength(3);
  });
  it('keeps a new file when the server is gone before its first snapshot', async () => {
    const socket = new FakeSocket();
    const client = await join1(socket);
    await rooms.update(client, 1, rectangleUpdate('one'));
    const { doc } = await rooms.open(fileId);
    const before = doc.doc.toJSON();
    const restarted = new RoomManager(db, new LocalStorage(tmpdir()), '0.1.0');
    expect((await restarted.open(fileId)).doc.doc.toJSON()).toEqual(before);
    expect(before.meta).toMatchObject({ colorProfile: 'srgb' });
  });
  it('reads a new file that an earlier version stored without its beginning', async () => {
    const server = new DocumentStore();
    const beginning = server.version();
    server.transact('server-migration', (store) => {
      store.createNode('PAGE', undefined, { name: 'Page 1' });
    });
    const person = DocumentStore.replica();
    person.importRemote(server.exportUpdates());
    person.transact('draw', (store) => {
      store.createNode('RECTANGLE', store.getChildren()[0], { name: 'drawn' });
    });
    for (const bytes of [server.exportUpdates(beginning), person.exportLocalUpdates(0)])
      await db.insert(docUpdates).values({ fileId, clientSeq: 1, bytes: Buffer.from(bytes) });
    const { doc } = await rooms.open(fileId);
    expect(doc.doc.toJSON()).toEqual(person.doc.toJSON());
    expect(await rectangles()).toHaveLength(1);
  });
  it('does not relay an update that cannot be decoded', async () => {
    const other = new FakeSocket();
    const client = await join1(new FakeSocket());
    await join1(other);
    await expect(rooms.update(client, 1, new Uint8Array([1, 2, 3]))).rejects.toThrow();
    expect(other.sent.some((message) => message.type === 'update')).toBe(false);
  });
});
