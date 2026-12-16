# CrusherDesk (Phase 1 — 30-Day Sprint)
Monorepo: pnpm + Turborepo. Strict TypeScript, Node LTS, Biome.
Apps: apps/api (Fastify), apps/worker (BullMQ + Valkey + Playwright PDF), apps/web (Vite React + TanStack Query), apps/mobile (Expo + expo-sqlite + BT Classic ESC/POS).
Packages: db (Drizzle Postgres 16), shared (Zod, calc, permissions, logger), local-db (Drizzle SQLite), sync, print, i18n (mr/hi/en), api-client, adapters.

## HARD RULE: No AI attribution, ever
Commits and PRs (titles, descriptions, squash messages) must contain NO trace of Claude or Anthropic: no `Co-Authored-By`, no `Claude-Session:` trailer, no `claude.ai/code/session_...` URL, no "Generated with Claude Code", no robot emoji. Enforced by `.githooks/commit-msg` (strips), `.claude/hooks/no-attribution.sh` (blocks the commit command) and the CI job `no-attribution` (fails the build). Never bypass with `--no-verify`.

## Non-Negotiable Invariants
- Money: bigint paise (`mode: 'number'`), never floats. Qty: bigint milli-units (1 brass = 1000). Use shared `roundDiv(a, b)` half-away-from-zero.
- Discount allocation: pro rata to item gross; remainder paise go to the largest item, ties to the first in line order.
- Postings: `payments` is the ONLY payment posting source (`trips.paid_now_paise` is display-only). `sum(trip totals) === sum(invoice line totals)`.
- Tenancy: filter every query by session `account_id` + Postgres RLS (`app.account_id`). Never trust `account_id` from request body.
- Sync: acquire `pg_advisory_xact_lock(hashtextextended(account_id::text, 0))` at start of every write tx (use `withTenantWrite()` from `@crusherdesk/db`); `stamp_row` trigger (sets `server_seq`) as backstop. Every synced table needs `(account_id, server_seq)` index.
- Soft delete: partial unique indexes `WHERE deleted_at IS NULL` on masters; full unique on `trips.challan_no` & `invoices.invoice_no`.
- Hide Money: strip all money fields server-side; offline Hide Money trips push qty-only (`pricing_source = 'server'`) and use `parties.credit_state`.
- Logging: technical-only `diag_logs` (UNLOGGED daily partitions by `received_at`, field allow-list, zero names/amounts). Pass `trace_id` end-to-end.
- Scope: do NOT build Electron desktop, iOS, or Phase 1.5/2 features unless explicitly asked.
- Ponytail: treat all invariants above and docs/spec/ as fixed requirements—keep code minimal, never cut RLS, integer math, Hide Money, or sync locks.

## Detailed Specs
- DB & DDL: `docs/spec/schema.md`
- Formulas & Postings: `docs/spec/calc-posting.md`
- Sync & Numbering: `docs/spec/sync-numbering.md`
- Cabin UX & ESC/POS Print: `docs/spec/ux-print.md`
- Security, Purge & Logging: `docs/spec/logging-security.md`
- Testing, QA scenarios & coverage gates: `docs/spec/testing.md`

## Commands
- `pnpm lint` (Biome) | `pnpm typecheck` | `pnpm test` (Vitest) | `pnpm test:coverage` (Vitest + v8 gates)
- Every slice must update `docs/spec/testing.md` with the scenarios and test paths it actually covers. Before committing, run `pnpm lint && pnpm typecheck && pnpm test:coverage`. Follow the Git conventions below.

## Git Conventions
- Branches: `feat/`, `fix/`, `chore/` or `docs/` + short kebab-case (`feat/offline-sync`, `fix/hide-money-gate-cash`). Branch off `main`; no random `claude/...` slugs.
- Commits: Conventional Commits, subject under 72 chars (`feat(sync): add push/pull endpoints`). Body only to explain *why*; never a list of every file touched.
- PRs: short human title + 2–4 bullets on what changed and how it was tested. No boilerplate headers.
- No AI attribution: see the HARD RULE at the top. Never bypass the hooks.

## Engineering and role boundaries

- Inspect existing patterns and edge cases before coding. Fix root causes, validate inputs, and test risky behavior. Keep code minimal and avoid silent fallbacks and unrequested abstractions.
- Codex handles backend, shared packages, offline SQLite and sync, ESC/POS printing, native plumbing, and tests. Reuse `apps/demo` strings and tokens when extracting `packages/i18n`. Keep the demo design as-is.

## Marathi cabin UX

- Target user: Maharashtra crusher supervisor in dust/sunlight on a budget Android phone with drivers waiting.
- Default Trip screen: **4 taps + Print** (Vehicle chip → Customer → Material → Weight/Brass → Print). Nothing is pre-filled from earlier trips (customer, material and brass are always picked); only tare comes from `vehicles.tare_kg`.
- Hide optional fields behind collapsed Marathi chips: `+ भाडे`, `+ सवलत`, `+ अजून माल`, `+ रोख जमा`, `+ पास`.
- Touch targets ≥ 56 px; high-contrast sunlight-readable palette; Indian number format (`₹1,00,000`); Marathi default on operator devices.
- Printer status pill on every screen: `प्रिंटर जोडलेला` (green) / `प्रिंटर बंद` (red, tap to reconnect). Never block saving if printer is off.
- Sync status pill: `सर्व सेव्ह झाले` (green) / `इंटरनेटची वाट पाहत आहे (N)` (amber). Never show words like `outbox`, `locked`, `conflict`, or `rejected` to operators.
- Manual weight is instant; OCR never blocks Print. No logout button on operator cabin phones.
