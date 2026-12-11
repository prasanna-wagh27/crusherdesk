# Interim deploy on Railway

Temporary hosting until the VPS in [DEPLOY.md](DEPLOY.md) is ready. Same code, same database schema; five Railway services in one project:

| Service | Source | Notes |
|---|---|---|
| `Postgres` | Image `postgres:16`, volume `/var/lib/postgresql/data` | Private only. |
| `Redis` | Image `valkey/valkey:8-alpine`, volume `/data`, password from `VALKEY_PASSWORD` | Private only. |
| `app` | This repo, `RAILWAY_DOCKERFILE_PATH=deploy/railway/Dockerfile.app` | API **and** worker in one container: Railway volumes can't be shared, and both use `/srv/files`. Migrations run as the pre-deploy step. |
| `web` | This repo, `RAILWAY_DOCKERFILE_PATH=apps/web/Dockerfile` | Caddy: serves the web app and proxies `/v1` to `app`. Public on `app.crusherdesk.com`. |
| `admin` | This repo, `RAILWAY_DOCKERFILE_PATH=apps/admin/Dockerfile` | Caddy: the Outgrid console; proxies only `/v1/super-admin` to `app`. Public on `admin.crusherdesk.com`, behind Cloudflare Access. |

## 1. Create the project

1. New project → **Deploy PostgreSQL** (choose 16 if asked). Add **Redis** to the same project.
2. **New → GitHub repo** → this repo. Rename the service to `app`. In *Settings*:
   - *Pre-deploy command*: `bash deploy/railway/migrate.sh`; *Healthcheck path*: `/healthz`.
   - *Volume*: add one, mount path **`/srv`**.
   - No public domain.
   - *Source → Branch connected to production*: `main`. Without it the service never redeploys on push.
3. **New → GitHub repo** → this repo again. Rename it to `web`. *Healthcheck path*: `/`. *Networking → Custom domain* `app.crusherdesk.com`, target port **8080**.
4. **New → GitHub repo** → this repo again. Rename it to `admin`. *Healthcheck path*: `/`. *Networking → Custom domain* `admin.crusherdesk.com`, target port **8081**. Do not generate a `*.up.railway.app` domain for it: that URL would skip Cloudflare Access. Put it behind Cloudflare Access (Outgrid email allow-list + MFA) before sharing the URL.
5. In Cloudflare DNS add the CNAME (and any TXT verification record) Railway shows for each custom domain, first as **DNS only**. Once Railway marks the domain verified, switch it to **Proxied** with SSL mode **Full (strict)**.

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
PUBLIC_API_URL=https://app.crusherdesk.com
SUPER_ADMIN_SECRET=<hex>
AI_GATEWAY_API_KEY=<optional, for slip/pass OCR>
```

`?family=0` lets the Redis client reach Railway's private network over IPv6. Leave `CORS_ORIGINS` unset once everyone uses `app.crusherdesk.com`; while the old `*.up.railway.app` web URL is still in use, set it to that URL so its logins keep passing the origin check. Set `SUPER_ADMIN_SECRET` before the first super admin is created: it seals their authenticator secrets, so changing it later breaks their codes. Add the `WHATSAPP_*` variables from [the production template](../deploy/.env.production.example) once Meta is set up; until then WhatsApp OTP is off.

**`web`**

```
PORT=8080
API_UPSTREAM=${{app.RAILWAY_PRIVATE_DOMAIN}}:3000
```

**`admin`**

```
PORT=8081
API_UPSTREAM=${{app.RAILWAY_PRIVATE_DOMAIN}}:3000
```

Deploy `app` first and wait for it to turn healthy, then deploy `web` and `admin`. Check `https://app.crusherdesk.com/healthz` → 200 and `/v1/me` → 401.

## 3. First owner account

Install the Railway CLI, `railway link` to the project, then `railway ssh --service app` and run the `create-account.ts` block from [DEPLOY.md](DEPLOY.md) (section 4, "For a fresh database").

## 4. Before real data

- **Backups:** pgBackRest does not run here, and Railway volume backups need a Pro workspace. Upgrade and schedule backups for the Postgres volume and the `app` volume (photos and PDFs), or take a daily `pg_dump` off Railway.
- Point the Android build's API URL at `https://app.crusherdesk.com`.

## Moving to the VPS later

`pg_dump --format=custom` from Railway, `pg_restore` into the VPS Postgres, copy `/srv/files` from the `app` volume, then switch DNS. Nothing in the schema or apps is Railway-specific.
