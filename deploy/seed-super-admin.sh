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
#
# New authenticator secret for an existing super admin (old one stops working):
#   RESET_TOTP=1 deploy/seed-super-admin.sh ops@outgrid.in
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
[ -n "$name" ] || [ -n "${RESET_TOTP:-}" ] || read -rp "Super admin name: " name || true
[ -n "$name" ] || [ -n "${RESET_TOTP:-}" ] || { echo "name is required" >&2; exit 1; }
[ -n "$email" ] || { echo "email is required" >&2; exit 1; }
# Railway's Postgres service has POSTGRES_USER / POSTGRES_PASSWORD / POSTGRES_DB but no URL,
# and its own host is private. Ask for those fields and the TCP proxy address, build the URL.
if [ -z "${DATABASE_ADMIN_URL:-}" ]; then
  echo "From Railway -> Postgres -> Variables (click each value to reveal it):"
  ask POSTGRES_USER "POSTGRES_USER"
  ask POSTGRES_PASSWORD "POSTGRES_PASSWORD" hidden
  ask POSTGRES_DB "POSTGRES_DB"
  echo "From Railway -> Postgres -> Settings -> Networking -> TCP Proxy:"
  ask RAILWAY_TCP_PROXY "TCP proxy address, like xxxx.proxy.rlwy.net:12345"
  DATABASE_ADMIN_URL="$(node -e '
    const e = process.env;
    const [host, port] = e.RAILWAY_TCP_PROXY.trim().replace(/^[a-z]+:\/\//, "").split(":");
    const u = new URL("postgresql://x@localhost");
    u.username = e.POSTGRES_USER.trim();
    u.password = e.POSTGRES_PASSWORD;
    u.hostname = host;
    u.port = port ?? "5432";
    u.pathname = "/" + e.POSTGRES_DB.trim();
    console.log(u.toString());
  ')"
  export DATABASE_ADMIN_URL
fi
echo "From Railway -> app -> Variables:"
ask APP_DB_PASSWORD "APP_DB_PASSWORD" hidden
ask BETTER_AUTH_SECRET "BETTER_AUTH_SECRET" hidden
if [ -z "${SUPER_ADMIN_SECRET:-}" ]; then
  read -rsp "SUPER_ADMIN_SECRET (press Enter if app has none): " SUPER_ADMIN_SECRET || true
  echo
fi
if [ -n "${SUPER_ADMIN_SECRET:-}" ]; then export SUPER_ADMIN_SECRET; else unset SUPER_ADMIN_SECRET; fi
if [ -z "${RESET_TOTP:-}" ]; then
  echo "Now choose your new super admin login password:"
  ask SUPER_ADMIN_INITIAL_PASSWORD "New super admin password (12+ chars)" hidden
fi

if [ "${#APP_DB_PASSWORD}" -lt 16 ]; then echo "APP_DB_PASSWORD needs 16+ characters" >&2; exit 1; fi
if [ -z "${RESET_TOTP:-}" ] && [ "${#SUPER_ADMIN_INITIAL_PASSWORD}" -lt 12 ]; then echo "Admin password needs 12+ characters" >&2; exit 1; fi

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
if [ -n "${RESET_TOTP:-}" ]; then
  pnpm --filter @crusherdesk/api admin:seed-super-admin -- --email "$email" --reset-totp
else
  pnpm --filter @crusherdesk/api admin:seed-super-admin -- --email "$email" --name "$name" --role "$role"
fi
