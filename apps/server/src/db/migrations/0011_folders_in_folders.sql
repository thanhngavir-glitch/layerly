-- A version of the app that does not know this column shows all folders side by side, and deletes
-- them one by one. What was in a folder that it removes for good becomes a folder at the top.
ALTER TABLE "projects" ADD COLUMN IF NOT EXISTS "parent_id" uuid REFERENCES "projects"("id") ON DELETE set null;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "projects_parent_idx" ON "projects" ("parent_id");
