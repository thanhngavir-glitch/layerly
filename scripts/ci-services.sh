#!/usr/bin/env bash
# Installs what the tests need on a computer of GitHub Actions. They come with PostgreSQL 16 and
# with Homebrew, which is not in the PATH.
set -euo pipefail
brew=/home/linuxbrew/.linuxbrew/bin/brew
export HOMEBREW_NO_INSTALL_CLEANUP=1 HOMEBREW_NO_ENV_HINTS=1
"$brew" install postgresql@17 minio
PG_BIN="$("$brew" --prefix postgresql@17)/bin"
# Only these two: other programs of Homebrew must not take the place of the ones that are there.
MINIO_BIN="$("$brew" --prefix minio)/bin"
echo "PG_BIN=$PG_BIN" >>"$GITHUB_ENV"
echo "$MINIO_BIN" >>"$GITHUB_PATH"

# Both listen on this computer only, and are gone with it after the run.
"$PG_BIN/initdb" -D "$RUNNER_TEMP/postgres" -U design_studio --auth=trust --encoding=UTF8 --locale=C
"$PG_BIN/pg_ctl" -D "$RUNNER_TEMP/postgres" -l "$RUNNER_TEMP/postgres.log" -w \
  -o "-p 5444 -c listen_addresses=127.0.0.1 -c unix_socket_directories=''" start
echo "TEST_POSTGRES_URL=postgres://design_studio@127.0.0.1:5444" >>"$GITHUB_ENV"
PATH="$MINIO_BIN:$PATH" pnpm minio
