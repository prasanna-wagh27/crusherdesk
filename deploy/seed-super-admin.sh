#!/usr/bin/env bash
# One-shot bootstrap for a fresh (or existing) remote database:
#   1. apply migrations          (owner login, DATABASE_ADMIN_URL)
#   2. give app_user a password  (owner login, APP_DB_PASSWORD)
#   3. create the first Outgrid super admin (app_user login, DATABASE_URL)
#
# Safe to re-run: migrations skip what is applied, the role password is just reset, and an
# existing super admin email is left unchanged.
#
# Usage (from anywhere in the repo):
#   DATABASE_ADMIN_URL='postgres://<owner>:<pw>@<host>:5432/<db>' \
#   APP_DB_PASSWORD='<16+ chars>' \
#   BETTER_AUTH_SECRET='<the SAME value the production API uses>' \
#   deploy/seed-super-admin.sh ops@outgrid.in "Outgrid Ops"
#
# Anything not set is asked for. The admin password is always read hidden, never from argv.
set -euo pipefail

cd "$(dirname "$0")/.."

# Check the tools before asking for any secrets.
command -v pnpm >/dev/null || { echo "pnpm not found. Run: npm install -g pnpm@10.34.9 && pnpm install" >&2; exit 1; }
[ -d node_modules ] || { echo "Dependencies missing. Run: pnpm install" >&2; exit 1; }

email="${1:-${ADMIN_EMAIL:-}}"
name="${2:-${ADMIN_NAME:-}}"
role="${ADMIN_ROLE:-owner}"

ask() { # ask VAR "prompt" [hidden]
  local var="$1" prompt="$2" hidden="${3:-}"
  if [ -z "${!var:-}" ]; then
    if [ -n "$hidden" ]; then read -rsp "$prompt: " "$var" || true; echo; else read -rp "$prompt: " "$var" || true; fi
  fi
  [ -n "${!var:-}" ] || { echo "$var is required" >&2; exit 1; }
  export "${var?}"
}

[ -n "$email" ] || read -rp "Super admin email: " email || true
[ -n "$name" ] || read -rp "Super admin name: " name || true
[ -n "$email" ] && [ -n "$name" ] || { echo "email and name are required" >&2; exit 1; }
ask DATABASE_ADMIN_URL "Postgres DATABASE_URL (Railway: Postgres -> Variables)" hidden
# Railway's Postgres DATABASE_URL points at its private network, which Codespaces cannot reach.
# Swap in the TCP proxy address (Postgres -> Settings -> Networking) instead.
case "$(node -e 'console.log(new URL(process.env.DATABASE_ADMIN_URL).hostname)')" in
  *.railway.internal)
    ask RAILWAY_TCP_PROXY "Railway TCP proxy address, like xxxx.proxy.rlwy.net:12345"
    DATABASE_ADMIN_URL="$(node -e '
      const u = new URL(process.env.DATABASE_ADMIN_URL);
      const [host, port] = process.env.RAILWAY_TCP_PROXY.trim().replace(/^[a-z]+:\/\//, "").split(":");
      u.hostname = host;
      u.port = port ?? "";
      console.log(u.toString());
    ')"
    export DATABASE_ADMIN_URL
    ;;
esac
ask APP_DB_PASSWORD "app_user password to set (16+ chars)" hidden
ask BETTER_AUTH_SECRET "BETTER_AUTH_SECRET (must equal production's)" hidden
if [ -z "${SUPER_ADMIN_SECRET:-}" ]; then
  read -rsp "SUPER_ADMIN_SECRET (production's; just press Enter if production has none): " SUPER_ADMIN_SECRET || true
  echo
fi
if [ -n "${SUPER_ADMIN_SECRET:-}" ]; then export SUPER_ADMIN_SECRET; else unset SUPER_ADMIN_SECRET; fi
ask SUPER_ADMIN_INITIAL_PASSWORD "Super admin password (12+ chars)" hidden

if [ "${#APP_DB_PASSWORD}" -lt 16 ]; then echo "APP_DB_PASSWORD needs 16+ characters" >&2; exit 1; fi
if [ "${#SUPER_ADMIN_INITIAL_PASSWORD}" -lt 12 ]; then echo "Admin password needs 12+ characters" >&2; exit 1; fi

# The API and this seed connect as app_user: same host and database as the owner URL.
if [ -z "${DATABASE_URL:-}" ]; then
  DATABASE_URL="$(node -e '
    const u = new URL(process.env.DATABASE_ADMIN_URL);
    u.username = "app_user";
    u.password = process.env.APP_DB_PASSWORD;
    console.log(u.toString());
  ')"
fi
export DATABASE_URL

# loadEnv() validates these although seeding never uses them.
export VALKEY_URL="${VALKEY_URL:-redis://127.0.0.1:6379}"
export PUBLIC_API_URL="${PUBLIC_API_URL:-https://example.invalid}"

echo "==> 1/3 migrations"
pnpm db:migrate
echo "==> 2/3 app_user login"
pnpm db:roles
echo "==> 3/3 super admin ${email}"
pnpm --filter @crusherdesk/api admin:seed-super-admin -- --email "$email" --name "$name" --role "$role"
