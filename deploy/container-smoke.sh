#!/usr/bin/env bash
set -euo pipefail

cd "$(dirname "$0")/.."
scratch=$(mktemp -d)
docker_project="crusherdesk-smoke-${RANDOM}-$$"
stack=(docker compose --project-name "$docker_project" --env-file "$scratch/compose.env" -f deploy/docker-compose.prod.yml)
cleanup() {
  local status=$?
  if (( status != 0 )); then
    "${stack[@]}" logs --tail=80
  fi
  "${stack[@]}" down --volumes --remove-orphans
  rm -rf -- "$scratch"
}
trap cleanup EXIT

chmod 755 "$scratch"
mkdir -m 777 "$scratch/files"

# The smoke database uses a local pgBackRest repository with disposable data.
cat > "$scratch/pgbackrest.conf" <<'CONFIG'
[global]
repo1-path=/tmp/pgbackrest-smoke
log-level-file=off
[crusherdesk]
pg1-path=/var/lib/postgresql/data
CONFIG
cp deploy/.env.production.example "$scratch/compose.env"
export FILES_HOST_PATH="$scratch/files" PGBACKREST_CONFIG_PATH="$scratch/pgbackrest.conf"
"${stack[@]}" config --quiet
"${stack[@]}" build
"${stack[@]}" up -d
"${stack[@]}" exec -T -u postgres postgres pgbackrest --stanza=crusherdesk stanza-create
"${stack[@]}" exec -T -u postgres postgres pgbackrest --stanza=crusherdesk check

"${stack[@]}" exec -T -u postgres postgres sh -eu <<'SH'
scratch=$(mktemp -d)
mkdir "$scratch/db"
pgbackrest --stanza=crusherdesk --type=full backup
pgbackrest --stanza=crusherdesk --pg1-path="$scratch/db" --archive-mode=off \
  --type=immediate --target-action=promote restore
trap 'pg_ctl -D "$scratch/db" -m fast stop || true' EXIT
pg_ctl -D "$scratch/db" -o "-k $scratch -p 55432 -c listen_addresses=''" -w start
psql -h "$scratch" -p 55432 -d crusherdesk -v ON_ERROR_STOP=1 -c 'select count(*) from accounts'
SH

"${stack[@]}" exec -T web sh -ec '
  wget -qO /tmp/index http://127.0.0.1:8080/
  wget -qO /tmp/trips http://127.0.0.1:8080/trips/new
  cmp /tmp/index /tmp/trips
  wget -qO /dev/null http://127.0.0.1:8080/healthz
  wget -qO /dev/null http://127.0.0.1:8080/readyz
  wget -S -O /dev/null http://127.0.0.1:8080/v1/me 2>&1 | grep -q "401 Unauthorized"
'

"${stack[@]}" exec -T worker node --input-type=module - <<'JS'
import { createPdfRenderer } from './apps/worker/src/pdf/renderer.ts';
import { dailySalesHtml } from './apps/worker/src/pdf/templates.ts';

const renderer = createPdfRenderer();
try {
  const day = '2026-12-06';
  const pdf = await renderer.render(dailySalesHtml({
    lang: 'mr', plantNames: ['मुख्य प्लांट'], from: day, to: day, rows: [],
  }));
  if (pdf.subarray(0, 5).toString() !== '%PDF-') throw new Error('Invalid PDF');
} finally {
  await renderer.close();
}
JS

"${stack[@]}" exec -T api sh -ec 'test "$(id -u)" = 1000; touch /srv/files/smoke'
"${stack[@]}" exec -T worker sh -ec 'test "$(id -u)" = 1000; test -f /srv/files/smoke'
"${stack[@]}" exec -T web sh -ec 'test "$(id -u)" = 1000'
