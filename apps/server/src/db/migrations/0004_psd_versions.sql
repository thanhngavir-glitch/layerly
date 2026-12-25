ALTER TABLE "psd_assets" ADD COLUMN IF NOT EXISTS "version" integer DEFAULT 1 NOT NULL;
CREATE TABLE IF NOT EXISTS "psd_versions" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "asset_id" uuid NOT NULL REFERENCES "psd_assets"("id") ON DELETE cascade,
  "number" integer NOT NULL,
  "hash" text NOT NULL,
  "size" bigint NOT NULL,
  "source" text NOT NULL,
  "restored_from" integer,
  "is_conflict" boolean DEFAULT false NOT NULL,
  "created_by" uuid REFERENCES "users"("id") ON DELETE set null,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS "psd_versions_number_unique" ON "psd_versions" ("asset_id", "number");
CREATE INDEX IF NOT EXISTS "psd_versions_hash_idx" ON "psd_versions" ("hash");
INSERT INTO "psd_versions" ("asset_id", "number", "hash", "size", "source", "created_by", "created_at")
  SELECT "id", 1, "hash", "size", 'upload', "uploaded_by", "created_at" FROM "psd_assets"
  ON CONFLICT DO NOTHING;
CREATE TABLE IF NOT EXISTS "psd_links" (
  "id" uuid PRIMARY KEY NOT NULL,
  "user_id" uuid NOT NULL REFERENCES "users"("id") ON DELETE cascade,
  "asset_id" uuid NOT NULL REFERENCES "psd_assets"("id") ON DELETE cascade,
  "hash" text,
  "seen_at" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE INDEX IF NOT EXISTS "psd_links_asset_idx" ON "psd_links" ("asset_id");
CREATE INDEX IF NOT EXISTS "psd_links_user_idx" ON "psd_links" ("user_id");
CREATE TABLE IF NOT EXISTS "psd_edits" (
  "asset_id" uuid NOT NULL REFERENCES "psd_assets"("id") ON DELETE cascade,
  "user_id" uuid NOT NULL REFERENCES "users"("id") ON DELETE cascade,
  "started_at" timestamp with time zone DEFAULT now() NOT NULL,
  "active_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "psd_edits_pkey" PRIMARY KEY ("asset_id", "user_id")
);
CREATE TABLE IF NOT EXISTS "psd_notices" (
  "user_id" uuid NOT NULL REFERENCES "users"("id") ON DELETE cascade,
  "asset_id" uuid NOT NULL REFERENCES "psd_assets"("id") ON DELETE cascade,
  "kind" text NOT NULL,
  "version_id" uuid NOT NULL REFERENCES "psd_versions"("id") ON DELETE cascade,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "read_at" timestamp with time zone,
  CONSTRAINT "psd_notices_pkey" PRIMARY KEY ("user_id", "asset_id", "kind")
);
