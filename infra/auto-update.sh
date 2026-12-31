#!/usr/bin/env bash
# Brings the app on this server to the newest published image. `auto-update.sh install` makes it
# run every few minutes, see "Tự cập nhật" in README.md. It backs up the database first, and goes
# back when the new version does not become healthy.
set -euo pipefail
cd "$(dirname "$0")"

say() { printf '%s\n' "$*"; }
stop() {
  printf '%s\n' "$*" >&2
  exit 1
}
setting() { sed -n "s/^$1=//p" .env | tail -n 1; }

[ -f .env ] || stop "infra/.env is missing"
UPDATE_IMAGE="${UPDATE_IMAGE:-$(setting UPDATE_IMAGE)}"
UPDATE_DIR="${UPDATE_DIR:-/var/lib/layerly}"
UPDATE_TIMEOUT="${UPDATE_TIMEOUT:-300}"
UPDATE_POLL="${UPDATE_POLL:-3}"
COMPOSE_FILE="${COMPOSE_FILE:-$(setting COMPOSE_FILE)}"
export COMPOSE_FILE="${COMPOSE_FILE:-docker-compose.yml}"
# Compose would take this one before the line in .env, which is the one that gets changed here.
unset APP_IMAGE
PREVIOUS=layerly:previous

[ -n "$UPDATE_IMAGE" ] || stop "UPDATE_IMAGE is empty in infra/.env, so there is nothing to follow"

container() { docker compose ps --all --quiet app; }
image_id() { docker image inspect --format '{{.Id}}' "$1"; }
kept() { cat "$UPDATE_DIR/$1" 2>/dev/null || true; }

# Takes two lists of files, the first one divided by `:` and the second one by `,`.
are_same_files() {
  local -a ours theirs
  local i
  IFS=: read -r -a ours <<<"$1"
  IFS=, read -r -a theirs <<<"$2"
  [ "${#ours[@]}" = "${#theirs[@]}" ] || return 1
  for i in "${!ours[@]}"; do [ "${ours[$i]}" -ef "${theirs[$i]}" ] || return 1; done
}

# With another project or folder Compose would start a second app next to the real one, with
# volumes that are new and empty.
check_app() {
  local id files
  id="$(container)"
  [ -n "$id" ] || stop "No app was started with $COMPOSE_FILE. Start it once with: docker compose -f infra/docker-compose.yml up -d"
  files="$(docker inspect --format '{{index .Config.Labels "com.docker.compose.project.config_files"}}' "$id")"
  are_same_files "$COMPOSE_FILE" "$files" ||
    stop "The app was started with other files. If they are right, put this in infra/.env: COMPOSE_FILE=${files//,/:}"
  case "$(docker inspect --format '{{.State.Status}}' "$id")" in
    running | restarting) ;;
    *) stop "The app is stopped, so it is left alone" ;;
  esac
}

# The line stays in .env, so that `docker compose up -d` by hand starts the same version.
use_image() {
  local env_file next
  env_file="$(readlink -f .env)" || return
  next="$env_file.next"
  # A copy first: it has the rights of the file, which holds passwords.
  cp -p "$env_file" "$next" || return
  image="$1" awk '
    /^APP_IMAGE=/ { if (!done) print "APP_IMAGE=" ENVIRON["image"]; done = 1; next }
    { print }
    END { if (!done) print "APP_IMAGE=" ENVIRON["image"] }' "$env_file" >"$next" || return
  mv "$next" "$env_file"
}

is_healthy() {
  local id state deadline=$((SECONDS + UPDATE_TIMEOUT))
  while [ "$SECONDS" -lt "$deadline" ]; do
    id="$(container)" || return
    state="$(docker inspect --format '{{.State.Health.Status}} {{.RestartCount}}' "$id")" || return
    [ "${state% *}" != healthy ] || return 0
    # An app that ends again and again does not need the whole time.
    [ "${state#* }" -lt 3 ] || return 1
    sleep "$UPDATE_POLL"
  done
  return 1
}

# Only the app: PostgreSQL keeps running.
start() {
  use_image "$1" && docker compose up --detach --no-build --no-deps --pull never app && is_healthy
}

# The settings come from the container, because they are what the app really uses.
app_setting() {
  docker inspect --format '{{range .Config.Env}}{{println .}}{{end}}' "$(container)" | sed -n "s/^$1=//p"
}
dump_database() {
  app_setting DATABASE_URL |
    docker compose exec -T postgres sh -c 'IFS= read -r url; exec pg_dump "$url" --format=custom'
}
back_up() {
  local driver
  driver="$(app_setting STORAGE_DRIVER)" || return
  export -f container app_setting dump_database
  # An update does not change files, so they are left out. S3 keeps its own copy of the database.
  DUMP_COMMAND=dump_database DATABASE_ONLY=1 BACKUP_DIR="$UPDATE_DIR/backups" STORAGE_DRIVER="$driver" \
    STORAGE_COMMAND='docker compose exec -T app node apps/server/dist/storage-admin.js' \
    bash ./backup.sh
}

# Removes what is older than the version before, which stays to go back to.
clean_up() {
  local old id
  for old in $(kept failed) $(kept older); do
    id="$(image_id "$old" 2>/dev/null)" || continue
    if [ "$id" != "$(image_id "$1")" ] && [ "$id" != "$(image_id "$PREVIOUS")" ]; then
      docker image rm "$old" >/dev/null 2>&1 || true
    fi
  done
  rm -f "$UPDATE_DIR/failed" "$UPDATE_DIR/older"
}

switch_to() {
  # It is marked as failed already when this script was interrupted on its way back.
  if [ "$1" != "$(kept failed)" ]; then
    if start "$1"; then
      rm -f "$UPDATE_DIR/pending"
      clean_up "$1"
      say "Updated to $1"
      return
    fi
    docker compose logs --no-color --tail 40 app >&2 || true
    printf '%s\n' "$1" >"$UPDATE_DIR/failed"
  fi
  say "$1 did not become healthy. Going back." >&2
  if start "$PREVIOUS"; then
    rm -f "$UPDATE_DIR/pending"
    stop "The version before runs again. The one that failed is not tried again, only the next one."
  fi
  rm -f "$UPDATE_DIR/pending"
  stop "THE APP IS DOWN. The version before does not start either. Its database is in $UPDATE_DIR/backups"
}

update() {
  local now target repository
  check_app
  docker pull --quiet "$UPDATE_IMAGE" >/dev/null || stop "Could not get $UPDATE_IMAGE. Nothing was changed."
  # The exact version, because the name means another one after every merge.
  repository="$UPDATE_IMAGE"
  case "${repository##*/}" in *:*) repository="${repository%:*}" ;; esac
  target="$(docker image inspect --format '{{range .RepoDigests}}{{println .}}{{end}}' "$UPDATE_IMAGE" |
    awk -v start="$repository@" 'index($0, start) == 1 && !found { print; found = 1 }')"
  [ -n "$target" ] || stop "$UPDATE_IMAGE has no digest"

  now="$(docker inspect --format '{{.Image}}' "$(container)")"
  if [ "$(image_id "$target")" = "$now" ]; then
    say "Up to date"
    return
  fi
  if [ "$target" = "$(kept failed)" ]; then
    say "Waiting for the version after $target, which did not work"
    return
  fi

  say "New version: $target"
  back_up || stop "The backup did not work. Nothing was changed."
  if [ "$(image_id "$PREVIOUS" 2>/dev/null)" != "$now" ]; then
    image_id "$PREVIOUS" >"$UPDATE_DIR/older" 2>/dev/null || true
    docker tag "$now" "$PREVIOUS"
  fi
  printf '%s\n' "$target" >"$UPDATE_DIR/pending"
  switch_to "$target"
}

install_timer() {
  check_app
  cat >/etc/systemd/system/layerly-update.service <<UNIT
[Unit]
Description=Update Layerly to the newest published image
Wants=network-online.target
After=network-online.target docker.service

[Service]
Type=oneshot
ExecStart="$PWD/auto-update.sh"
UNIT
  cat >/etc/systemd/system/layerly-update.timer <<UNIT
[Unit]
Description=Look for a new version of Layerly

[Timer]
OnBootSec=5min
OnUnitInactiveSec=5min

[Install]
WantedBy=timers.target
UNIT
  systemctl daemon-reload
  systemctl enable --now layerly-update.timer
  # A timer that counts from the last run needs a first one.
  systemctl start layerly-update.service
}

mkdir -p "$UPDATE_DIR"
UPDATE_DIR="$(cd "$UPDATE_DIR" && pwd)"
case "${1:-}" in
  install)
    install_timer
    exit 0
    ;;
  '') ;;
  *) stop "Usage: auto-update.sh [install]" ;;
esac

# The backups hold everything of everybody.
umask 077
if command -v flock >/dev/null; then
  exec 9>"$UPDATE_DIR/lock"
  flock -n 9 || {
    say "Another update is running"
    exit 0
  }
fi
if [ -f "$UPDATE_DIR/pending" ]; then
  say "The last update was interrupted"
  switch_to "$(kept pending)"
else
  update
fi
