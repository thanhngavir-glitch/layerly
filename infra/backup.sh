#!/usr/bin/env bash
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
BACKUP_DIR="${BACKUP_DIR:-./backups}"
DATA_DIR="${DATA_DIR:-./data}"
DATABASE_URL="${DATABASE_URL:?DATABASE_URL is required}"
export KEEP="${KEEP:-14}"
STAMP="$(date -u +%Y%m%dT%H%M%SZ)"
TARGET="$BACKUP_DIR/$STAMP"

# With Docker, STORAGE_COMMAND runs it inside of the container.
storage() {
  if [ -n "${STORAGE_COMMAND:-}" ]; then $STORAGE_COMMAND "$@"; else node "$ROOT/apps/server/dist/storage-admin.js" "$@"; fi
}

mkdir -p "$TARGET"
# Documents can change their snapshot while the database is being saved. One of the two times
# finds every snapshot that the saved database names.
if [ "${STORAGE_DRIVER:-local}" = s3 ]; then storage backup-snapshots "$STAMP" </dev/null; fi
pg_dump "$DATABASE_URL" --format=custom --file="$TARGET/database.dump"
if [ "${STORAGE_DRIVER:-local}" = s3 ]; then
  storage backup "$STAMP" <"$TARGET/database.dump"
else
  tar --create --file="$TARGET/files.tar" --exclude='derived' -C "$DATA_DIR" .
fi
find "$BACKUP_DIR" -mindepth 1 -maxdepth 1 -type d -print | sort -r | awk -v keep="$KEEP" 'NR > keep' | while IFS= read -r old_backup; do rm -rf "$old_backup"; done
printf 'backup=%s\n' "$TARGET"
