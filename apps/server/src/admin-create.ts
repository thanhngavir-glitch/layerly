import { loadEnv } from '../env.mjs';
import { createDatabase, closeDatabase, migrateDatabase } from './db/index.js';
import { users } from './db/schema.js';
import { eq } from 'drizzle-orm';
import { AuthService, storedName } from './modules/auth/service.js';
import { loadConfig } from './config.js';
const email = process.argv[2]?.trim().toLowerCase();
if (!email) {
  console.error('Usage: pnpm admin:create <email>');
  process.exit(1);
}
loadEnv();
const config = loadConfig({ ...process.env, NODE_ENV: 'development' });
const { db, sql } = createDatabase(config.DATABASE_URL);
try {
  await migrateDatabase(db);
  const existing = (await db.select().from(users).where(eq(users.email, email)).limit(1))[0];
  let user = existing;
  if (!user)
    user = (
      await db
        .insert(users)
        .values({ email, name: storedName(email.split('@')[0]!), isAdmin: true })
        .returning()
    )[0];
  else if (!user.isAdmin)
    user = (
      await db.update(users).set({ isAdmin: true }).where(eq(users.id, user.id)).returning()
    )[0];
  const auth = new AuthService(db, config);
  const link = await auth.createResetToken(user!.id);
  console.log(`Admin ready for ${email}`);
  console.log(
    `Set password: ${config.shareOrigin ?? 'http://localhost:4322'}/reset-password?token=${link!.token}`,
  );
} finally {
  await closeDatabase(sql);
}
