CREATE TABLE IF NOT EXISTS "psd_effects" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "asset_id" uuid NOT NULL REFERENCES "psd_assets"("id") ON DELETE cascade,
  "kind" text NOT NULL,
  "name" text NOT NULL,
  "look" jsonb NOT NULL,
  "facts" jsonb NOT NULL,
  "created_by" uuid REFERENCES "users"("id") ON DELETE set null,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "deleted_at" timestamp with time zone
);
CREATE INDEX IF NOT EXISTS "psd_effects_asset_idx" ON "psd_effects" ("asset_id");
CREATE TABLE IF NOT EXISTS "psd_effect_files" (
  "effect_id" uuid NOT NULL REFERENCES "psd_effects"("id") ON DELETE cascade,
  "place" integer NOT NULL,
  "role" text NOT NULL,
  "name" text NOT NULL,
  "hash" text NOT NULL,
  "size" bigint NOT NULL,
  "type" text NOT NULL,
  PRIMARY KEY ("effect_id", "place")
);
CREATE INDEX IF NOT EXISTS "psd_effect_files_hash_idx" ON "psd_effect_files" ("hash");
