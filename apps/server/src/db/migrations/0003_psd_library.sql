CREATE TABLE IF NOT EXISTS "projects" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "name" text NOT NULL,
  "created_by" uuid REFERENCES "users"("id") ON DELETE set null,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  "deleted_at" timestamp with time zone
);
CREATE INDEX IF NOT EXISTS "projects_name_idx" ON "projects" ("name");
CREATE TABLE IF NOT EXISTS "psd_assets" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "project_id" uuid NOT NULL REFERENCES "projects"("id") ON DELETE cascade,
  "name" text NOT NULL,
  "hash" text NOT NULL,
  "size" bigint NOT NULL,
  "status" text DEFAULT 'queued' NOT NULL,
  "error" text,
  "attempts" integer DEFAULT 0 NOT NULL,
  "width" integer,
  "height" integer,
  "layer_count" integer,
  "group_count" integer,
  "uploaded_by" uuid REFERENCES "users"("id") ON DELETE set null,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  "deleted_at" timestamp with time zone
);
CREATE UNIQUE INDEX IF NOT EXISTS "psd_assets_name_unique" ON "psd_assets" ("project_id", "name") WHERE "deleted_at" IS NULL;
CREATE INDEX IF NOT EXISTS "psd_assets_queue_idx" ON "psd_assets" ("status", "updated_at");
CREATE INDEX IF NOT EXISTS "psd_assets_hash_idx" ON "psd_assets" ("hash");
CREATE TABLE IF NOT EXISTS "psd_layers" (
  "asset_id" uuid NOT NULL REFERENCES "psd_assets"("id") ON DELETE cascade,
  "node_id" integer NOT NULL,
  "parent_id" integer,
  "name" text NOT NULL,
  "kind" text NOT NULL,
  "picture_hash" text,
  CONSTRAINT "psd_layers_pkey" PRIMARY KEY ("asset_id", "node_id")
);
