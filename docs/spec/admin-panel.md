# CrusherDesk — Outgrid Super-Admin Panel Specification (v2.1)

- **Product:** CrusherDesk (Phase 1.5 Internal Console)
- **Baseline:** `main @ f7bab9e` (Fastify API, Postgres 16 + Drizzle, BullMQ + Valkey, Better Auth, Vite React Web, Expo Android)
- **Admin Domain:** `admin.crusherdesk.com` (isolated `apps/admin` bundle behind Cloudflare Access)
- **OTP Rail:** Direct Meta WhatsApp Cloud API on dedicated Outgrid prepaid SIM (`₹0/mo` fixed + `~₹0.136/OTP` incl. 18% GST; starts at 250 unique users/24h unverified tier)

---

## 1. Architectural Guardrails (v2.1)

1. **Cross-Tenant Context Lock:** Every tenant-scoped admin call requires an explicit `X-Target-Account-Id` header matching `:accountId` in the route, and the UI displays a persistent amber `[COMPANY_CODE] Company Name` workspace header so engineers never accidentally edit the wrong company across open tabs.
2. **Offline Sync Convergence:** All Admin Panel mutations to customers, vehicles, materials, rates, trips, invoices, or cash entries MUST invoke the existing Phase 1 Fastify domain services (never raw SQL), preserving `server_seq`, soft-deleted `postings`, and Android incremental sync pull convergence.
3. **GST 16-Char Compliance:** Keep statutory invoice series plant-prefixed (`{plant}/{fy}/{seq}` for GST, `{plant}-N/{fy}/{seq}` for non-GST). Use `company_code` for login disambiguation, global search, CA export filenames (`{company_code}_{plant}_{fy}_CA.xlsx`), and `/srv/support/{company_code}/` paths.
4. **Resumable Multi-Day Onboarding:** Persist progress after each step in `accounts.onboarding_stage` (`company_created` -> `plants_added` -> `team_created` -> `masters_imported` -> `live`) and embed Phase 1's dry-run + all-or-nothing Excel importer in Step 4.
5. **Password Hygiene Without Cabin Friction:** Allow setting explicit or auto-generated passwords during onboarding/team management (hashed immediately via Better Auth, never stored plaintext). Expose a per-user `must_change_password` toggle (default `true` for Company Admin, `false` for cabin operators).
6. **Immutable Dual Audit Trail:** Wrap every admin DB operation in `super_admin_tx`, atomically writing to both Outgrid's append-only `super_admin_audit_log` and the company's tenant `audit_log` (attributed to `"Outgrid Admin"`).

---

## 2. Company Code (`company_code`) Rules

- **Format:** 3–6 uppercase ASCII alphanumeric characters (`^[A-Z0-9]{3,6}$`), e.g. `SHIV`, `BALAJI`, `KRD01`. Auto-suggested from business name in Step 1 and editable before creation.
- **Uniqueness:** Globally unique case-insensitive index on `accounts.company_code`. Block reserved codes: `ADMIN`, `OUTGRD`, `SYS`, `TEST`.
- **Immutability:** Editable only while the account has zero trips and zero invoices; return `409 Conflict` once live transactions exist.
- **Usage:** Optional company selector on Web/Android login when one mobile belongs to multiple accounts; prefixes CA XLSX/PDF export filenames, support bundle folders, and Admin quick-search.

---

## 3. White-Glove Onboarding Workflow (6 Steps)

1. **Step 1 — Company & `company_code`:** Business name, `company_code`, owner contact phone (`+91` E.164), optional email, city/district, referring dealer, plan (`starter | growth | multi_plant`), trial/renewal date, `max_plants`, `max_devices`. Sets `onboarding_stage = company_created`.
2. **Step 2 — Plants:** New admin plants default to brass quantity entry. Select Weighbridge when needed. Existing plants keep their mode until changed in Plants & settings. Add 1+ plants with `plant_code` (2–3 chars), validated 15-char Supplier GSTIN & Supplier Address (required for GST invoices per FR-D7), default language (`mr | hi | en`), `royalty_as_bill_line`, day-close roles, and `photo_required` switches. Initializes GST and non-GST invoice series. Sets `onboarding_stage = plants_added`.
3. **Step 3 — Company Admin & Team Accounts (With Passwords):** Create Company Admin (`owner`) first with explicit or auto-generated password (`must_change_password` default `true`). Optionally create Team accounts (`manager | operator | accountant`) with passwords (`must_change_password` default `false` for operators), plant scope, `Hide Money`, history window, and permissions. Display one-time "Copy Credentials" drawer. Sets `onboarding_stage = team_created`.
4. **Step 4 — Masters & Bulk Excel Import:** Inline forms + embedded dry-run/commit Excel importer for Customers (including dated opening dues per BRD v3.2 & custom rates), Vehicles (`own | hired | customer`, capacity, expiry dates), Materials (name only required, including Excel imports. Optional rate, HSN, GST and tons per brass), and Suppliers. Sets `onboarding_stage = masters_imported`.
5. **Step 5 — Cabin Device & Print Check:** Share signed Android APK link, verify live device registration (base36 device code + initial 1,000-number challan block), and confirm 80 mm Bluetooth Marathi challan print.
6. **Step 6 — Go-Live & WhatsApp Handover:** Automated readiness check -> mark `onboarding_stage = live` -> copy Marathi/English WhatsApp welcome packet (`company_code`, Web URL, APK link, login IDs, 2FA setup note).

---

## 4. Full-Access Company Workspace

Clicking **Open Workspace** on any company activates the persistent `[COMPANY_CODE]` context header and grants full operational access (routed through Phase 1 domain services):

- **Overview & Plan:** Subscription status (`trial | active | grace | read_only | suspended`), renewal date, quotas, dealer, internal CRM notes.
- **Plants & Settings:** Add/edit plants, GSTIN/address, invoice/challan rules, royalty, day-close, mandatory photo rules, language.
- **Team & Passwords:** Create/edit Company Admin & Team accounts, reset passwords atomically (kills sessions), Scenario #64 lost Owner 2FA reset.
- **Masters & Import:** Full CRUD + Excel dry-run/commit import for Customers, Vehicles, Materials, Suppliers.
- **Trips, Billing, Cash Book & Ledgers:** Create, edit, divert, cancel, reject trips; generate/reprint/cancel GST & non-GST invoices; manage payments, cash handovers, day closing, and ledgers.
- **Reports, Exports, Devices & Recycle Bin:** Run all 7 live reports, export Marathi/English PDFs & CA XLSX workbooks, force-revoke cabin devices, restore Recycle Bin items.

**Subscription `read_only` Rule:** Blocks new online trip/invoice creation while still accepting in-flight offline Android `POST /v1/sync/push` trips so gate work is never lost.

---

## 5. Security, RBAC & Meta WhatsApp Cloud API OTP

### Defense in Depth
- **Network:** Separate `apps/admin` build on `admin.crusherdesk.com` behind Cloudflare Access (Outgrid email allow-list + MFA).
- **Identity:** Dedicated `super_admins` table with mandatory TOTP login + `requireFresh2FA` (Valkey 5-fail lockout + 90s replay guard) for sensitive mutations. Any tenant token hitting `/v1/super-admin/*` returns `403`.
- **RBAC Roles:**
  - `owner`: Full access across all modules, Scenario #64 Owner 2FA reset (2FA), account suspension/purge (2FA), super-admin management & audit export.
  - `onboarding`: Full onboarding Steps 1–6, pre-live workspace edits, team password setup.
  - `support`: Support cases, `diag_logs`, BullMQ retries, WhatsApp OTP health, force device revoke (2FA), workspace edits with mandatory case ID/reason.
  - `billing`: Company/plan creation, renewals, `grace`/`read_only` status, dealers.

### OTP provider switch (`OTP_PROVIDER=whatsapp | minimoth`, default `whatsapp`)
- **MiniMoth** (`apps/api/src/otp/minimoth.ts`, `MINIMOTH_API_KEY` = `mm_live_...`, `MINIMOTH_BASE_URL` default `https://api.minimoth.dev`): `POST /v1/otp/send {phone}` and `POST /v1/otp/verify {phone, code}` with `X-Api-Key`. MiniMoth makes and checks the code; its session tokens are not used and CrusherDesk's own auth carries on. 200 = verified; a 4xx is a wrong or expired code (a try); 5xx and network errors raise `otp_verify_failed` without costing a try.
- **Same guardrails on both rails:** 60 s atomic resend cooldown, 5 wrong tries then a 15 min lock, 10 sends/IP/hr, daily unique-recipient cap (`WHATSAPP_DAILY_UNIQUE_LIMIT`, default 250), error list, test-send. MiniMoth keys are `otp:mm:*` and hold no code; after a lock MiniMoth's own code expiry is what ends the old code.
- **Console:** the OTP screen and `GET /otp/health` / `GET /overview` report `provider`. Cost estimate: ₹0.136 per delivered WhatsApp message, ₹0.35 per sent MiniMoth OTP (it has no delivery callback, so "delivered" is hidden). The Meta webhook routes stay mounted but are inert under MiniMoth.

### Meta WhatsApp Cloud API OTP Ops
- **Config:** Dedicated Outgrid prepaid SIM (`WHATSAPP_PHONE_NUMBER_ID`, permanent System User token, approved `crusherdesk_otp` Authentication template with One-Tap Copy Code).
- **Security:** 6-digit CSPRNG OTP stored hashed in Valkey with 5-minute TTL, single-use deletion on verify, 5-attempt lockout, and 60-second resend cooldown.
- **Monitoring:** Track daily unique recipients against Meta's **250 unique users/24h unverified limit** (alert at 80% / 200 users to trigger Meta Business Verification), delivery webhook failures, and estimated monthly INR spend (`~₹0.136/OTP` incl. 18% GST).

---

## 6. Schema Additions (`packages/db`)

- **`accounts` (extended):** `company_code` (`varchar(6)`, NOT NULL, unique CI), `onboarding_stage`, `status`, `plan_code`, `trial_ends_at`, `renewal_date`, `max_plants`, `max_devices`, `dealer_id` (FK), `internal_notes`.
- **`super_admins` (new):** `id`, `email` (unique), `name`, `password_hash`, `role` (`owner | onboarding | support | billing`), `totp_secret_enc`, `totp_enabled`, `is_active`, `last_login_at`, `created_at`.
- **`super_admin_audit_log` (new, append-only):** `id`, `super_admin_id`, `action`, `target_account_id`, `target_company_code`, `target_user_id`, `reason_code`, `reason_note`, `metadata_json`, `ip_address`, `user_agent`, `trace_id`, `created_at`.
- **`dealers` (new):** `id`, `name`, `region`, `phone`, `commission_notes`, `is_active`, `created_at`.
- **`support_cases` (extended):** `assigned_super_admin_id` (FK), `resolution_notes`, `bundle_expires_at`.

---

## 7. Core API Contract (`/v1/super-admin/*`)

| Endpoint | Roles | Fresh 2FA | Purpose |
|---|---|---|---|
| `POST /auth/login`, `/auth/verify-totp`, `/auth/logout`, `GET /auth/me` | Public (CF) | Login | Super-admin session & TOTP auth |
| `GET /overview` | All | No | KPIs, renewals, failed jobs, backup lag |
| `GET /accounts`, `POST /accounts` | Owner, Onb, Bill | No | Directory & Step 1 company creation |
| `GET /accounts/:id`, `PATCH /accounts/:id/subscription` | Owner, Bill | Suspend | Status, plan, renewal, quotas, dealer |
| `POST /accounts/:id/plants` | Owner, Onb | No | Step 2 plant setup + GSTIN + series |
| `POST /accounts/:id/members` | Owner, Onb | No | Step 3 Company Admin & Team + passwords |
| `POST /accounts/:id/import/{dry-run,commit}` | Owner, Onb | No | Step 4 bulk customers, vehicles, materials |
| `ALL /accounts/:id/workspace/*` | Owner, Onb*, Sup* | Purge | Full-access proxy to Phase 1 services |
| `POST /accounts/:id/owner/reset-2fa` | Owner | Yes | Scenario #64 atomic 2FA reset + dual audit |
| `POST /accounts/:id/members/:uid/reset-password` | Owner, Onb, Sup* | Owner | Atomic password reset + session kill |
| `POST /accounts/:id/devices/:did/revoke` | Owner, Support | Yes | Force cabin device wipe & slot release |
| `GET/PATCH /support-cases`, `GET /diag-logs` | Owner, Support | No | Case triage, telemetry & bundle export |
| `GET /otp/health`, `POST /otp/test-send` | Owner, Support | No | Meta Cloud API 250/day quota & test send |
| `GET /fleet`, `PATCH /fleet/version-policy` | Owner, Support | Policy | APK versions, offline devices, printer telemetry, APK policy |
| `GET /jobs`, `POST /jobs/:q/:id/retry` | Owner, Support | No | BullMQ queues, failed jobs, OCR stats, single-job retry |
| `GET /team` | Owner, Support | No | Active super-admins (support case assignee) |
| `POST /team`, `PATCH /team/:id` | Owner | Yes | Create and edit super-admins |
| `POST /backups/dr-drill` | Owner | No | Monthly scratch-restore drill record |
| `GET /search` | All | No | Quick jump by company code, phone or case number |
| `GET/POST /dealers` | Owner, Bill* | No | Dealer tracker with referred companies |
| `GET /audit-logs`, `/audit-logs/export.csv` | Owner | No | Immutable audit explorer and CSV |

---

## 8. Phased Build Slices & Acceptance Gates

- **Slice 1 (`feat/admin-onboarding`):** DB migration, `super_admin_tx`, `/v1/super-admin/auth/*`, `/accounts`, `/plants`, `/members`, `/dealers`, `apps/admin` shell + Onboarding Steps 1–3 + Caddy route.
- **Slice 2 (`feat/admin-workspace`):** Step 4 inline masters + embedded Excel importer, sticky `[COMPANY_CODE]` banner, `X-Target-Account-Id` lock, Full-Access Workspace proxy to Phase 1 services.
- **Slice 3 (`feat/admin-support`):** Direct Meta WhatsApp Cloud API OTP service (Valkey hashed 5-min TTL, 5-fail lockout, 60s cooldown, 250/day quota alert), Scenario #64 Owner 2FA reset, atomic password resets, force device revoke, `CD-10000+` queue, `diag_logs` explorer.
- **Slice 4 (`feat/admin-ops`):** Executive dashboard, APK version policy, Bluetooth printer telemetry, BullMQ retry UI, `pgBackRest`/`restic` health card, dealer tracker, audit CSV export, Playwright E2E.

### Acceptance Gates
1. Tenant tokens calling `/v1/super-admin/*` return `403`.
2. Missing or mismatched `X-Target-Account-Id` fails fast (`400`/`403`).
3. Duplicate `company_code` rejected (`409`); editing after first trip/invoice returns `409`.
4. Admin edits increment `server_seq` and converge in Android `GET /v1/sync/pull`.
5. RBAC + `requireFresh2FA` enforced; Valkey 5-fail lockout active.
6. Dual audit logs commit/rollback atomically with domain mutations.
7. `read_only` blocks online creation while accepting offline Android `POST /v1/sync/push`.
8. WhatsApp OTP enforces hashed Valkey 5-min TTL, single-use verify, 5-fail lockout, 60s cooldown, and 80% (200/day) quota alert.
9. `pnpm lint && pnpm typecheck && pnpm test:coverage` + Playwright E2E green before fast-forwarding `main`.

---

## 9. Slice 1 implementation notes

- **Roles:** the spec's team role `manager` is the existing Phase 1 role `partner` (labelled "Manager (partner)" in the console), so the permission matrix, Hide Money and sync rules stay unchanged.
- **Plans:** `accounts.plan_code` (`starter | growth | multi_plant`) is the commercial plan; the Phase 1 `accounts.plan` (`single_plant | multi_plant`) is derived from it and keeps driving existing limits. `accounts.renews_on` is the renewal date.
- **Statuses:** `suspended` is added next to Phase 1's `closed`. Suspended companies' logins are refused (`forbidden`, `account_suspended`); `read_only` refuses `POST /v1/trips` and `POST /v1/invoices` (`read_only_account`) while `POST /v1/sync/push` still applies offline trips.
- **Company code login:** when one phone has memberships in several companies, tenant requests send `x-company-code`; without it the API answers `403 company_code_required` with the codes to choose from.
- **Super-admin sessions:** email + password (Better Auth hashing), then TOTP (RFC 6238, secret sealed with AES-256-GCM using `SUPER_ADMIN_SECRET`/`BETTER_AUTH_SECRET`). The session is an opaque token in Valkey behind an `HttpOnly; SameSite=Strict` cookie scoped to `/v1/super-admin`. Any `Authorization` header or Better Auth cookie on `/v1/super-admin/*` is refused with 403.
- **Audit:** `superAdminTx` writes `super_admin_audit_log` and the tenant `audit_log` (flag `outgrid_admin`, no member actor, same `trace_id`) in the mutation's own transaction.
- **Bootstrap:** `SUPER_ADMIN_INITIAL_PASSWORD=… pnpm --filter @crusherdesk/api admin:seed-super-admin -- --email … --name …` prints the authenticator `otpauth://` URI once; re-running for the same email changes nothing.

---

## 10. Slice 2 implementation notes

- **Target lock:** every `/v1/super-admin/accounts/:id/*` route (except `suggest-code`) requires `X-Target-Account-Id` equal to `:id`. A missing header is `400` (`header/x-target-account-id`), a mismatch or malformed value is `403 target_mismatch`; the check is an `onRequest` hook, so it runs before the session, Valkey or Postgres.
- **Workspace proxy:** `/workspace/*` runs the Phase 1 services inside `superAdminTx` as a synthetic owner `Member` (`OUTGRID_ACTOR`, all live plants). The outer transaction handed to a service turns its own `withTenantWrite` into a savepoint, so the account advisory lock, `stamp_row` `server_seq`, postings, tenant `audit_log`, `super_admin_audit_log` and any enqueued jobs commit or roll back together; jobs are released only after commit. Tenant audit rows carry `actor_user_id = OUTGRID_ACTOR` plus a companion `outgrid_admin` row with the same `trace_id`.
- **Generic edits:** `POST workspace/ops` applies sync-style operations (masters, rates, payments, expenses, trip edits, delete/restore) all-or-nothing without a `sync_ops` row. Trip creation uses `POST workspace/trips` with one per-company "outgrid-console" web device (needs the Company Admin first, else `409 owner_required_first`); it shows in the company's device list.
- **RBAC:** owner everything; onboarding only while `onboarding_stage != live` (`403 account_live` after); support reads and writes, but financial writes need `X-Reason-Note` or `X-Case-Id` (recorded as `reasonNote` / `reasonCode`); billing `403`. Purge needs owner + fresh TOTP and runs as the company's owner user because the SQL function requires an active owner membership; the real admin is in `super_admin_audit_log`.
- **Go-live:** `readiness` and `mark-live` check company code, a plant (GSTIN and address required only if GST billing is enabled), an active Company Admin, one material and one customer (`409 not_ready` with the failing list). Devices are informational. Excel import: `import/dry-run?entity=` takes the raw `.xlsx` body, `import/commit` applies it.
- **Downloads:** CA workbook `{CODE}_{plant|ALL}_{fy}_CA.xlsx`, PDFs `{CODE}_{report}_{from}_{to}.pdf`, attachments `{CODE}_{owner}_{id8}.{ext}`.
- **Console:** sticky amber context bar `[CODE] Name · Status · Exit Workspace`, tabs under `/companies/:id?tab=`; `VITE_APK_URL` is the cabin APK link and `VITE_WEB_URL` the sign-in link in the welcome packet.
- **Clients:** web and mobile read `must_change_password` from `/v1/me` and show Change Password before the app; a `403 company_code_required` shows a company chooser and retries with `x-company-code`; the choice is kept per device.
- **Not in this slice:** devices have no stored pull cursor, so `last_seq` is omitted; password reset, Owner 2FA reset and device revoke are Slice 3; console Playwright E2E is Slice 4.

---

## 11. Slice 3 implementation notes

- **Migration 0010:** `support_cases` gains `assigned_super_admin_id` (FK), `resolution_notes` and `bundle_expires_at`. Cross-tenant reads for the console are definer functions granted to `app_user` (`sa_support_cases`, `sa_diag_logs`, `sa_case_log_lines`, `sa_log_support_access`, `support_expired_bundles`), because `support_cases` is under RLS and `diag_logs`, `support_case_logs` and `support_access_log` are closed to `app_user`. `pnpm db:check` runs `drizzle-kit check`.
- **Onboarding lock:** Slice 1 `POST /accounts/:id/plants` and `/members` answer `403 account_live` to the `onboarding` role once `onboarding_stage = live`.
- **OTP rail:** `apps/api/src/otp/whatsapp-cloud.ts`. Valkey keys `otp:wa:code|tries|cool|lock:<sha256(phone)>` (code = HMAC with the server secret, 300 s), `otp:wa:unique:YYYY-MM-DD` (hashed recipients, 48 h), `otp:wa:month:YYYY-MM` (sent, delivered, failed), `otp:wa:errors`. New recipients are refused past `WHATSAPP_DAILY_UNIQUE_LIMIT`; `/v1/auth/otp/send` also allows ten sends per IP per hour, and sends only to an active member of a live company: any other number is refused `not_registered` (404) before the rail is called, so it never costs an OTP. `/v1/auth/otp/verify` is Login with OTP: the right code opens the same Better Auth session as a password login (`auth_session.login_method = otp`, TOTP still asked of enrolled owners). The webhook is not signature-checked (no app secret in the env list); forged callbacks can only skew the counters.
- **Recovery:** owner 2FA reset deletes `auth_two_factor`, clears `two_factor_enabled` and deletes `auth_session` rows in one `super_admin_tx`. The Company Admin is then asked to enrol an authenticator (`needs_2fa: not_enrolled`) before any 2FA-protected action. Password reset sets the hash, kills sessions and sets `must_change_password` (default true except operators); a login shared with another company changes for both.
- **Device revoke** runs Phase 1 `revokeDevice` through the workspace proxy (synthetic owner, savepoint), so the audit rows are the usual `workspace.device.revoke` pair.
- **Bundles:** `/srv/support/{company_code}/{case_no}/` holds `manifest.json`, `case.json` and `logs.ndjson` (the lines frozen when the case opened); no `entities/`. Links are HMAC-signed, expire with the bundle and still need the admin session. `diag-retention` deletes bundles past `bundle_expires_at` (closing a case expires it at once); the worker's folder removal covers both the new and the older `/srv/support/{case_no}/` layout. `API` and `worker` share the `support-data` volume.
- **Not in this slice:** there is no list of console admins, so the Support screen assigns to "me" or nobody; the API still accepts any active admin id.

---

## 12. Slice 4 implementation notes

- **Migration 0011:** `platform_settings` (`key`, `value_json`, `updated_by`, `updated_at`; keys `recommended_apk_version`, `min_supported_apk_version`, each `{ "version": "1.4.0" }`) and `backup_dr_drills` (append-only for `app_user`). Cross-tenant reads for the overview, fleet, OCR and dealers are definer functions (`sa_overview`, `sa_renewals_due`, `sa_fleet_versions`, `sa_fleet_offline`, `sa_printer_stats`, `sa_ocr_stats`, `sa_dealer_referrals`, `sa_case_by_no`) that return counts, codes and timings only.
- **Overview:** "due" is the trial end for trial companies and the renewal date otherwise, on the IST calendar; `renewals_7d` and `renewals_14d` are cumulative ("within N days") and overdue renewals are counted separately. Offline = a non-web, non-revoked device of a live company with no `last_seen_at` for 24 h. The backup card turns red when no drill is logged in 35 days.
- **Fleet and policy:** printer health aggregates `print.result` (`ok`, `code`, `ms`) over 1–14 days. The policy is advisory: `GET /v1/me` returns `appPolicy: { recommendedApkVersion, minSupportedApkVersion }` so an older APK can show a non-blocking prompt after sync. There is no separate sync config endpoint. Minimum may not exceed recommended; changing either needs a fresh code.
- **Jobs:** all seven BullMQ queues are monitored (the four named in the spec plus `export`, `purge-files`, `postings-rebuild`). Job payloads are never read into a response; the error text is capped at 300 characters. Retry moves one `failed` job back to waiting and is audited with queue and job id.
- **Team:** owner-only create/edit behind a fresh code. A generated password and the authenticator link are shown once (`cache-control: no-store`). An owner cannot deactivate or demote themselves, and the last active owner is protected. Only the owner role sees inactive admins (`?include_inactive=true`).
- **Audit:** page/limit pagination with a total, `action` accepts a prefix ending in `*`, CSV is capped at 10,000 rows, neutralises formula cells and writes an `audit.export` row.
- **Webhook signature:** with `WHATSAPP_APP_SECRET` set, the webhook route parses its body as raw bytes and compares `X-Hub-Signature-256` (HMAC-SHA256, constant-time); the raw-body parser is scoped to that route.
- **Console:** the landing page is the Executive Overview; the directory moved to `/companies`. Support's assignee dropdown reads `GET /team`.
- **E2E:** `apps/admin/e2e` (Playwright, runs in CI after the web suite). It found and fixed one real bug: the prefilled `+91` phone in the master forms failed its own pattern, which silently blocked the submit.
- **Still open:** Step 5 (cabin device and print check) has no browser test because it needs a physical Android device; SMS/e-mail alerting on overdue drills or failed jobs is not built.

### Editing company records

Use **Masters & import → Edit** for a customer, supplier, vehicle or material. The form loads the current row and saves its ID and base version through workspace operations. Cancel discards the draft. Changes apply to the master record without repricing saved trips.

**Team & passwords** lists each member once. Edit a non-owner's display name, role, plants, history, Hide Money or login status. Role changes and deactivation require a fresh authenticator code. The login phone and Company Admin identity stay protected.

**Trips, billing & cash** displays the business date and the recorded trip time in IST. For offline entries this is the device timestamp at save, independent of when the server receives the trip.
