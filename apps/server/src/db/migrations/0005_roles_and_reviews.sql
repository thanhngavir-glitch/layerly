ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "role" text DEFAULT 'art' NOT NULL
  CONSTRAINT "users_role_known" CHECK ("role" IN ('boss', 'lead', 'dev', 'art'));
ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "reviews_seen_at" timestamp with time zone;
CREATE TABLE IF NOT EXISTS "psd_comment_threads" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "version_id" uuid NOT NULL REFERENCES "psd_versions"("id") ON DELETE cascade,
  "x" double precision,
  "y" double precision,
  "resolved_at" timestamp with time zone,
  "resolved_by" uuid REFERENCES "users"("id") ON DELETE set null,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "psd_comment_threads_place" CHECK (
    ("x" IS NULL AND "y" IS NULL) OR ("x" BETWEEN 0 AND 1 AND "y" BETWEEN 0 AND 1)
  )
);
CREATE INDEX IF NOT EXISTS "psd_comment_threads_version_idx" ON "psd_comment_threads" ("version_id", "created_at");
CREATE TABLE IF NOT EXISTS "psd_comments" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "thread_id" uuid NOT NULL REFERENCES "psd_comment_threads"("id") ON DELETE cascade,
  "author_id" uuid NOT NULL REFERENCES "users"("id") ON DELETE cascade,
  "body" text NOT NULL,
  "mentions" jsonb DEFAULT '[]'::jsonb NOT NULL,
  "edited_at" timestamp with time zone,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE INDEX IF NOT EXISTS "psd_comments_thread_idx" ON "psd_comments" ("thread_id", "created_at");
CREATE TABLE IF NOT EXISTS "psd_comment_notices" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "user_id" uuid NOT NULL REFERENCES "users"("id") ON DELETE cascade,
  "comment_id" uuid NOT NULL REFERENCES "psd_comments"("id") ON DELETE cascade,
  "kind" text NOT NULL,
  "read_at" timestamp with time zone,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS "psd_comment_notices_user_comment_unique" ON "psd_comment_notices" ("user_id", "comment_id");
CREATE INDEX IF NOT EXISTS "psd_comment_notices_user_idx" ON "psd_comment_notices" ("user_id", "created_at");
ALTER TABLE "psd_versions" ADD COLUMN IF NOT EXISTS "picked_at" timestamp with time zone;
ALTER TABLE "psd_versions" ADD COLUMN IF NOT EXISTS "picked_by" uuid REFERENCES "users"("id") ON DELETE set null;
ALTER TABLE "psd_versions" ADD COLUMN IF NOT EXISTS "expires_at" timestamp with time zone;
CREATE UNIQUE INDEX IF NOT EXISTS "psd_versions_picked_unique" ON "psd_versions" ("asset_id") WHERE "picked_at" IS NOT NULL;
CREATE TABLE IF NOT EXISTS "psd_past_contents" (
  "asset_id" uuid NOT NULL REFERENCES "psd_assets"("id") ON DELETE cascade,
  "hash" text NOT NULL,
  "fingerprint" jsonb,
  PRIMARY KEY ("asset_id", "hash")
);
CREATE TABLE IF NOT EXISTS "psd_unused_contents" (
  "hash" text PRIMARY KEY NOT NULL
);
