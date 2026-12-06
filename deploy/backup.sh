#!/usr/bin/env bash
set -euo pipefail

: "${CD_COMPOSE_PROJECT:?set CD_COMPOSE_PROJECT to the Coolify application project}"
mapfile -t postgres < <(docker ps \
  --filter "label=com.docker.compose.project=$CD_COMPOSE_PROJECT" \
  --filter "label=com.docker.compose.service=postgres" --format '{{.ID}}')
if (( ${#postgres[@]} != 1 )); then
  echo "Expected one running Postgres container for the backup project" >&2
  exit 1
fi

mountpoint -q /srv/files/prod
docker exec -u postgres "${postgres[0]}" pgbackrest --stanza=crusherdesk --type=full backup
restic backup /srv/files/prod --one-file-system
restic forget --keep-within 30d --prune
