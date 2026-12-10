#!/usr/bin/env bash
# Railway pre-deploy: schema migrations, then login passwords for the app roles.
set -euo pipefail
pnpm db:migrate
pnpm db:roles
