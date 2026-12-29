import { spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { eq, like } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { keepInEnv, loadEnv, requireEnv } from '../../env.mjs';
import { buildApp } from '../app.js';
import { ConfigError, loadConfig, SETTING_NAMES } from '../config.js';
import { closeDatabase } from '../db/index.js';
import { files, users } from '../db/schema.js';
import { openTestDatabase, SERVER_URL } from './test-database.js';

const folder = () => mkdtempSync(join(tmpdir(), 'design-studio-settings-'));
const SECRET = 'marked-secret-value';
const S3 = {
  NODE_ENV: 'development',
  DATABASE_URL: 'postgres://nobody@localhost/none',
  STORAGE_DRIVER: 's3',
  S3_BUCKET: 'bucket',
};
const reasonOf = (env: Record<string, string>) => {
  try {
    loadConfig(env);
  } catch (error) {
    expect(error).toBeInstanceOf(ConfigError);
    return (error as Error).message;
  }
  throw new Error('These settings should not work');
};

describe('the file with settings', () => {
  it('gives way to the real environment', () => {
    const file = join(folder(), 'settings');
    writeFileSync(file, '# comment\nONE=file\nTWO="with spaces"\nEMPTY=\n');
    const env: NodeJS.ProcessEnv = { ONE: 'real' };
    loadEnv(file, env);
    expect(env).toEqual({ ONE: 'real', TWO: 'with spaces', EMPTY: '' });
    loadEnv(join(folder(), 'missing'), env);
  });

  it('gets the values that are missing, and only the owner may read it', () => {
    const file = join(folder(), 'settings');
    writeFileSync(file, '# About one\nONE=\nTWO=kept', { mode: 0o644 });
    const env: NodeJS.ProcessEnv = {};
    const make = { ONE: () => 'a$&b', TWO: () => 'new', THREE: () => 'three' };
    expect(keepInEnv(make, file, env)).toEqual(['ONE', 'THREE']);
    expect(readFileSync(file, 'utf8')).toBe('# About one\nONE=a$&b\nTWO=kept\nTHREE=three\n');
    expect(statSync(file).mode & 0o777).toBe(0o600);
    expect(env).toEqual({ ONE: 'a$&b', TWO: 'kept', THREE: 'three' });
    expect(keepInEnv(make, file, {})).toEqual([]);
  });

  it('has an example with every setting the server knows', () => {
    const root = resolve(import.meta.dirname, '../../../..');
    const example = readFileSync(join(root, '.env.example'), 'utf8');
    const named = [...example.matchAll(/^(?:# )?([A-Z0-9_]+)=/gm)].map(([, name]) => name);
    expect(named).toEqual(expect.arrayContaining(SETTING_NAMES));
  });

  it('is asked for a setting that is missing by its name', () => {
    expect(() => requireEnv('SOME_SETTING', {})).toThrow('SOME_SETTING: is required');
  });
});

describe('sign-in with VTC', () => {
  const DEV = { NODE_ENV: 'development', DATABASE_URL: 'postgres://nobody@localhost/none' };
  const VTC = {
    VTC_SSO_BASE_URL: 'https://sso.example.com/sso/',
    VTC_SSO_SERVICE_ID: 'made-up-service',
    VTC_SSO_PRIVATE_KEY: SECRET,
    PUBLIC_ORIGIN: 'https://design.example.com',
  };

  it('is off without its settings, also when the file names them with nothing after', () => {
    expect(loadConfig(DEV).vtcSso).toBeUndefined();
    const empty = { VTC_SSO_BASE_URL: '', VTC_SSO_SERVICE_ID: '', VTC_SSO_PRIVATE_KEY: '' };
    expect(loadConfig({ ...DEV, ...empty }).vtcSso).toBeUndefined();
  });

  it('is on with all three', () => {
    expect(loadConfig({ ...DEV, ...VTC }).vtcSso).toEqual({
      baseUrl: 'https://sso.example.com/sso',
      serviceId: 'made-up-service',
      privateKey: SECRET,
    });
  });

  it.each([
    [['VTC_SSO_BASE_URL']],
    [['VTC_SSO_SERVICE_ID']],
    [['VTC_SSO_PRIVATE_KEY']],
    [['VTC_SSO_BASE_URL', 'VTC_SSO_SERVICE_ID']],
    [['VTC_SSO_BASE_URL', 'VTC_SSO_PRIVATE_KEY']],
    [['VTC_SSO_SERVICE_ID', 'VTC_SSO_PRIVATE_KEY']],
  ])('stops the server with only %s set, naming them without values', (names) => {
    const some = Object.fromEntries(names.map((name) => [name, VTC[name as keyof typeof VTC]]));
    const message = reasonOf({ ...DEV, PUBLIC_ORIGIN: VTC.PUBLIC_ORIGIN, ...some });
    expect(message).toMatch(/^VTC_SSO_BASE_URL, VTC_SSO_SERVICE_ID and VTC_SSO_PRIVATE_KEY/);
    expect(message).not.toContain('marked');
    expect(message).not.toContain('made-up');
    expect(message).not.toContain('sso.example.com');
  });

  it('takes an http address only for this computer', () => {
    for (const address of ['http://localhost:9000/sso', 'http://127.0.0.1:9000']) {
      const local = { ...VTC, VTC_SSO_BASE_URL: address, PUBLIC_ORIGIN: 'http://localhost:4322' };
      expect(loadConfig({ ...DEV, ...local }).vtcSso?.baseUrl).toBe(address);
    }
    for (const address of [
      'http://marked.example.com',
      'ftp://localhost/marked',
      'https://marked:marked@sso.example.com',
      'https://sso.example.com/?marked=1',
      'marked',
    ]) {
      const message = reasonOf({ ...DEV, ...VTC, VTC_SSO_BASE_URL: address });
      expect(message).toMatch(/^VTC_SSO_BASE_URL: /);
      expect(message).not.toContain('marked');
    }
    const message = reasonOf({ ...DEV, ...VTC, PUBLIC_ORIGIN: 'http://marked.example.com' });
    expect(message).toMatch(/^PUBLIC_ORIGIN or APP_ORIGIN: /);
    expect(message).not.toContain('marked');
  });

  it('needs an address of the app for the way back', () => {
    const message = reasonOf({ ...DEV, ...VTC, PUBLIC_ORIGIN: '' });
    expect(message).toMatch(/PUBLIC_ORIGIN or APP_ORIGIN/);
    expect(message).not.toContain('marked');
    const own = { ...DEV, ...VTC, PUBLIC_ORIGIN: '', APP_ORIGIN: 'https://studio.local:4422' };
    expect(loadConfig(own).vtcSso).toBeDefined();
  });

  it('is off in the demo, which has no address for other people', () => {    expect(loadConfig({ ...DEV, ...VTC, DEMO_AUTO_LOGIN: '1' }).vtcSso).toBeUndefined();
  });
});

describe('the secret for keys of plugins', () => {
  const DEV = { NODE_ENV: 'development', DATABASE_URL: 'postgres://nobody@localhost/none' };

  it('is not needed, also when the file names it with nothing after', () => {
    expect(loadConfig(DEV).PLUGIN_KEY_SECRET).toBeUndefined();
    expect(loadConfig({ ...DEV, PLUGIN_KEY_SECRET: '' }).PLUGIN_KEY_SECRET).toBeUndefined();
  });

  it('is taken with 64 hexadecimal digits', () => {
    for (const secret of ['0123456789abcdef'.repeat(4), 'ABCDEF0123456789'.repeat(4)])
      expect(loadConfig({ ...DEV, PLUGIN_KEY_SECRET: secret }).PLUGIN_KEY_SECRET).toBe(secret);
  });

  it.each(['marked', 'a'.repeat(63), 'a'.repeat(65), `${'a'.repeat(63)}g`, ` ${'a'.repeat(64)}`])(
    'stops the server without showing the value: %s',
    (secret) => {
      const message = reasonOf({ ...DEV, PLUGIN_KEY_SECRET: secret });
      expect(message).toMatch(/^PLUGIN_KEY_SECRET: /);
      expect(message).not.toContain(secret);
    },
  );
});

describe('settings that do not work', () => {
  it.each([
    [{ DATABASE_URL: '' }, /^DATABASE_URL: is required/],
    [{ DATABASE_URL: SECRET }, /^DATABASE_URL: is not an address/],
    [{ S3_BUCKET: '' }, /^S3_BUCKET: is required/],
    [{ S3_ACCESS_KEY_ID: SECRET }, /S3_SECRET_ACCESS_KEY: set both/],
    [{ S3_SECRET_ACCESS_KEY: SECRET }, /S3_ACCESS_KEY_ID/],
    [{ S3_ENDPOINT: SECRET }, /^S3_ENDPOINT/],
    [{ S3_PREFIX: `../${SECRET}` }, /^S3_PREFIX/],
    [{ S3_CACHE_MB: '-1' }, /^S3_CACHE_MB/],
    [{ STORAGE_DRIVER: SECRET }, /^STORAGE_DRIVER/],
    [{ PSD_PICK_DAYS: '0' }, /^PSD_PICK_DAYS/],
    [{ SIGNUP_CODE: 'marked' }, /^SIGNUP_CODE/],
    [{ PUBLIC_ORIGIN: SECRET }, /^PUBLIC_ORIGIN/],
  ])('are named without repeating them: %o', (change, reason) => {
    const message = reasonOf({ ...S3, ...change } as Record<string, string>);
    expect(message).toMatch(reason);
    expect(message).not.toContain('marked');
  });

  it('are not needed for files on this computer, and the SDK may find keys by itself', () => {
    expect(loadConfig({ ...S3, STORAGE_DRIVER: '' }).s3).toBeUndefined();
    expect(loadConfig({ ...S3, S3_PREFIX: 'team/app' }).s3).toEqual({
      endpoint: undefined,
      region: 'us-east-1',
      bucket: 'bucket',
      prefix: 'team/app/',
      credentials: undefined,
      forcePathStyle: false,
    });
  });

  it.each([
    [{ DATABASE_URL: '' }, 'DATABASE_URL'],
    [{ S3_BUCKET: '' }, 'S3_BUCKET'],
    [{ S3_ENDPOINT: 'http://127.0.0.1:9' }, 'S3_ENDPOINT'],
    [{ PLUGIN_KEY_SECRET: SECRET }, 'PLUGIN_KEY_SECRET'],
  ])(
    'stop the server with a clear reason: %o',
    async (change, name) => {
      const server = spawn(process.execPath, ['--import', 'tsx', 'src/main.ts'], {
        cwd: resolve(import.meta.dirname, '../..'),
        env: {
          PATH: process.env.PATH,
          ENV_FILE: '/nowhere',
          ...S3,
          DATABASE_URL: `${SERVER_URL}/postgres`,
          DATA_DIR: folder(),
          S3_ACCESS_KEY_ID: SECRET,
          S3_SECRET_ACCESS_KEY: SECRET,
          PUBLIC_ORIGIN: 'https://marked.example.com',
          SIGNUP_CODE: SECRET,
          ...change,
        },
      });
      let output = '';
      for (const stream of [server.stdout, server.stderr])
        stream.on('data', (data) => (output += String(data)));
      expect(await new Promise((done) => server.once('close', done))).toBe(1);
      expect(output).toContain(name);
      expect(output).not.toContain('marked');
      expect(output).not.toMatch(/\n\s+at /);
    },
    30_000,
  );
});

it('demo people keep their files when their address changes', async () => {
  const { db, sql, url } = await openTestDatabase('design_studio_demo_test');
  const old = [1, 2].map((index) => ({
    email: `demo${index}@old.example.org`,
    name: `Demo ${index}`,
  }));
  const people = await db.insert(users).values(old).returning();
  // Somebody else with a similar address is not a demo person.
  await db.insert(users).values({ email: 'demo3@old.example.org', name: 'Dana' });
  await db.insert(files).values({ ownerId: people[0]!.id, name: 'Kept' });
  const config = loadConfig({
    NODE_ENV: 'development',
    DATABASE_URL: url,
    DATA_DIR: folder(),
    DEMO_AUTO_LOGIN: '1',
  });
  const app = await buildApp({ config, db, logStream: { write: () => {} } });
  for (let round = 0; round < 2; round += 1)
    for (const as of [1, 2, 3])
      expect((await app.inject(`/api/auth/demo-login?as=${as}`)).statusCode).toBe(200);
  const demo = await db.select().from(users).where(like(users.email, 'demo%@example.com'));
  expect(demo).toHaveLength(3);
  expect(demo.find(({ email }) => email === 'demo1@example.com')!.id).toBe(people[0]!.id);
  expect(await db.select().from(files).where(eq(files.ownerId, people[0]!.id))).toHaveLength(1);
  expect(await db.select().from(users)).toHaveLength(4);
  await app.close();
  await closeDatabase(sql);
});
