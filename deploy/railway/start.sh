#!/usr/bin/env bash
# Runs the API and worker side by side; if either exits, stop the other so
# Railway restarts the whole service.
set -uo pipefail
install -d -o node -g node "$FILES_ROOT" "$SUPPORT_ROOT" || exit 1
as_node=(setpriv --reuid=node --regid=node --init-groups)
"${as_node[@]}" node apps/api/src/server.ts &
api=$!
"${as_node[@]}" node apps/worker/src/worker.ts &
worker=$!
stop() { kill -TERM "$api" "$worker" 2>/dev/null; }
trap stop TERM INT
wait -n "$api" "$worker"
status=$?
stop
wait "$api" "$worker"
exit "$status"
