CREATE TABLE IF NOT EXISTS "opened_files" (
  "user_id" uuid NOT NULL REFERENCES "users"("id") ON DELETE cascade,
  "file_id" uuid REFERENCES "files"("id") ON DELETE cascade,
  "psd_id" uuid REFERENCES "psd_assets"("id") ON DELETE cascade,
  "opened_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "opened_files_one_target" CHECK (("file_id" IS NULL) <> ("psd_id" IS NULL))
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "opened_files_file_unique" ON "opened_files" ("user_id", "file_id");
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "opened_files_psd_unique" ON "opened_files" ("user_id", "psd_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "opened_files_user_idx" ON "opened_files" ("user_id", "opened_at");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "opened_files_file_idx" ON "opened_files" ("file_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "opened_files_psd_idx" ON "opened_files" ("psd_id");
