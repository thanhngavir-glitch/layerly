#!/usr/bin/env bash
set -euo pipefail
BACKUP_DIR="${BACKUP_DIR:-./backups}"
DATA_DIR="${DATA_DIR:-./data}"
DATABASE_URL="${DATABASE_URL:?DATABASE_URL is required}"
KEEP="${KEEP:-14}"
STAMP="$(date -u +%Y%m%dT%H%M%SZ)"
TARGET="$BACKUP_DIR/$STAMP"
mkdir -p "$TARGET"
pg_dump "$DATABASE_URL" --format=custom --file="$TARGET/database.dump"
tar --create --file="$TARGET/files.tar" --exclude='derived' -C "$DATA_DIR" .
find "$BACKUP_DIR" -mindepth 1 -maxdepth 1 -type d -print | sort -r | awk -v keep="$KEEP" 'NR > keep' | while IFS= read -r old_backup; do rm -rf "$old_backup"; done
printf 'backup=%s\n' "$TARGET"
