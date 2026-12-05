# CrusherDesk

Offline-first daily hisab for Maharashtra stone crushers. Built from the Master BRD v3.2,
the PRD (2 Dec 2026) and the Technical Documentation Phase 1 (3 Dec 2026).
Precedence: BRD scope wins on scope, PRD on product questions, Tech Doc on how.

## Layout

```
apps/
  api/       Fastify API: Better Auth at /v1/auth/*, POST /v1/trips, devices + number blocks, sync push/pull, health, OpenAPI
  worker/    BullMQ worker on Valkey (diag-retention so far)
  demo/      The clickable Next.js demo (frozen; deployed to Cloudflare Pages)
packages/
  shared/    Zod enums, integer money math, trip pricing (calc), permissions, IST dates, numbering, errors
  db/        Drizzle schema + migrations (Postgres 16), RLS, roles, test DB helper
```

## Stack (pinned)

Node 26 LTS · TypeScript 7 · pnpm 10 + Turborepo · Fastify 5 + fastify-type-provider-zod ·
Zod 4 · Drizzle ORM 0.45 + `pg` · Postgres 16 · Valkey + BullMQ 6 · Better Auth 1.7 ·
pino · Vitest · Biome.

No build step for the server: Node 26 runs the TypeScript sources directly (type stripping),
so code uses `.ts` import paths and erasable syntax only (no `enum`, no `namespace`).

## Local setup

```sh
cp .env.example .env            # then set BETTER_AUTH_SECRET (openssl rand -base64 32)
docker compose up -d            # Postgres 16 + Valkey
pnpm install
pnpm db:migrate                 # as the owner (DATABASE_ADMIN_URL)
pnpm db:roles                   # gives app_user / diag_writer their passwords
pnpm dev:api                    # http://localhost:3000/readyz
pnpm dev:worker

# first client account (public sign-up is off)
OWNER_INITIAL_PASSWORD='…' pnpm --filter @crusherdesk/api admin:create-account -- \
  --account-name "Shree Stone Crusher" --plan single_plant --status trial \
  --owner-name "Owner" --owner-phone +919800000000 --plant-name "Main" --plant-code A1
```

Checks: `pnpm lint`, `pnpm typecheck`, `pnpm test` (tests create and drop their own database).

Schema change: edit `packages/db/src/schema/*`, run `pnpm db:generate`, commit the migration.
CI fails if the schema and migrations disagree.

## What the database guarantees

- **Tenancy**: every tenant table has row-level security on `app.account_id`, set per
  transaction by `withTenant()`. The API connects as `app_user`, never as the owner.
- **Sync order**: one `server_seq` trigger on every synced/derived table takes the account's
  advisory lock, so `server_seq` follows commit order per account; it also bumps `version`.
- **Soft deletes only**: `app_user` has no `DELETE` on business tables (only postings,
  `sync_ops` and Better Auth tables). Re-derived postings are retired with `deleted_at` (never
  deleted), so devices pull the removal. The owner purge runs as the `purge_records` definer
  function; it tombstones every row it deletes and queues file/support-folder clean-up in the
  `purge_cleanup` outbox in the same transaction, which the worker drains (after the purge,
  on boot and every 15 min).
- **Audit log** is insert + select only for `app_user`.
- **Billing lock**: partial unique indexes on `invoice_lines` make double billing impossible.
- **Diagnostics**: `diag_logs` day partitions are UNLOGGED (never in WAL or backups);
  `app_user` cannot read them.

## Decisions taken while building the foundation

| Topic | Decision | Why |
|---|---|---|
| Opening dues | `party_opening_dues`: one row per due, **date + amount** (negative = advance) | BRD v3.2 FR-A3 replaces the Tech Doc's single opening figure; kept simple, no age buckets |
| Ageing buckets | 0–30 / 31–60 / 61–90 / 91–180 / 181–365 / 365+ | BRD v3.2 overrides Tech Doc §20 |
| iOS and Windows desktop | Phase 2 | BRD v3.2 §1 (answers Tech Doc decision 9) |
| WEB / SRV challan counters | New server-only table `server_challan_counters` | Tech Doc §13 names these series but gives no table |
| Device codes | `WEB` and `SRV` can never be issued to a device (DB check) | Otherwise a device code could collide with a server series |
| Better Auth tables | Prefixed `auth_` | Better Auth's `account` (a login) vs our `accounts` (a tenant) |
| Phone-only users | Placeholder email `<digits>@phone.invalid` | Better Auth requires a unique email |
| Demo | Moved to `apps/demo`, excluded from lint, keeps TypeScript 5.9 | Next.js needs the TS 5 compiler API |
| Non-GST invoice prefix | `{plant}-N/` (e.g. `A1-N/2627/0042`, 5-digit max); older `{plant}N/` series keep their prefix | `A1N/` equalled the GST prefix of a plant coded `A1N`; issued numbers never change |
| esbuild 0.18.20 | pnpm override `@esbuild-kit/core-utils>esbuild` → 0.25.12 | drizzle-kit (dev-only) pulled a vulnerable esbuild; `drizzle-kit check/generate` still work |
| Session → tenant | `member_accounts(auth_user_id)` SECURITY DEFINER fn returns account ids of active memberships | `memberships` is under RLS, so it cannot be read before `app.account_id` is known |
| `POST /v1/trips` | Web devices only (`WEB` series); a typed vehicle reg is normalized and linked if the master exists, never auto-created | Offline devices number from their own blocks via sync |
| Trip stock postings | `stock_postings.source_id` = trip id (one row per item) | Cancel/re-derive deletes by `(source_type, source_id)` |
| Hide Money writes | Money fields in a Hide Money member's request → `forbidden` (not silently dropped) | Makes a client bug visible instead of mispricing |
| Sync push entities (Slice 2) | vehicles, parties, royalty passes, trips (items inline), payments; others rejected `entity_not_supported` until their slice | Covers the offline gate flow and every duplicate-master case in the spec |
| Offline trip pricing | Server re-prices every pushed trip with the shared calc; Hide Money edits keep each line's rate snapshot | One formula, no trusted client totals; rate changes never re-price saved trips (48) |
| Device transactional window | Rolling 90 days for members without `history_days` (operators: their window) | Every page of a first sync uses the same floor, so the cursor stays exact |
| Number block top-up | At most 2 open blocks per device per series; extra calls return the newest | Retries are harmless and a device cannot hoard numbers |
| Device revoke | `devices` permission + login with TOTP enabled (`needs_2fa` otherwise); closes unused blocks | Tech Doc "owner (2FA)"; used numbers stay valid |
