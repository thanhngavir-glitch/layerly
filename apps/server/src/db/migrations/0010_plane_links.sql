CREATE TABLE IF NOT EXISTS "plane_links" (
  "code" text PRIMARY KEY NOT NULL,
  "file_id" uuid REFERENCES "files"("id") ON DELETE cascade,
  "node_id" text,
  "psd_id" uuid REFERENCES "psd_assets"("id") ON DELETE cascade,
  "task_id" text NOT NULL,
  "task_key" text NOT NULL,
  "task_name" text NOT NULL,
  "task_url" text,
  "plane_link_id" text,
  "workspace_id" text NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "plane_links_one_target" CHECK (
    ("file_id" IS NOT NULL AND "node_id" IS NOT NULL AND "psd_id" IS NULL)
    OR ("psd_id" IS NOT NULL AND "file_id" IS NULL AND "node_id" IS NULL)
  )
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "plane_links_scene_task_unique" ON "plane_links" ("file_id", "node_id", "task_id");
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "plane_links_psd_task_unique" ON "plane_links" ("psd_id", "task_id");
