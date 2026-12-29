ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "vtc_user_id" text;
CREATE UNIQUE INDEX IF NOT EXISTS "users_vtc_user_id_unique" ON "users" ("vtc_user_id");
