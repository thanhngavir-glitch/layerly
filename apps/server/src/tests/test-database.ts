import postgres from 'postgres';
import { createDatabase, migrateDatabase, type Database, type SqlClient } from '../db/index.js';

export const SERVER_URL =
  process.env.TEST_POSTGRES_URL ?? 'postgres://design_studio@localhost:5433';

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
