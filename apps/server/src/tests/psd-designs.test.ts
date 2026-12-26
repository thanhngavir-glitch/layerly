import { createHash, randomUUID } from 'node:crypto';
import { cpSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import type { DocumentStore, NodeInput, NodeProperties } from '@design-studio/document';
import { isUnchanged, pictureFill, planSave } from '@design-studio/psd-design';
import { openPsd } from '@design-studio/psd-io/read';
import { makePsd, makeText, type MadeLayer } from '@design-studio/psd-io/samples';
import { readStructure, readText, readTree, within } from '@design-studio/psd-io/save';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { buildApp, type DesignStudioApp } from '../app.js';
import { loadConfig, type ServerConfig } from '../config.js';
import { closeDatabase, type Database, type SqlClient } from '../db/index.js';
import { files, psdDesigns, psdVersions } from '../db/schema.js';
import { FontIndex, namesIn } from '../modules/psd-designs/fonts.js';
import type { DesignState, SaveOutcome } from '../modules/psd-designs/service.js';
import { roleFor, type Role } from '../modules/permissions/index.js';
import { PsdLibrary } from '../modules/psd-library/index.js';
import { openTestDatabase } from './test-database.js';
import { hasMinio, openTestBucket, variablesOf, type TestBucket } from './test-storage.js';

const sha256 = (content: Uint8Array) => createHash('sha256').update(content).digest('hex');
const web = resolve(import.meta.dirname, '../../../web/public');
const box = (id: number, left: number, top: number, more: MadeLayer = {}): MadeLayer => ({
  ...{ id, name: `Layer ${id}`, left, top, right: left + 20, bottom: top + 20 },
  paint: (x, y) => [x * 12, y * 12, id * 10, 255],
  ...more,
});
let seed = 0;
/** Two layers and a text. Every file is a new one. */
const makePoster = (left = 20, more: MadeLayer[] = []) => {
  seed += 1;
  const paint = [230, seed % 256, seed >> 8, 255] as const;
  return makePsd(
    ...([200, 120] as const),
    [
      { ...box(1, 0, 0), right: 200, bottom: 120, paint },
      box(2, left, 20),
      makeText(3, 'Hello', { x: 70, y: 60, font: 'Inter-Regular' }),
      ...more,
    ],
    { composite: paint },
  );
};
const layerOf = (bytes: Uint8Array, id: number) =>
  readTree(readStructure(bytes).records)
    .flatMap((item) => [...within(item)])
    .find((item) => item.id === id)!.record;

type Psd = { id: string; name: string; hash: string; status: string; version: number };
type Version = {
  id: string;
  number: number;
  hash: string;
  source: string;
  isCurrent: boolean;
  isConflict: boolean;
  author: { name: string } | null;
};
type Method = 'GET' | 'POST' | 'DELETE';
type Now = Omit<DesignState, 'baseline'> & Required<Pick<DesignState, 'baseline'>>;

vi.setConfig({ testTimeout: 60_000 });

describe.each(['local', 's3'] as const)('design files of PSDs with storage: %s', (driver) => {
  describe.skipIf(driver === 's3' && !hasMinio)('the server', () => {
    let app: DesignStudioApp;
    let db: Database;
    let sql: SqlClient;
    let bucket: TestBucket | undefined;
    let config: ServerConfig;
    let ann = '';
    let ben = '';
    let folder = '';
    let roleOfBen: Role | null = 'editor';
    const dataDir = mkdtempSync(join(tmpdir(), 'design-studio-psd-designs-'));

    const call = (method: Method, path: string, payload?: object, cookie = ann) =>
      app.inject({ method, url: `/api${path}`, headers: { cookie }, ...(payload && { payload }) });
    const signup = async (name: string) => {
      const payload = { email: `${name}@example.com`, name, password: 'password-1' };
      const reply = await call('POST', '/auth/signup', payload, '');
      return String(reply.headers['set-cookie']).split(';')[0]!;
    };
    const store = async (content: Uint8Array) => {
      const headers = { cookie: ann, 'content-type': 'application/octet-stream' };
      const payload = Buffer.from(content);
      await app.inject({ method: 'POST', url: '/api/blobs', headers, payload });
      return sha256(content);
    };
    const psd = async (id: string) => (await call('GET', `/psds/${id}`)).json<Psd>();
    const ready = async (id: string) => {
      await vi.waitFor(async () => expect((await psd(id)).status).toBe('ready'), 20_000);
      return psd(id);
    };
    const upload = async (content: Uint8Array, name = 'Poster.psd') => {
      const payload = { name, hash: await store(content) };
      const { id } = (await call('POST', `/projects/${folder}/psds`, payload)).json<Psd>();
      return ready(id);
    };
    /** Somebody saves the PSD on their computer. */
    const replace = async (id: string, content: Uint8Array) => {
      const { hash: base } = await psd(id);
      const payload = { hash: await store(content), base, older: [] };
      expect((await call('POST', `/psds/${id}/versions`, payload, ben)).statusCode).toBe(200);
      return ready(id);
    };
    const versions = async (id: string) =>
      (await call('GET', `/psds/${id}/versions`)).json<Version[]>();
    const contentOf = async (id: string, version: Version) => {
      const reply = await call('GET', `/psds/${id}/versions/${version.id}/original`);
      expect(sha256(reply.rawPayload)).toBe(version.hash);
      return new Uint8Array(reply.rawPayload);
    };
    const open = async (id: string, cookie = ann) => {
      const reply = await call('POST', `/psds/${id}/design`, undefined, cookie);
      expect(reply.body).toContain('fileId');
      return reply.json<{ fileId: string }>().fileId;
    };
    const stateOf = async (fileId: string) =>
      (await call('GET', `/files/${fileId}/psd`)).json<{ design: Now }>().design;
    const look = <T>(fileId: string, at: (doc: DocumentStore) => T) => app.rooms.read(fileId, at);
    const change = (fileId: string, work: (doc: DocumentStore) => void) =>
      app.rooms.change(
        fileId,
        'test',
        (doc) => {
          work(doc);
          return true;
        },
        async () => undefined,
      );
    const nodeOf = ({ baseline }: Now, id: number) =>
      baseline.entries.find((entry) => entry.id === id)!.node;
    const move = (doc: DocumentStore, node: string, dx: number, dy = 0) => {
      const { bounds } = doc.getNode(node)!.properties;
      doc.setProperty(node, 'bounds', { ...bounds, x: bounds.x + dx, y: bounds.y + dy });
    };
    const hasChanges = async (fileId: string) => {
      const { baseline } = await stateOf(fileId);
      return look(fileId, (doc) => !isUnchanged(planSave(doc, baseline)));
    };
    const save = async (fileId: string, wishes = {}, cookie = ann) => {
      const reply = await call('POST', `/files/${fileId}/psd/save`, wishes, cookie);
      expect([reply.statusCode, reply.body]).toEqual([202, expect.any(String)]);
      const { id } = reply.json<{ id: string }>();
      return vi.waitFor(async () => {
        const { outcome } = await stateOf(fileId);
        expect(outcome?.id).toBe(id);
        return outcome as SaveOutcome;
      }, 40_000);
    };
    const start = async () => {
      app = await buildApp({
        ...{ config, db, logStream: { write: () => undefined } },
        roleFor: (user, project) => (user.name === 'ben' ? roleOfBen : roleFor(user, project)),
      });
      await app.ready();
    };
    const isStored = async (hash: string) =>
      (await call('GET', `/blobs/${hash}`)).statusCode === 200;
    const libraryWith = (keep: number) =>
      new PsdLibrary({
        ...{ db, storage: app.storage, dataDir, editMinutes: 120 },
        versions: { keep, days: 90, pickDays: 3 },
        limits: { memory: 1024 ** 3, timeoutMs: 60_000 },
        log: { error: () => undefined },
      });

    beforeAll(async () => {
      let url: string;
      ({ db, sql, url } = await openTestDatabase(`design_studio_designs_${driver}_test`));
      if (driver === 's3') bucket = await openTestBucket();
      config = loadConfig({
        ...{ NODE_ENV: 'development', DATABASE_URL: url, DATA_DIR: dataDir },
        ...{ FONT_DIRS: join(web, 'fonts') },
        ...(bucket && variablesOf(bucket.settings)),
      });
      await start();
      ann = await signup('ann');
      ben = await signup('ben');
    });
    afterAll(async () => {
      await app?.close();
      if (sql) await closeDatabase(sql);
      await bucket?.remove();
      rmSync(dataDir, { recursive: true, force: true });
    });
    beforeEach(async () => {
      roleOfBen = 'editor';
      folder = (await call('POST', '/projects', { name: 'Sự kiện' })).json().id;
    });

    describe('opening', () => {
      it('gives everybody the same file, also at the same moment', async () => {
        const { id, hash } = await upload(makePoster());
        const opened = await Promise.all([open(id), open(id, ben), open(id), open(id, ben)]);
        expect(new Set(opened).size).toBe(1);
        const fileId = opened[0]!;
        expect(await open(id, ben)).toBe(fileId);
        expect(await db.select().from(files).where(eq(files.name, 'Poster'))).toHaveLength(1);
        const state = await stateOf(fileId);
        expect(state).toMatchObject({
          psd: { id, projectId: folder, name: 'Poster.psd' },
          base: { hash, version: 1 },
        });
        expect(state).not.toHaveProperty('newer');
        expect(await hasChanges(fileId)).toBe(false);
        // Every picture is there for browsers.
        const pictures = await look(fileId, (doc) =>
          doc.getNodeIds().flatMap((node) => {
            const { fills } = doc.getNode(node)!.properties;
            return fills.flatMap(({ imageHash }) => imageHash ?? []);
          }),
        );
        expect(pictures).toHaveLength(3);
        for (const picture of pictures)
          expect((await call('GET', `/blobs/${picture}`)).statusCode).toBe(200);
      });

      it('needs somebody who may see the PSD, and leaves nothing behind when it fails', async () => {
        const { id } = await upload(makePoster());
        roleOfBen = null;
        expect((await call('POST', `/psds/${id}/design`, undefined, ben)).statusCode).toBe(404);
        const headers = { 'content-type': 'application/octet-stream', cookie: ann };
        const broken = Buffer.from('8BPS and nothing else');
        await app.inject({ method: 'POST', url: '/api/blobs', headers, payload: broken });
        const payload = { name: 'Broken.psd', hash: sha256(broken) };
        const { id: other } = (await call('POST', `/projects/${folder}/psds`, payload)).json<Psd>();
        if (other) {
          const reply = await call('POST', `/psds/${other}/design`);
          expect([reply.statusCode, reply.json().error]).toEqual([409, 'not_ready']);
        }
        expect(await db.select().from(files).where(eq(files.name, 'Broken'))).toEqual([]);
      });

      it('starts again when the design file was deleted', async () => {
        const { id } = await upload(makePoster());
        const first = await open(id);
        expect((await call('DELETE', `/files/${first}`)).statusCode).toBe(200);
        expect(await open(id)).not.toBe(first);
      });

      it('is nothing special for files without a PSD', async () => {
        const { id } = (await call('POST', '/files', { name: 'Plain' })).json<{ id: string }>();
        expect((await call('GET', `/files/${id}/psd`)).json()).toEqual({ design: null });
        expect((await call('POST', `/files/${id}/psd/save`, {})).statusCode).toBe(404);
      });
    });

    describe('saving', () => {
      it('makes a version with every change, and leaves the other layers as they were', async () => {
        const content = makePoster();
        const { id, hash } = await upload(content);
        const fileId = await open(id);
        const before = await stateOf(fileId);
        const words = { 3: 'Hello you' };
        const reply = await call('POST', `/files/${fileId}/psd/words`, {
          ...{ node: nodeOf(before, 3), link: 3, words },
        });
        expect(reply.statusCode).toBe(200);
        const drawn = reply.json<{ hash: string; box: NodeProperties['bounds']; base: string }>();
        expect(drawn.base).toBe(hash);
        expect((await call('GET', `/blobs/${drawn.hash}`)).headers['content-type']).toBe(
          'image/png',
        );
        await change(fileId, (doc) => {
          move(doc, nodeOf(before, 2), 30, 10);
          const text = nodeOf(before, 3);
          const { bounds, psdLayer } = doc.getNode(text)!.properties;
          const { width, height } = drawn.box;
          doc.setProperty(text, 'fills', [pictureFill(drawn.hash)]);
          doc.setProperty(text, 'bounds', { ...bounds, width, height });
          doc.setProperty(text, 'psdLayer', { ...psdLayer!, box: drawn.box, texts: words });
          doc.createNode('TEXT', before.baseline.frame, {
            ...{ name: 'New', characters: 'New words' },
            ...{ bounds: { x: 10, y: 80, width: 100, height: 20 } },
            fills: [{ type: 'SOLID', color: { r: 1, g: 0, b: 0, a: 1 } }],
          } as NodeInput);
        });
        expect(await hasChanges(fileId)).toBe(true);
        expect(await save(fileId, {}, ben)).toMatchObject({
          ...{ type: 'saved', version: 2, isConflict: false },
        });

        const [current, first] = await versions(id);
        expect(current).toMatchObject({
          ...{ number: 2, source: 'design', isCurrent: true, author: { name: 'ben' } },
        });
        const saved = await contentOf(id, current!);
        expect(layerOf(saved, 2).box).toEqual({ left: 50, top: 30, right: 70, bottom: 50 });
        expect(layerOf(saved, 1)).toEqual(layerOf(content, 1));
        expect(readText(layerOf(saved, 3))).toMatchObject({ text: 'Hello you' });
        expect(openPsd(saved).layers.at(-1)).toMatchObject({ name: 'New', kind: 'text' });
        expect(await contentOf(id, first!)).toEqual(content);

        const after = await stateOf(fileId);
        expect(after).toMatchObject({
          base: { hash: current!.hash, version: 2 },
          saved: { by: { name: 'ben' } },
        });
        expect(await hasChanges(fileId)).toBe(false);
        expect(await ready(id)).toMatchObject({ version: 2, hash: current!.hash });
        // Saving again without a change makes no version.
        expect(await save(fileId)).toMatchObject({ type: 'saved', version: 2 });
        expect(await versions(id)).toHaveLength(2);
        // The next save starts from this one.
        await change(fileId, (doc) => move(doc, nodeOf(after, 2), 1));
        expect(await save(fileId)).toMatchObject({ type: 'saved', version: 3 });
      });

      it('refuses what cannot be saved before anything is written', async () => {
        const { id, hash } = await upload(makePoster());
        const fileId = await open(id);
        const state = await stateOf(fileId);
        await change(fileId, (doc) => {
          const node = nodeOf(state, 2);
          const { bounds } = doc.getNode(node)!.properties;
          doc.setProperty(node, 'bounds', { ...bounds, width: 90 });
        });
        expect(await save(fileId)).toMatchObject({
          ...{ type: 'refused', refusals: [{ layer: 'Layer 2' }] },
        });
        expect(await versions(id)).toHaveLength(1);
        expect(await stateOf(fileId)).toMatchObject({ base: { hash, version: 1 } });
        expect(await hasChanges(fileId)).toBe(true);
      });

      it('asks before something becomes a picture', async () => {
        const { id } = await upload(makePoster());
        const fileId = await open(id);
        const { baseline } = await stateOf(fileId);
        await change(fileId, (doc) => {
          doc.createNode('ELLIPSE', baseline.frame, {
            ...{ name: 'Oval', bounds: { x: 10, y: 10, width: 30, height: 30 } },
            fills: [{ type: 'SOLID', color: { r: 1, g: 0, b: 0, a: 1 } }],
          } as NodeInput);
        });
        const asked = await save(fileId);
        expect(asked).toMatchObject({
          ...{ type: 'ask', notices: [{ text: 'Saved as a picture', layers: ['Oval'] }] },
        });
        expect(await versions(id)).toHaveLength(1);
        const { digest } = asked as SaveOutcome & { type: 'ask' };
        // Something else is in the list now, which nobody has read.
        await change(fileId, (doc) => {
          const oval = doc.getChildren(baseline.frame).at(-1)!;
          doc.setProperty(oval, 'name', 'Round');
        });
        expect(await save(fileId, { agreed: digest })).toMatchObject({ type: 'ask' });
        await change(fileId, (doc) => {
          const oval = doc.getChildren(baseline.frame).at(-1)!;
          doc.setProperty(oval, 'name', 'Oval');
        });
        expect(await save(fileId, { agreed: digest })).toMatchObject({ type: 'saved', version: 2 });
      });

      it('is not for those who may only look, and one at a time', async () => {
        const { id } = await upload(makePoster());
        const fileId = await open(id);
        const state = await stateOf(fileId);
        roleOfBen = 'viewer';
        const refused = await call('POST', `/files/${fileId}/psd/save`, {}, ben);
        expect([refused.statusCode, refused.json().error]).toEqual([403, 'cannot_write_library']);
        // They can still work in it.
        const words = { node: nodeOf(state, 3), link: 3, words: { 3: 'Hi' } };
        expect((await call('POST', `/files/${fileId}/psd/words`, words, ben)).statusCode).toBe(200);
        await change(fileId, (doc) => move(doc, nodeOf(state, 2), 5));
        const replies = await Promise.all(
          [1, 2].map(() => call('POST', `/files/${fileId}/psd/save`, {})),
        );
        expect(replies.map(({ statusCode }) => statusCode).sort()).toEqual([202, 409]);
        await vi.waitFor(async () => expect((await stateOf(fileId)).outcome).toBeDefined(), 40_000);
        expect(await versions(id)).toHaveLength(2);
      });

      it('leaves everything as it was when it fails', async () => {
        const { id, hash } = await upload(makePoster());
        const fileId = await open(id);
        const state = await stateOf(fileId);
        await change(fileId, (doc) => {
          doc.createNode('RECTANGLE', state.baseline.frame, {
            ...{ name: 'Photo', bounds: { x: 0, y: 0, width: 5, height: 5 } },
            fills: [pictureFill('ab'.repeat(32))],
          });
        });
        expect(await save(fileId)).toMatchObject({
          type: 'failed',
          message: expect.stringContaining('has not arrived yet'),
        });
        expect(await versions(id)).toHaveLength(1);
        expect(await stateOf(fileId)).toMatchObject({ base: { hash, version: 1 } });
        const [row] = await db.select().from(psdDesigns).where(eq(psdDesigns.fileId, fileId));
        expect(row!.pending).toBeNull();
      });

      it('says why it is not possible when the PSD was deleted', async () => {
        const { id } = await upload(makePoster());
        const fileId = await open(id);
        await call('DELETE', `/psds/${id}`);
        const reply = await call('POST', `/files/${fileId}/psd/save`, {});
        expect([reply.statusCode, reply.json().error]).toEqual([409, 'gone']);
        expect(await stateOf(fileId)).toMatchObject({ psd: { id, isGone: true } });
      });

      it('is brought to an end after the server stopped in the middle', async () => {
        const { id, hash } = await upload(makePoster());
        const fileId = await open(id);
        const state = await stateOf(fileId);
        await change(fileId, (doc) => move(doc, nodeOf(state, 2), 5));
        await save(fileId);
        const isThis = eq(psdDesigns.fileId, fileId);
        const [done] = await db.select().from(psdDesigns).where(isThis);
        const pending = { hash: done!.baseHash, baseline: done!.baseline, userId: done!.savedBy! };
        // The version is there, but the design does not know it yet.
        const early = { baseHash: hash, baseVersion: 1, baseline: state.baseline, pending };
        await db.update(psdDesigns).set(early).where(isThis);
        await app.close();
        await start();
        expect(await stateOf(fileId)).toMatchObject({ base: { hash: pending.hash, version: 2 } });
        expect(await hasChanges(fileId)).toBe(false);
        // This time the version was never made.
        const lost = { ...pending, hash: 'cd'.repeat(32) };
        await db.update(psdDesigns).set({ pending: lost }).where(isThis);
        await app.close();
        await start();
        const [row] = await db.select().from(psdDesigns).where(isThis);
        expect(row).toMatchObject({ baseHash: pending.hash, pending: null });
      });
    });

    describe('a newer version of the PSD', () => {
      it('is taken over when nothing was changed', async () => {
        const { id } = await upload(makePoster(20));
        const fileId = await open(id);
        const before = await stateOf(fileId);
        const { hash } = await replace(id, makePoster(100, [box(9, 5, 5)]));
        await vi.waitFor(
          async () => expect((await stateOf(fileId)).base).toEqual({ hash, version: 2 }),
          20_000,
        );
        const after = await stateOf(fileId);
        expect(after).not.toHaveProperty('newer');
        // The same layer stays the same one in the design.
        expect(nodeOf(after, 2)).toBe(nodeOf(before, 2));
        const [moved, added] = await look(fileId, (doc) =>
          [2, 9].map((layer) => doc.getNode(nodeOf(after, layer))!.properties.bounds.x),
        );
        expect([moved, added]).toEqual([100, 5]);
        expect(await hasChanges(fileId)).toBe(false);
      });

      it('has to be chosen when there are changes, and nothing is lost then', async () => {
        const { id, hash } = await upload(makePoster(20));
        const fileId = await open(id);
        const before = await stateOf(fileId);
        await change(fileId, (doc) => move(doc, nodeOf(before, 2), 3));
        const newer = await replace(id, makePoster(100));
        const state = await stateOf(fileId);
        expect(state).toMatchObject({
          base: { hash, version: 1 },
          newer: { version: 2, by: { name: 'ben' }, isReady: true },
        });
        const refused = await call('POST', `/files/${fileId}/psd/save`, {});
        expect([refused.statusCode, refused.json().error]).toEqual([409, 'newer_version']);

        const { copy } = (await call('POST', `/files/${fileId}/psd/take`)).json();
        const after = await stateOf(fileId);
        expect(after.base).toEqual({ hash: newer.hash, version: 2 });
        const xOf = (file: string) =>
          look(file, (doc) => doc.getNode(nodeOf(before, 2))!.properties.bounds.x);
        expect([await xOf(fileId), await xOf(copy)]).toEqual([100, 23]);
        const [kept] = await db.select().from(files).where(eq(files.id, copy));
        expect(kept!.name).toBe('Poster (changes before version 2)');
        const again = await call('POST', `/files/${fileId}/psd/take`);
        expect([again.statusCode, again.json().error]).toEqual([409, 'nothing_to_take']);
      });

      it('can get the changes beside it, and stays the current one', async () => {
        const { id } = await upload(makePoster(20));
        const fileId = await open(id);
        const before = await stateOf(fileId);
        await change(fileId, (doc) => move(doc, nodeOf(before, 2), 3));
        const newer = await replace(id, makePoster(100));
        expect(await save(fileId, { beside: true })).toMatchObject({
          ...{ type: 'saved', version: 3, isConflict: true },
        });
        const [mine, theirs] = await versions(id);
        expect(mine).toMatchObject({ source: 'design', isConflict: true, isCurrent: false });
        expect(theirs).toMatchObject({ number: 2, isCurrent: true, hash: newer.hash });
        expect(layerOf(await contentOf(id, mine!), 2).box.left).toBe(23);
        // The design goes on with what everybody has.
        await vi.waitFor(async () => expect((await stateOf(fileId)).base.version).toBe(2), 20_000);
        expect(await hasChanges(fileId)).toBe(false);
      });
    });

    it('keeps the version a design is based on for as long as it is needed', async () => {
      const { id, hash } = await upload(makePoster(20));
      const fileId = await open(id);
      const before = await stateOf(fileId);
      await change(fileId, (doc) => move(doc, nodeOf(before, 2), 3));
      await replace(id, makePoster(100));
      await db
        .update(psdVersions)
        .set({ createdAt: new Date(Date.now() - 100 * 86_400_000) })
        .where(eq(psdVersions.assetId, id));
      const library = libraryWith(1);
      await library.versions.prune();
      expect(await versions(id)).toHaveLength(1);
      expect(await isStored(hash)).toBe(true);
      expect(await save(fileId, { beside: true })).toMatchObject({ type: 'saved' });
      await vi.waitFor(async () => expect((await stateOf(fileId)).base.version).toBe(2), 20_000);
      await library.versions.prune();
      expect(await isStored(hash)).toBe(false);
    });
  });
});

describe('the fonts of a computer', () => {
  const folder = mkdtempSync(join(tmpdir(), 'design-studio-fonts-'));
  afterAll(() => rmSync(folder, { recursive: true, force: true }));

  it('are found by the names that Photoshop uses, also in folders of folders', async () => {
    const inter = join(web, 'fonts/inter/700.ttf');
    expect(await namesIn(inter)).toEqual([['Inter-Bold', undefined]]);
    mkdirSync(join(folder, 'more'));
    cpSync(inter, join(folder, 'more', `${randomUUID()}.TTF`));
    const fonts = new FontIndex([join(folder, 'missing'), folder]);
    expect(Object.keys(await fonts.find(['Inter-Bold', 'Inter-Regular']))).toEqual(['Inter-Bold']);
  });
});
