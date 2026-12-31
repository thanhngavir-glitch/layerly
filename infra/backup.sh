#!/usr/bin/env bash
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
BACKUP_DIR="${BACKUP_DIR:-./backups}"
DATA_DIR="${DATA_DIR:-./data}"
# DUMP_COMMAND prints the dump, for a database that cannot be reached from here.
if [ -z "${DUMP_COMMAND:-}" ]; then DATABASE_URL="${DATABASE_URL:?DATABASE_URL is required}"; fi
export KEEP="${KEEP:-14}"
case "$KEEP" in '' | 0* | *[!0-9]*) echo "KEEP is not a number of backups" >&2; exit 1 ;; esac
STAMP="$(date -u +%Y%m%dT%H%M%SZ)"
TARGET="$BACKUP_DIR/$STAMP"

# With Docker, STORAGE_COMMAND runs it inside of the container.
storage() {
  if [ -n "${STORAGE_COMMAND:-}" ]; then $STORAGE_COMMAND "$@"; else node "$ROOT/apps/server/dist/storage-admin.js" "$@"; fi
}

mkdir -p "$TARGET"
# Half a backup would count as one, and push out one that works.
trap 'rm -rf "$TARGET"' EXIT
# Documents can change their snapshot while the database is being saved. One of the two times
# finds every snapshot that the saved database names.
if [ "${STORAGE_DRIVER:-local}" = s3 ]; then storage backup-snapshots "$STAMP" </dev/null; fi
if [ -n "${DUMP_COMMAND:-}" ]; then
  $DUMP_COMMAND >"$TARGET/database.dump"
else
  pg_dump "$DATABASE_URL" --format=custom --file="$TARGET/database.dump"
fi
if [ "${STORAGE_DRIVER:-local}" = s3 ]; then
  storage backup "$STAMP" <"$TARGET/database.dump"
elif [ -z "${DATABASE_ONLY:-}" ]; then
  tar --create --file="$TARGET/files.tar" --exclude='derived' -C "$DATA_DIR" .
fi
trap - EXIT
find "$BACKUP_DIR" -mindepth 1 -maxdepth 1 -type d -print | sort -r | awk -v keep="$KEEP" 'NR > keep' | while IFS= read -r old_backup; do rm -rf "$old_backup"; done
printf 'backup=%s\n' "$TARGET"
