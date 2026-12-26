import postgres from 'postgres';
import { loadEnv } from '../../env.mjs';
import { createDatabase, migrateDatabase, type Database, type SqlClient } from '../db/index.js';

/** The tests make databases of their own next to the one the app uses on this computer. */
function findServer(): string {
  loadEnv();
  const { TEST_POSTGRES_URL, DATABASE_URL } = process.env;
  const address = TEST_POSTGRES_URL || DATABASE_URL;
  if (!address)
    throw new Error(
      'TEST_POSTGRES_URL: is required, for example in .env. `pnpm demo` writes DATABASE_URL there, which works as well.',
    );
  const { protocol, username, password, host } = new URL(address);
  return `${protocol}//${username}${password ? `:${password}` : ''}@${host}`;
}
export const SERVER_URL = findServer();

/** Every suite owns a database, so running tests never touches the demo data. */
export async function openTestDatabase(
  name: string,
): Promise<{ db: Database; sql: SqlClient; url: string }> {
  const admin = postgres(`${SERVER_URL}/postgres`);
  try {
    await admin.unsafe(`CREATE DATABASE ${name}`);
  } catch (error) {
    if ((error as { code?: string }).code !== '42P04') throw error;
  } finally {
    await admin.end();
  }
  const url = `${SERVER_URL}/${name}`;
  const { db, sql } = createDatabase(url);
  await migrateDatabase(db);
  await sql`TRUNCATE users, sessions, password_reset_tokens, files, doc_updates, doc_snapshots, comment_threads, comments, notifications, projects CASCADE`;
  return { db, sql, url };
}

/**
 * Empties these tables and everything that belongs to them, also while an app is still busy with
 * them. Truncating would lock whole tables in another order than the app does, and then both wait
 * for each other. For the same reason one table comes after the other.
 */
export async function emptyTables(sql: SqlClient, ...tables: string[]): Promise<void> {
  for (const table of tables) await sql`DELETE FROM ${sql(table)}`;
}
