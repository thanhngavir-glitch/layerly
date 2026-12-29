CREATE TABLE IF NOT EXISTS "plane_connection" (
  "id" integer PRIMARY KEY DEFAULT 1 NOT NULL CHECK ("id" = 1),
  "address" text NOT NULL,
  "encrypted_key" text NOT NULL,
  "workspace_id" text NOT NULL
);
