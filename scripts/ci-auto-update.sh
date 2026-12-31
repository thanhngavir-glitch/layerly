#!/usr/bin/env bash
# Runs infra/auto-update.sh with the real Docker on a computer of GitHub Actions: an app that is
# set up like infra/README.md says, and a registry with good and bad versions of it. It writes
# infra/.env and installs a systemd timer, so it is not for a computer that somebody uses.
set -euo pipefail
[ -n "${GITHUB_ACTIONS:-}" ] || { echo "Only for GitHub Actions" >&2; exit 1; }
cd "$(dirname "$0")/.."
published=localhost:5000/team/layerly:main
export UPDATE_DIR="$RUNNER_TEMP/updates" UPDATE_TIMEOUT=200

step() { printf '\n== %s\n' "$*"; }
expect() { [ "$2" = "$3" ] || { echo "$1: expected '$3', got '$2'" >&2; exit 1; }; }
compose() { docker compose -f infra/docker-compose.yml "$@"; }
label() { docker inspect --format '{{index .Config.Labels "version"}}' "$(compose ps -q app)"; }
query() { compose exec -T postgres psql -U design_studio -tAc "$1"; }
backups() { find "$UPDATE_DIR/backups" -name database.dump | wc -l; }
update() { ./infra/auto-update.sh; }
# Publishes a version like the first one, with one more line in its Dockerfile.
publish() {
  printf 'FROM layerly:first\nLABEL version=%s\n%s\n' "$1" "${2:-}" | docker build --quiet --tag "$published" -
  docker push --quiet "$published"
  docker image rm "$published" >/dev/null
}

step "The first version, built here"
mkdir -p infra/certs
openssl req -x509 -newkey rsa:2048 -nodes -days 2 -subj /CN=localhost \
  -keyout infra/certs/app.key -out infra/certs/app.crt 2>/dev/null
chmod 644 infra/certs/app.key
cp infra/.env.example infra/.env
cat >>infra/.env <<SETTINGS
POSTGRES_PASSWORD=$(openssl rand -hex 24)
APP_ORIGIN=https://localhost:4322
STORAGE_DRIVER=local
UPDATE_IMAGE=$published
SETTINGS
docker run --detach --name registry --publish 5000:5000 registry:2
compose up --detach --build --wait
query 'create table kept (value text)'
query "insert into kept values ('still here')"
postgres="$(compose ps -q postgres)"

step "Nothing is published yet"
if update; then echo "This should have failed" >&2; exit 1; fi

step "The published version runs already"
docker tag layerly:current layerly:first
docker tag layerly:first "$published"
docker push --quiet "$published"
update | tee /dev/stderr | grep -q "Up to date"

step "A new version"
publish two
update
expect version "$(label)" two
expect backups "$(backups)" 1
curl --fail --silent --insecure https://localhost:4322/healthz
expect "the data" "$(query 'select value from kept')" "still here"
expect PostgreSQL "$(compose ps -q postgres)" "$postgres"
dump="$(find "$UPDATE_DIR/backups" -name database.dump)"
query 'create database restored'
compose exec -T postgres pg_restore -U design_studio --dbname restored <"$dump"
expect "the restored data" \
  "$(compose exec -T postgres psql -U design_studio -d restored -tAc 'select value from kept')" "still here"

step "A version that does not start"
publish broken 'CMD ["false"]'
if update; then echo "This should have failed" >&2; exit 1; fi
expect version "$(label)" two
update | tee /dev/stderr | grep -q "Waiting for the version after"
expect backups "$(backups)" 2
compose up --detach --wait
expect "version after a start by hand" "$(label)" two

step "Files in S3"
brew=/home/linuxbrew/.linuxbrew/bin/brew
"$brew" install --quiet minio
key="$(openssl rand -hex 24)"
docker run --detach --name minio --network infra_default \
  --volume "$(readlink -f "$("$brew" --prefix minio)/bin/minio"):/bin/minio:ro" \
  --env MINIO_ROOT_USER=layerly --env MINIO_ROOT_PASSWORD="$key" \
  node:22-alpine sh -c 'mkdir -p /data/layerly && exec minio server /data'
cat >>infra/.env <<SETTINGS
STORAGE_DRIVER=s3
S3_ENDPOINT=http://minio:9000
S3_BUCKET=layerly
S3_ACCESS_KEY_ID=layerly
S3_SECRET_ACCESS_KEY=$key
S3_FORCE_PATH_STYLE=true
SETTINGS
compose up --detach --wait || { docker logs minio; compose logs --tail 20 app; exit 1; }
publish three
update
expect version "$(label)" three
compose exec -T app node apps/server/dist/storage-admin.js backups | tee /dev/stderr | grep -q .

step "A backup that fails"
publish four
docker stop minio
if update; then echo "This should have failed" >&2; exit 1; fi
expect version "$(label)" three
expect backups "$(backups)" 3
# The registry has a newer version by now, and a start by hand must not need it.
docker start minio
docker stop registry
compose up --detach --wait --force-recreate app
expect "version after a start by hand" "$(label)" three
docker start registry

step "The timer"
owner="$(stat --format '%U %a' infra/.env)"
sudo ./infra/auto-update.sh install
expect version "$(label)" four
expect timer "$(systemctl is-active layerly-update.timer)" active
expect "the owner of the settings" "$(stat --format '%U %a' infra/.env)" "$owner"
sudo journalctl --unit layerly-update.service --no-pager | tail -n 5
