ALTER TABLE "plane_links" ADD COLUMN IF NOT EXISTS "task_status" jsonb;
--> statement-breakpoint
ALTER TABLE "plane_links" ADD COLUMN IF NOT EXISTS "checked_at" timestamp with time zone;
--> statement-breakpoint
ALTER TABLE "plane_links" ADD COLUMN IF NOT EXISTS "taken_version" integer;
--> statement-breakpoint
ALTER TABLE "plane_links" ADD COLUMN IF NOT EXISTS "taken_at" timestamp with time zone;
--> statement-breakpoint
ALTER TABLE "plane_links" ADD COLUMN IF NOT EXISTS "replaced_version" integer;
--> statement-breakpoint
ALTER TABLE "plane_links" ADD COLUMN IF NOT EXISTS "replaced_at" timestamp with time zone;
--> statement-breakpoint
ALTER TABLE "plane_links" ADD COLUMN IF NOT EXISTS "replaced_by" uuid REFERENCES "users"("id") ON DELETE set null;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "plane_changes" (
  "id" uuid PRIMARY KEY NOT NULL,
  "code" text NOT NULL REFERENCES "plane_links"("code") ON DELETE cascade,
  "from_version" integer NOT NULL,
  "to_version" integer NOT NULL,
  "sent_at" timestamp with time zone,
  "url" text
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "plane_changes_version_unique" ON "plane_changes" ("code", "to_version");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "psd_version_layers" (
  "asset_id" uuid NOT NULL REFERENCES "psd_assets"("id") ON DELETE cascade,
  "number" integer NOT NULL,
  "created_at" timestamp with time zone NOT NULL,
  "layers" text,
  CONSTRAINT "psd_version_layers_pk" PRIMARY KEY ("asset_id", "number")
);
