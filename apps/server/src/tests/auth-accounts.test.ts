import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import postgres from 'postgres';
import { eq } from 'drizzle-orm';
import {
  closeDatabase,
  createDatabase,
  migrateDatabase,
  type Database,
  type SqlClient,
} from '../db/index.js';
import { users, sessions } from '../db/schema.js';
import { AuthService } from '../modules/auth/service.js';
import { loadConfig } from '../config.js';
import { SERVER_URL } from './test-database.js';
let db: Database;
let sql: SqlClient;
let auth: AuthService;
const config = loadConfig({
  NODE_ENV: 'development',
  DATABASE_URL: SERVER_URL,
  ALLOWED_EMAIL_DOMAINS: '',
  LOGIN_EMAIL_MAX: '20',
  LOGIN_IP_MAX: '100',
});
beforeAll(async () => {
  const admin = postgres(`${SERVER_URL}/postgres`);
  try {
    await admin`CREATE DATABASE design_studio_auth_test`;
  } catch (error) {
    if ((error as { code?: string }).code !== '42P04') throw error;
  }
  await admin.end();
  ({ db, sql } = createDatabase(`${SERVER_URL}/design_studio_auth_test`));
  await migrateDatabase(db);
  await db.delete(sessions);
  await db.delete(users);
  auth = new AuthService(db, config);
});
afterAll(async () => {
  await db.delete(sessions);
  await db.delete(users);
  await closeDatabase(sql);
});
describe('application accounts', () => {
  it('makes exactly one concurrent first signup an admin', async () => {
    const [a, b] = await Promise.all([
      auth.signup('first-a@example.com', 'A', 'password-a', '10.0.0.1'),
      auth.signup('first-b@example.com', 'B', 'password-b', '10.0.0.2'),
    ]);
    expect([a, b].filter((result) => 'user' in result && result.user.isAdmin)).toHaveLength(1);
  });
  it('rejects duplicate signup and uses one generic login error', async () => {
    const duplicate = await auth.signup('first-a@example.com', 'Again', 'password-a', '10.0.0.3');
    expect(duplicate).toEqual({ error: 'email-used' });
    const unknown = await auth.login('nobody@example.com', 'wrongpass', '10.0.0.4');
    const wrong = await auth.login('first-a@example.com', 'wrongpass', '10.0.0.5');
    expect(unknown).toEqual({ error: 'invalid-password' });
    expect(wrong).toEqual({ error: 'invalid-password' });
  });
  it('does not disable or demote the last admin', async () => {
    const admin = (await db.select().from(users).where(eq(users.isAdmin, true)).limit(1))[0]!;
    expect(await auth.setAdmin(admin.id, false)).toBe(false);
    expect(await auth.setDisabled(admin.id, true)).toBe(false);
  });
  it('rejects short passwords', async () => {
    const result = await auth.signup(`short-${Date.now()}@example.com`, 'Short', '123', '10.0.0.8');
    expect('error' in result && result.error).toBe('password-too-short');
  });
});
