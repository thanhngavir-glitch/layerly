import { defineConfig } from 'drizzle-kit';
import { loadEnv } from './env.mjs';

loadEnv();
export default defineConfig({
  schema: './src/db/schema.ts',
  out: './src/db/migrations',
  dialect: 'postgresql',
  // Only commands that open the database need it. Writing a migration does not.
  dbCredentials: { url: process.env.DATABASE_URL ?? '' },
});
