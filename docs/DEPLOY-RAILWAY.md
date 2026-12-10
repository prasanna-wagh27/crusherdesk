# Interim deploy on Railway

Temporary hosting until the VPS in [DEPLOY.md](DEPLOY.md) is ready. Same code, same database schema; four Railway services in one project:

| Service | Source | Notes |
|---|---|---|
| `Postgres` | Image `postgres:16`, volume `/var/lib/postgresql/data` | Private only. |
| `Redis` | Image `valkey/valkey:8-alpine`, volume `/data`, password from `VALKEY_PASSWORD` | Private only. |
| `app` | This repo, `RAILWAY_DOCKERFILE_PATH=deploy/railway/Dockerfile.app` | API **and** worker in one container: Railway volumes can't be shared, and both use `/srv/files`. Migrations run as the pre-deploy step. |
| `web` | This repo, `RAILWAY_DOCKERFILE_PATH=apps/web/Dockerfile` | Caddy: serves the web app and proxies `/v1` to `app`. The only public service. |

## 1. Create the project

1. New project → **Deploy PostgreSQL** (choose 16 if asked). Add **Redis** to the same project.
2. **New → GitHub repo** → this repo. Rename the service to `app`. In *Settings*:
   - *Pre-deploy command*: `bash deploy/railway/migrate.sh`; *Healthcheck path*: `/healthz`.
   - *Volume*: add one, mount path **`/srv`**.
   - No public domain.
3. **New → GitHub repo** → this repo again. Rename it to `web`. *Healthcheck path*: `/`. *Networking → Generate domain* (or add your own), target port **8080**.

## 2. Variables

Generate each secret with `openssl rand -hex 32`.

**`app`**

```
PORT=3000
APP_DB_PASSWORD=<hex>
DIAG_DB_PASSWORD=<hex>
BETTER_AUTH_SECRET=<hex>
DATABASE_ADMIN_URL=${{Postgres.DATABASE_URL}}
DATABASE_URL=postgresql://app_user:${{APP_DB_PASSWORD}}@${{Postgres.PGHOST}}:${{Postgres.PGPORT}}/${{Postgres.PGDATABASE}}
DIAG_DATABASE_URL=postgresql://diag_writer:${{DIAG_DB_PASSWORD}}@${{Postgres.PGHOST}}:${{Postgres.PGPORT}}/${{Postgres.PGDATABASE}}
VALKEY_URL=${{Redis.REDIS_URL}}?family=0
PUBLIC_API_URL=https://<web domain>
AI_GATEWAY_API_KEY=<optional, for slip/pass OCR>
```

`?family=0` lets the Redis client reach Railway's private network over IPv6. Leave `CORS_ORIGINS` unset: the browser and the mobile app use the web domain.

**`web`**

```
PORT=8080
API_UPSTREAM=app.railway.internal:3000
```

Deploy `app` first and wait for it to turn healthy, then deploy `web`. Check `https://<web domain>/healthz` → 200 and `/v1/me` → 401.

## 3. First owner account

Install the Railway CLI, `railway link` to the project, then `railway ssh --service app` and run the `create-account.ts` block from [DEPLOY.md](DEPLOY.md) (section 4, "For a fresh database").

## 4. Before real data

- **Backups:** pgBackRest does not run here. Turn on Railway's scheduled backups for the Postgres volume (and the `app` volume, which holds photos and PDFs) if your plan has them, or take a daily `pg_dump` off Railway.
- Point the Android build's API URL at `https://<web domain>`.

## Moving to the VPS later

`pg_dump --format=custom` from Railway, `pg_restore` into the VPS Postgres, copy `/srv/files` from the `app` volume, then switch DNS. Nothing in the schema or apps is Railway-specific.
