import postgres from 'postgres';
import { migrate } from 'drizzle-orm/postgres-js/migrator';
import { drizzle, type PostgresJsDatabase } from 'drizzle-orm/postgres-js';
import * as schema from './schema.js';

export type Database = PostgresJsDatabase<typeof schema>;
export type SqlClient = ReturnType<typeof postgres>;

export function createDatabase(databaseUrl = process.env.DATABASE_URL ?? 'postgres://design_studio:design_studio@localhost:5433/design_studio'): { db: Database; sql: SqlClient } {
  const sql = postgres(databaseUrl, { max: Number(process.env.DB_POOL_MAX ?? 10), connect_timeout: 10 });
  return { db: drizzle(sql, { schema }), sql };
}

export async function migrateDatabase(db: Database): Promise<void> { await migrate(db, { migrationsFolder: new URL('./migrations', import.meta.url).pathname }); }
export async function closeDatabase(sql: SqlClient): Promise<void> { await sql.end({ timeout: 5 }); }
