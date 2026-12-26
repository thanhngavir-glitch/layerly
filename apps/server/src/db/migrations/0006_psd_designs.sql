CREATE TABLE IF NOT EXISTS "psd_designs" (
  "asset_id" uuid PRIMARY KEY NOT NULL REFERENCES "psd_assets"("id") ON DELETE cascade,
  "file_id" uuid NOT NULL REFERENCES "files"("id") ON DELETE cascade,
  "base_hash" text NOT NULL,
  "base_version" integer NOT NULL,
  "baseline" jsonb NOT NULL,
  "pending" jsonb,
  "saved_by" uuid REFERENCES "users"("id") ON DELETE set null,
  "saved_at" timestamp with time zone,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS "psd_designs_file_unique" ON "psd_designs" ("file_id");
CREATE INDEX IF NOT EXISTS "psd_designs_base_idx" ON "psd_designs" ("base_hash");
