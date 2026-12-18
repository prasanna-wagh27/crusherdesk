# Security, permissions, purge, logging spec (Tech Doc §14, §19, §22, §26; API rows auth/recycle-bin/diag/support/settings; scenarios 21, 50–53, 55, 56, 63, 64)

Implemented already: RLS + `app_user` role + `stamp_row` trigger, `audit_log` append-only, `diag_logs` UNLOGGED partitions + `diag_ensure_partitions`, event catalogue + allow-list (`packages/shared/diag`), pino logger with redaction, Better Auth (phone/email + password, TOTP plugin). `can()` + Hide Money serializer (`packages/shared/permissions`, used by `POST /v1/trips` and sync pull), sync `trace_id` into `sync_ops`/`audit_log`. Not yet: `purge_records`, `/v1/diag/batch`, support tables logic, retention step 5 (account-closure wipe).

## §14 Auth and permissions
Every permission is checked server-side; UI only hides what server would refuse. Single function `can(member, action, resource)` in `packages/shared/permissions`, used by both.

| Item | Behaviour |
|---|---|
| Sign-in | Better Auth, phone or email + password. Owner/partner/accountant password ≥ 8 chars; operators may use 6 digits; owner resets in two taps. Rate limit 5 failures / 15 min per identifier. Public sign-up off |
| Device binding | first sign-in on a device creates `devices` row; session stores `device_id`; every sync call needs a session whose device is not revoked; `x-device-id` header on every request |
| Owner 2FA | Better Auth TOTP for owners; **required for: purge, revoking devices, changing roles, reopening a closed day** (not every login). Backup codes at setup. Lost authenticator + password: backup code, else Outgrid verifies identity and resets 2FA, logged (64). Wrong phone clock breaks TOTP (log `clock_offset_ms`) |
| Owner PIN lock | device-local 4–6 digit PIN on owner/partner devices; asked on open and after 2 min in background; hash in secure storage; 5 wrong tries → full re-login |
| Device revoke | session invalidated; next contact → `device_revoked`; app wipes local DB + files; unsynced ops lost → revoke screen shows last sync time first |
| Removed member | `memberships.active=false` = revoke all their devices (52) |
| Session length | 30 days sliding mobile/desktop; 12 h web |
| Reset operator password (UX rule 5) | server sets temporary 6-digit password, shown once to owner, revokes operator's other sessions, audit entry |

### Default permissions (overrides in `memberships.permissions`)
| Action | Owner | Partner | Operator | Accountant |
|---|---|---|---|---|
| trip.create, boulder.create, expense.create | yes | yes | yes | no |
| trip.edit.own: any uninvoiced trip of the plant, inside the member's `history_days` window, reason required | yes | yes | yes | no |
| trip.edit.any: any age, plus stock adjustments | yes | yes | no | no |
| trip.bin: Move to Bin (uninvoiced, inside the window, reason required; Hide Money too) | yes | yes | yes | no |
| trip.sign (any age, by challan no.) | yes | yes | yes | no |
| payment.in.create | yes | yes | gate cash with a trip only | yes |
| payment.out.create, transfer.create | yes | yes | handover only | yes |
| invoice.create, invoice.cancel (same day) | yes | yes | no | yes |
| day.close / day.reopen | yes / yes (2FA) | yes / no | if allowed / no | yes / no |
| record.delete (Recycle Bin, other records) | yes | yes (owner may switch off) | no | no |
| record.restore (never Hide Money) | yes | yes (owner may switch off) | no | no |
| record.purge | yes (2FA) | no | no | no |
| reports.view, exports | yes | yes | no | yes |
| settings, members, devices | yes | if allowed | no | no |

### Hide Money (server-side redaction)
For `hide_money=true` every API and pull response passes through a serializer removing rates, amounts, totals, tax fields, balances, postings, invoices, cash book, reports. Device still:
- **Trip entry offline**: pushes items quantities only; server prices on receipt (`pricing_source='server'`); device stores trip without amounts (65).
- **Credit check offline**: gets `parties.credit_state` (ok/warn/block), no balances.
- **Gate cash**: operator types cash collected; that one payment amount is returned to him, nothing else.
- **Printing**: slips never show rates/amounts regardless of `print_amounts`; settings screen warns owner.

**History window**: `history_days = N` ⇒ reads/pulls return only `business_date ≥ today_IST − (N−1)`. Device prunes itself; server sends no tombstones for it. Exception: `GET /v1/trips/lookup?challan_no=` returns one unsigned trip of any age, minimal fields only (16, 62).
**Plant scope**: members see only rows with `plant_id ∈ memberships.plant_ids`; account-wide masters visible to all (53). Plan limit: `max_plants` 1 or 3 → `plan_limit` (54). Subscription (Phase 1.5): `accounts.status` read_only → `read_only_account`.

## Errors, limits, headers
Error shape `{code, message_key, details}` (`message_key` translated on client). Codes: `unauthorized, device_revoked, forbidden, validation, locked, deleted, duplicate_key, credit_limit_block, oversell_block, plan_limit, day_closed, needs_2fa, read_only_account, stale_preview, upgrade_required, dependency_rejected, low_confidence`.
Rate limits: 600 req/min per device; sync push 2/s; OCR 300 per account per day (proposed). API enforces min app version (`upgrade_required`).

## §19 Delete, Recycle Bin, purge
| Action | Who | Effect |
|---|---|---|
| Delete | owner; partner if allowed | `deleted_at/by` set; postings removed + re-derived; audit `delete`; challan number stays used; row appears in Recycle Bin, vanishes from lists/reports |
| Restore | owner; partner if allowed | `deleted_at` cleared; postings re-derived; audit `restore`. Refused if the record's day is closed and restore would change closing — owner must reopen day first (56). Refused `duplicate_key` if natural key is now taken |
| Purge | owner + 2FA | below |

### Trip edit and Bin (audit permanent)
- Edit: `PATCH /v1/trips/:id {base_version, changes, reason}` (web) or a sync `cabin_edit` op (phone) with vehicle, customer and site, materials and quantities (lines added or removed), weights, payment mode and gate amount, `note` (web only, never printed). Rates and the discount only for money members with `trip.price`; Hide Money edits are re-priced by the server. Reason presets: `wrong_vehicle, wrong_quantity, wrong_party, wrong_material, payment_mode_change, other` (`other` needs a note). An op from an older app without a reason applies with reason `not_given` and flag `reason_not_given` (Needs Attention). Audit `trip.edited`: old row, new `{reason_code, reason_note, plant_id, challan_no, actor_role, diff[]}` (field, before, after, per line).
- Bin: `POST /v1/trips/:id/bin {reason}` or a sync `delete` op with `{reason}`. Presets `wrong_vehicle, wrong_quantity, duplicate_entry, cancelled_load, other`. Postings re-derived to nothing; every live gate payment of the trip is binned with it (cash and dues reversed) and its ids are kept on the `trip.binned` audit row. The challan number stays used.
- Restore: `POST /v1/trips/:id/restore {reason}` or Recycle Bin restore with `reason` (required when trips are selected): owner/partner, not Hide Money. Postings re-derived; exactly the gate payments binned with the trip come back. Audit `trip.restored`. A gate payment binned with its trip cannot be restored alone (`locked {reason: trip_binned}`).
- Billed trips: edit and bin refused `locked {reason: already_billed}`; outside the window `locked {reason: history_window}`.
- History: `GET /v1/trips/:id/history` (owner/partner, not Hide Money): create, edits with diff, bin, restore, cancel, reject, sign, print; who (name, role), when and why.
- Trips are never purged: `purge_records` raises `entity_not_purgeable` for trips (the original function is `purge_records_any`, not callable by `app_user`), so trip audit history is permanent.

`GET /v1/recycle-bin` (trips show customer, vehicle, date, who deleted and why), `POST /v1/recycle-bin/restore` (owner, partner), `POST /v1/recycle-bin/purge {ids[]}` (owner 2FA; ≤500 records per request, one tx).
Before the 2FA prompt show record count + "Keeping records required by law is your responsibility."

Purge steps (inside `purge_records(p_account, p_entity, p_ids, p_actor)` SECURITY DEFINER, which **re-checks everything itself**):
1. Every id is in the Recycle Bin, same account, purgeable: not billed (`invoice_id null`), not an invoice, not an invoice line, not referenced by an issued invoice. Any billed ⇒ whole request refused `locked` with offending ids; nothing purged (55).
2. Delete dependents: trip items, attachments rows, OCR results, sync_ops for those entity ids (postings already removed).
3. Delete every `audit_log` row whose `entity_id` is a purged record; delete every `diag_logs` and `support_case_logs` line whose `entity_ids` include one.
4. Insert `tombstones` so every device deletes local copy, files, and local diag lines.
5. Insert one `purge_events` row: who, when, count per entity type; no ids/numbers/values.
6. Inside the same transaction, `purge_records` writes one `purge_cleanup` outbox row per file (`kind=file`, storage key) and per `/srv/support/<case_no>/` folder of cases whose `touched_entity_ids` include a purged id (`kind=support_case`), and tombstones the posting rows it deletes. After commit the API nudges the `purge-files` queue (`purge-drain` job); the worker also drains on boot and every 15 min (`PURGE_DRAIN_CRON`), so a lost job or a crash between commit and enqueue never strands a file. The drain is idempotent: a missing file counts as done; each row sets `done_at` (and `bundle_deleted_at` on the case); a failure increments `attempts` and stores a technical `last_error` code (no paths, no names). A nudged drain that left failures is retried and alerts (`job.purge.drain` warn), alert after 24 h. Paths outside the files/support roots are refused (`storage_key_outside_root`).
`app_user` has only INSERT/SELECT on `audit_log` (append-only enforced by Postgres) and no DELETE on business tables.
Edge cases: device offline holding purged record deletes it on next pull; its push of an upsert, delete or restore of a purged id → rejected `deleted {reason: purged}` (tombstone checked inside every push transaction), dropped. Trips are not purgeable; a gate payment binned with its trip may be purged alone. Purge is irreversible from the app. What remains: purge event line, the challan number gap, backup copies until the backup window ends.

## §22 Security / ops requirements
Transport HTTPS only (Cloudflare + Caddy, HSTS); Postgres/Valkey never public. SSH keys only, firewall 80/443 from Cloudflare, 22 from admin IPs, fail2ban. Encrypted disks/volumes/S3. **Tenant isolation**: `account_id` from session in every query + RLS on every table; tests do cross-account reads and must get zero rows (account A's session asking B's ids → 404). Secrets: Zod-validated env at boot, in Coolify; apps hold no DB/storage credentials beyond their role. Files on disk outside any web root; upload/download only through API with tokens valid 5 min (upload) and 10 min (download), checked against role and Hide Money. `audit_log` append-only for all roles; only the purge path deletes from it. Backups: pgBackRest WAL + nightly full to S3 Mumbai, restic nightly for files, weekly VPS snapshot, 30-day retention default, monthly restore test; DR target < 4 h; diag logs not restored (UNLOGGED). Monitoring: Sentry all apps (scrubbed), uptime on `/healthz` `/readyz`, disk/CPU/mem alerts 80%, backup-age alert (WAL > 2 h, nightly > 26 h). pino JSON logs with `account_id, device_id, op_id, trace_id`, no business values, 14 days on disk. Ops alerts: sync push error rate > 2%, OCR failures > 20%, queue lag > 10 min, nightly totals mismatch. Support Phase 1: screen-share with owner present; data fixes only via logged admin script. Releases: migrations backward compatible for one app version. DPDP: owner = data fiduciary; breach notice 72 h (proposed); data deleted 30 days after account closes (incl. diag/support rows and bundle folders).

## §26 Diagnostic logs and support

### Rules
- Logs hold **technical only**: IDs, event names, timings, reject codes, validation key paths (never values), calc branch/reason codes, printer bytes/errors, sync cursors, clock offsets, crash stacks. **Never**: party names, vehicle numbers, amounts, quantities, rates, material names, phone numbers, notes, typed text, credentials, tokens, Authorization/Cookie, photo contents (only attachment id, size, mime). Same rule for `diag_logs`, pino files and Sentry.
- Enforcement: per-event allow-list of keys by type (`id, ids, count, ms, bytes, code, codes, bool, enum`); unknown key dropped + counted `log.dropped_key`; strings > 64 chars rejected; deny-list for header/body keys as second guard; exceptions logged as class+code+field path (message replaced by code); Sentry `beforeSend` strips message, request body, input breadcrumbs. No helper exists to log record values.
- Retention: 14 days full detail (one global constant, no per-account setting); error summary 90 days (counts only); support-case hold = closed + 30 days. On for every account, no owner switch in Phase 1. Readers: Outgrid support + agents per case via bundle only; customers never.

### Line format (one JSON object; same logger package for API, worker, clients)
`{received_at, device_at, clock_offset_ms, lvl, src, evt, trace_id, session_id, op_id, account_id, plant_id, user_id, device_id, app_version, entity, entity_ids[], data{...allow-listed}}`
- `evt` from catalogue: `nav.* action.* db.write sync.* print.* ocr.* auth.* calc.* job.* infra.*`. Unknown event fails the build.
- **One `trace_id` per user action** (created on Save/Print tap), sent as `x-trace-id` on every call; carried by client lines, API lines, `sync_ops.trace_id`, `audit_log.trace_id`, worker jobs. `session_id` = one per app launch. Sort by `device_at − clock_offset_ms`.
- Levels: error, warn, info, debug (debug not written in normal running; 500-line in-memory lead-up buffer flushed on error).

### Tables (migration `0001_security.sql` implements these)
```sql
create table diag_logs (id bigint (sequence on PG16), received_at timestamptz not null default now(),   -- partition key
  device_at timestamptz, clock_offset_ms int, account_id uuid not null, plant_id uuid, user_id uuid, device_id uuid,
  device_seq bigint,                                                 -- per-device strictly increasing
  src text not null,                                                 -- client|api|worker|infra
  lvl text not null,                                                 -- debug|info|warn|error
  evt text not null, trace_id uuid, session_id uuid, op_id uuid, entity text,
  entity_ids uuid[] not null default '{}', app_version text, data jsonb not null default '{}')
  partition by range (received_at);
-- one UNLOGGED partition per IST day: create unlogged table diag_logs_20261205 partition of diag_logs
--   for values from ('2026-12-05 00:00+05:30') to ('2026-12-06 00:00+05:30');
create index on diag_logs (account_id, received_at desc);
create index on diag_logs (account_id, device_id, received_at desc);
create index on diag_logs (trace_id);
create index on diag_logs using gin (entity_ids);

create table diag_device_state (device_id uuid primary key, account_id uuid not null, last_seq bigint not null,
  updated_at timestamptz not null default now());
grant insert on diag_logs to diag_writer;  grant select, update, insert on diag_device_state to diag_writer;
grant select on diag_logs to support_reader;                         -- app_user has NO access

create table diag_error_summary (day date not null, account_id uuid not null, device_id uuid, src text not null,
  evt text not null, reject_code text, line_count int not null, first_at timestamptz, last_at timestamptz, sample_trace_id uuid);
create unique index on diag_error_summary (day, account_id, coalesce(device_id,'00000000-0000-0000-0000-000000000000'::uuid),
  src, evt, coalesce(reject_code,''));

create table support_cases (id uuid primary key, case_no text unique not null,                      -- CD-0123; padded to ≥4 digits, never truncated (CD-10000)
  account_id uuid not null, plant_id uuid, opened_by uuid, device_id uuid,
  category text,                                                     -- print|totals|missing|stuck|other
  note text,                                                         -- user's words; cleared at close
  happened_at timestamptz, screen text, entity text, entity_id uuid,
  severity text not null default 'normal',                           -- low|normal|blocking
  status text not null default 'open',                               -- open|investigating|resolved|closed
  findings text,                                                     -- no values
  data_consent text not null default 'none',                         -- none|requested|approved|declined
  data_consent_by uuid, data_consent_at timestamptz, data_consent_via text,   -- app|phone|whatsapp
  touched_entity_ids uuid[] not null default '{}', bundle_deleted_at timestamptz,
  opened_at timestamptz not null default now(), closed_at timestamptz, hold_until timestamptz);       -- closed_at + 30 d
create index on support_cases using gin (touched_entity_ids);

create table support_case_logs (id bigint generated always as identity primary key,
  case_id uuid not null references support_cases(id) on delete cascade, received_at timestamptz not null,
  device_at timestamptz, clock_offset_ms int, account_id uuid not null, plant_id uuid, user_id uuid, device_id uuid,
  device_seq bigint, src text not null, lvl text not null, evt text not null, trace_id uuid, session_id uuid, op_id uuid,
  entity text, entity_ids uuid[] not null default '{}', app_version text, data jsonb not null default '{}');
create unique index on support_case_logs (case_id, device_id, device_seq) where device_seq is not null;
create index on support_case_logs (case_id, device_at);
create index on support_case_logs using gin (entity_ids);

create table support_access_log (id uuid primary key, case_id uuid not null, actor text not null,
  action text not null,                                              -- bundle_build|query|export|owner_consent|close
  params jsonb, at timestamptz not null default now());
```
Postgres cannot make a partitioned parent UNLOGGED; every partition is created `UNLOGGED`. Crash/restore empties `diag_logs`; retention job recreates partitions. Move to own DB `crusherdesk_diag` if > 25% of DB size.

### Job `diag-retention` (BullMQ, 02:30 IST)
1. Create next 2 days of UNLOGGED partitions + any missing today/yesterday; alert if tomorrow's missing at 23:00. (**built**)
2. Partition older than 14 d: insert one `diag_error_summary` row per day/device/event/reject_code from warn+error lines, then drop partition.
3. Delete `diag_error_summary` older than 90 d.
4. Closed cases past `hold_until`: delete `support_case_logs` rows + `/srv/support/<case_no>/`, set `bundle_deleted_at`, keep `findings`.
5. Account-closure wipe (closed > 30 d): delete its rows in `diag_logs`, `support_case_logs`, `support_cases`, bundle folders.
6. Log result; alert on failure.

### Device capture and upload
- Local buffer: SQLite `diag_events` (+ `diag_event_entities(event_id, entity_id)`), web IndexedDB ring buffer; cap 14 days or 20 MB, oldest dropped; async batched writes.
- Tombstone pull ⇒ device deletes local diag lines for that entity in the same tx as the record + files.
- Upload `POST /v1/diag/batch` (gzipped NDJSON ≤500 lines or 256 KB) after each sync cycle and every 5 min online, lower priority than sync. Server, in one tx: (1) drop lines whose `entity_ids` intersect account tombstones; (2) drop lines with `device_seq ≤ diag_device_state.last_seq`; (3) insert rest into current partition by `received_at`; (4) set `last_seq` to highest `device_seq` in batch **including dropped lines**. A `device_seq` repeated inside one batch is kept once (first wins, the rest count as `duplicate`). The device's `diag_device_state` row is created with `INSERT … ON CONFLICT DO NOTHING` before `SELECT … FOR UPDATE`, so two concurrent first uploads serialise instead of both inserting.
- `?case=<id>`: writes `support_case_logs`; skips budget and `last_seq`; dedup by unique index; still applies tombstone rule.
- Budget: ~1 MB/device/day normal then only warn+error; server 429 above 2 MB/device/day; case uploads exempt.
- Offline for days: lines wait, drop after 14 d on device; stored by `received_at` so backfill lands in today's partition.

### Report a problem (user flow, Marathi first)
Owner: Settings → समस्या कळवा. Operator: tap sync pill → समस्या कळवा. Chips: प्रिंट होत नाही / हिशोब चुकला / ट्रिप किंवा माल दिसत नाही / ॲप अडकले / इतर; optional when: आत्ता / आज सकाळी / काल; optional one-line note with hint नावे किंवा रक्कम लिहू नका. Send: upload last 24 h logs (≤5 MB, `?case=`) + create `support_cases` row (screen id + open entity id). Receipt: तक्रार क्रमांक CD-0123. Offline: queued, pill shows पाठवणे बाकी. Records asked from owner via one Needs Attention line with मंजूर / नकार (sets `data_consent`); operators never see it; approval covers only records the case touches and ends at close; phone/WhatsApp approval recorded by staff + `owner_consent` row in `support_access_log`. Outgrid-opened case copies device's last 3 days. On open the server copies `diag_logs` from 24 h before `happened_at` (or `opened_at`) to now into `support_case_logs`.

### Support bundle (no agent DB access)
`pnpm support:bundle --case CD-0123` (reads via `support_reader`; writes `/srv/support/CD-0123/`; writes every referenced record id to `touched_entity_ids`; refuses `entities/` unless `data_consent='approved'`; every build/query/export/consent writes `support_access_log`):
`manifest.json` · `timeline.ndjson` (all lines merged, sorted by clock-corrected time) · `traces/<trace_id>.json` (client+API lines, sync_ops row, audit_log metadata only, worker jobs) · `sync_state.json` · `integrity.json` (trip totals vs invoice lines, postings vs payments, duplicate challan numbers, stuck outbox, orphan attachments; no amounts) · `environment.json` · `entities/<entity>-<id>.json` (live row + full audit history; **owner approval required**).
Symptom → first place: print → `print.*`; wrong total → `calc.*` + `integrity.json`; trip not on other device → `sync.push.op` + other device pull cursor; challan clash → `device_number_blocks` + integrity; crash → Sentry id + last `nav.*`; OCR wrong → `ocr.*` + Langfuse; cannot log in → `auth.*` + `clock_offset_ms`.

### Tests (Tech Doc §26.9) — each is a Vitest case
Allow-list (name/number/phone dropped; unknown key dropped+counted; >64 chars rejected; unknown event fails build) · credentials never in diag_logs/pino/Sentry · Sentry scrub · trace linking (one Save → client, API, `sync_ops.trace_id`, `audit_log.trace_id`, worker rows) · partition routing (device_at +3 d / −40 d lands in today's partition) · UNLOGGED (every partition `relpersistence='u'`; recreated after simulated crash) · idempotent upload (same batch twice once; ≤ last_seq inserts nothing) · offline report creates one case · case upload after wipe lands in full · budget (>1 MB warn/error only; case full; 429 > 2 MB) · lead-up buffer · retention drops exactly the >14 d partition, summaries 90 d, no per-account setting · case hold · purge: DB / devices / offline backlog (last_seq still advances) / bundle folders (retry after forced failure) · account closure · owner consent (none/declined ⇒ no `entities/`) · clock order (+4 min / −2 min devices) · bundle for seeded rejected trip · access (`support_reader` cannot update/delete; `app_user` cannot select `diag_logs`; every bundle build writes `support_access_log`).
Phase 1 scope: logger + catalogue + allow-list + Sentry scrubbing, `trace_id` everywhere, client buffer + tombstone purge, `/v1/diag/batch`, UNLOGGED partitions + retention, समस्या कळवा + case upload. Phase 1.5: bundle CLI, 1-tap consent, `diag-leak-scan`, admin console, verbose mode, spike alert.

## Other tests owned by this file
Permissions: matrix role × endpoint × Hide Money on/off × window; snapshot response keys; no forbidden fields (50, 51, 53). Tenancy: two accounts, every endpoint with A's session asking B's ids → 404. Acceptance map: operator window + Hide Money + purge 2FA = permission matrix + rows 16, 50–53, 55.

## QA scenarios
21 owner deletes trip online while operator edits offline: push rejected `deleted`, device restores server state · 50 operator hits report URL on web: 403 `forbidden` · 51 Hide Money user calls API directly: money fields absent · 52 member removed while device offline: `device_revoked`, local wipe · 53 partner restricted to plant B opens all-plants dashboard: only plant B · 55 purge with one billed trip: whole request refused · 56 restore into a counted day: goes through, count marked `count_changed` · 63 subscription expired (Phase 1 manual): owner contacted from renewal sheet · 64 owner forgets password + loses authenticator: backup code, else Outgrid verifies identity and resets 2FA, logged.
