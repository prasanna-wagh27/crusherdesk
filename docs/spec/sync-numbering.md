# Sync & numbering spec (Tech Doc §12, §13, API rows for devices/sync/numbering/files/trips, scenarios 18–28, 61–62, 66)

## Implemented (Slice 2, `apps/api/src/sync`, `apps/api/src/devices`)
- **Endpoints**: `POST /v1/devices/register`, `GET /v1/devices`, `POST /v1/devices/:id/revoke`, `POST /v1/numbering/blocks`, `POST /v1/sync/push`, `GET /v1/sync/pull`. Tests: `apps/api/test/sync.test.ts` (scenarios 18–23, 25–28, 61, 62, 65; 24 is device-side).
- **Push entities**: `vehicles`, `parties`, `royalty_passes` (masters; natural keys reg no. / type+phone / pass no.), `trips` (items inline in the payload, same line id = same item), `payments`. Others → `rejected validation entity_not_supported` until their slice. Actions `upsert | delete | restore` (Recycle Bin; postings removed / re-derived).
- **Trip payload** = `POST /v1/trips` body (snake_case) + `device_at`, `challan_no` (own block or `null` → `SRV`), `status` (`entered|printed|signed|cancelled|rejected`; reason required for the last two), `paid_now_paise`, `royalty_pass_id`. The server always prices with `packages/shared/calc` from the sent inputs (rates looked up when omitted); device-sent totals are never trusted. Printed GST/non-GST kind follows the challan prefix.
- **Rejections** are recorded in `sync_ops` too, so a replay returns `duplicate` with the stored code. `duplicate` of an applied op returns the current `version` (and `assigned` for `SRV` numbers). Unique/FK violations map to `duplicate_key` / `not_found`; a `not_found` pointing at an entity a previous push rejected becomes `dependency_rejected`.
- **Edit rules**: billed, cancelled or rejected trips and (operators) rows before the history window → `locked` (a counted day never locks: count only, see Day closing); operators edit only their own trips; flags `concurrent_edit`, `edited_after_print`, `credit_breach_offline` (block) / `credit_override` (warn), `oversell_offline`, `clock_drift`. Offline trips are never refused for credit or stock.
- **Pull**: one `REPEATABLE READ` snapshot; each table read `limit+1` rows past the cursor, merged by `server_seq` and cut at `limit` (no row at or below `next_cursor` can be missed). Plant rows → member's plants; dated rows → history window, or a rolling 90 days for members without one; postings in full; invoices only for `invoice.create` roles. Hide Money: `HIDE_MONEY_EXCLUDED` never sent, `HIDE_MONEY_FIELDS` stripped (`packages/shared/permissions`), payments/expenses only the member's own; the operator's own trip keeps `paid_now_paise`.
- **Decisions**: device codes start at `001`, base36, never reused; a device holds at most 2 open blocks per series (top-up is idempotent; more calls return the newest); `last_sync_at` is set on every push and on a pull that reaches `has_more=false` (pull uses `pg_try_advisory_xact_lock` so it never waits behind a write); revoke needs `devices` permission + a TOTP-enabled login (`needs_2fa`) and closes open blocks; push rate limit `SYNC_PUSH_PER_SEC` (default 2). Owner 90% block warning and photo uploads come with the Needs Attention and uploads slices.

## Implemented (Slice 3, `apps/api/src/{sync,trips,masters,cash,security}`)
- **Endpoints**: `GET /v1/masters/{vehicles,parties,materials,party_sites,rates,freight_rates}?q=&plant=` (online search; rate cards are `hide_money`-forbidden for Hide Money members), `GET /v1/trips` (plant/from/to/party/status/challan_no/vehicle/royalty_pass_id, `limit`/`offset`, `has_more`; operators floored at their history window), `GET /v1/trips/lookup?challan_no=`, `POST /v1/trips/:id/{sign,cancel,reject}`, `GET /v1/parties/:id/ledger?from&to`, `GET /v1/cashbook?plant&date`, `POST /v1/day-closings`, `POST /v1/day-closings/:id/reopen`. Tests: `apps/api/test/{lifecycle,cashbook,sync-entities}.test.ts` (scenarios 1, 13-17, 29-35, 40-46, 50-53).
- **New push entities**: `materials` (owner/partner; operators with trip creation access can add a material to their plant and change its name, unit and default price, but not all-plant materials or any other field; never Hide Money), `freight_rates` (owner/partner; never Hide Money), `parties` (any trip creator adds; settings holders and the creator edit; operators may correct any customer's name, phone and village, never GSTIN, state, GST, credit terms, active or type), `rates` (owner, accountant, or a partner allowed `settings` or `rates.manage`. Operators with trip creation access can set and revise today’s customer ex-plant price at their plant. Never Hide Money), `party_sites` (any trip creator), `expenses`, `cash_transfers` (money roles), `boulder_entries`, `stock_adjustments` (owner/partner), `royalty_purchases` (money roles). References must be live rows of the same account (`not_found` otherwise); dated rows follow the trip edit rules (history window, creator or `trip.edit.any`); a counted day takes new, edited, deleted and restored rows like any other day; plant is immutable after create. Postings are deleted and re-derived on every upsert, delete and restore.
- **Posting rules**: cash expense = negative cash posting (UPI/bank: none); `handover`/`deposit` negative, `float_in` positive; boulder entry credits the supplier (`boulder`) and, for each material with `yield_bp`, writes a `produced_est` stock posting = tons x yield / tons-per-brass. Per-trip load uses the vehicle's `boulder_tons_per_trip_milli`; unknown tons -> no estimate, flag `tons_unknown`, per-ton amount 0. Own-quarry entries (no supplier) owe nobody. Hide Money devices send no rate: the entry is saved and owes nothing.
- **Flags**: `created_inline` (vehicle auto-created on trip create, `owner_type = customer`, `tare_kg` from the trip), `duplicate_trip_warning` (same vehicle + party within 20 min, `DUPLICATE_TRIP_WINDOW_MS`), `pass_short` (pass brass < trip brass), `tons_unknown`. The trip sync payload accepts `reprint_count` (server keeps the max, audits `reprint`).
- **Step-up 2FA**: `requireFresh2FA` reads a TOTP from `x-totp-code`, verifies it against the member's enrolled factor, rejects a reused code for 90 s (`code_used`) and locks after 5 failures (`rate_limited`). Wired into `POST /v1/day-closings/:id/reopen` (Owner only) and `POST /v1/devices/:id/revoke` (replaces the old "2FA enabled" check; `needs_2fa` is now `not_enrolled`).
- **Day closing**: server time; `expected` = opening + cash postings, `counted` from the request; a non-zero difference needs a reason; a closed day cannot be closed twice (`day_closed`); reopening a day that is open is a validation error. Count only, no lock (Prasanna, 2026-12-14): closing saves the count and never refuses a write. A late write lands, and Needs Attention marks the count `count_changed` when a cash posting dated after the plant's previous count and up to the counted day has a `server_seq` above the closing's; the amount is how far that day's Cash in Hand moved since the count. Reopening and counting again clears the mark.
- **Removed members**: migration `0004` makes `member_accounts()` return inactive rows so a removed or revoked member gets `device_revoked` instead of `forbidden`.
- **Not built here**: opening-stock posting, dashboard / Needs Attention reads for scenarios 40, 43, 46 (covered at the data level only).

## Local storage
Mobile `expo-sqlite`; desktop (Phase 2 per BRD v3.2) `better-sqlite3` in Electron main over IPC; web online-first, unsent drafts in IndexedDB. All share `packages/local-db` (subset of server tables + `outbox` + `sync_state`).
```sql
-- client SQLite
create table outbox (op_id text primary key,            -- uuid v7
  entity text not null, entity_id text not null,
  action text not null,                                  -- upsert|delete|restore
  payload text not null,                                 -- full row JSON after the change
  base_version integer,                                  -- null for create
  created_at text not null, attempts integer not null default 0, last_error text,
  state text not null default 'pending');                -- pending|sent|rejected
create table sync_state (key text primary key, value text);   -- cursor, device_id, block info
```
Server is source of truth for derived data (postings, invoice numbers, statuses set by others).

## Push `POST /v1/sync/push`
Body `{ops:[{op_id, entity, entity_id, action, payload, base_version, device_at, trace_id?}]}` → `{results:[{op_id, status, version?, code?, canonical_id?, assigned?}]}` (`assigned` = server-set values, e.g. challan number). An operation can carry its action trace ID. Requests from older clients use the batch’s `x-trace-id`.
1. Client sends ≤200 pending ops in creation order: every 15 s online, on app focus, right after a save. Rate: 2 push/s per device.
2. Every write (push, REST, worker, purge) takes the account advisory lock via the `server_seq` trigger ⇒ server_seq order = commit order per account.
3. Per op: `op_id` in `sync_ops` → `duplicate` (return stored result). Else validate with entity Zod schema + `can()`, apply, re-derive postings, write `audit_log`, record `sync_ops` — one transaction.
4. Result `applied` (+new `version`) | `duplicate` | `rejected`(code). Client deletes applied+duplicate. A rejected op leaves the outbox and moves to `rejected_ops` (local v4) with its payload and code, so nothing typed is lost; the device shows the server copy meanwhile. The sync pill turns red ("Not saved") and the support page lists each one with Send again (re-queued as a new `op_id`, same `device_at`) and Remove (two taps). Two answers keep nothing: `duplicate_key` with a `canonical_id` (merged) and `deleted` (QA 21). The rejection also shows on the owner's Needs Attention.
5. Ops apply in order; an op depending on a rejected op (same `entity_id`) → `dependency_rejected`.

## Pull `GET /v1/sync/pull?cursor=<server_seq>&limit=1000`
→ `{rows:{entity:[...]}, tombstones:[...], next_cursor, has_more}`
1. Rows with `server_seq > cursor` for the account, filtered by caller's plants, role, history window; money fields removed when Hide Money.
2. Retired postings (`party_postings`, `cash_postings`, `stock_postings` get `deleted_at` when re-derived or their source is cancelled/deleted; never updated otherwise) come back as rows with `deleted_at` set and a new `server_seq`, so an incremental pull removes them; the client deletes such rows locally. A fresh pull (`cursor=0`) skips retired postings. Incremental and fresh pulls converge to the same live set (`apps/api/test/audit-fixes.test.ts`). Tombstones for **purged rows only** (purge also tombstones the posting rows it deletes); device applying one also deletes local diag lines (SQLite `diag_events`, web IndexedDB) whose `entity_ids` contain the record. Rows leaving a member's history window are never sent; device prunes itself from its `history_days`. A change to the member's plants or role ⇒ full re-sync of their devices.
3. Client loops until `has_more=false`; one SQLite tx per page; replace local row when server version is higher.
4. First sync on a new device: masters in full; transactional data only for history window (operators) or last 90 days (others); older on demand online.

## Slice 6 client contracts

`packages/local-db` mirrors the server’s pull tables with Drizzle SQLite and a versioned migration. Open one file per account and device, then pass Expo SQLite’s synchronous connection to `LocalDatabase`. Persist returned device blocks through `storeNumberBlocks()` on registration. Call `stageNewTrip()` to reserve a challan and create its outbox operation atomically. Use `readLocalRow()` to read an authoritative row with pending local edits applied. Accepted edits stay visible until a complete pull; rejected edits fall back to the server copy. The first pull after a permission change requires a fresh replica for the new scope.

Use one `createSyncLoop()` per replica. Call it on save, reconnect, focus and while online at the exported interval. Run file cleanup, photo upload, and diagnostic upload independently. Photo capture supplies a compressor, file adapter and current storage measurement. Apply purge rows and enqueue file cleanup in the same SQLite transaction as the cursor. The file adapter removes the files idempotently and cleanup retries on the next run if removal fails. App-side SQLite lifecycle, connectivity listeners, storage measurement, and Bluetooth drivers are integrated by the mobile app.

## Conflicts
| Case | Rule |
|---|---|
| Two devices create records | no conflict (different UUIDs, different challan blocks) |
| Edit, `base_version` = current | apply, `version+1` |
| Edit, stale `base_version`, editable record | apply (last received wins); audit keeps old values + flag `concurrent_edit` |
| Edit to billed / cancelled / day-closed trip by someone not allowed | reject `locked`; client restores server copy |
| Edit to deleted record | reject `deleted` |
| Upsert / delete / restore of a purged id (tombstone exists) | reject `deleted {reason: purged}`; checked inside every push transaction, before any write |
| Stale offline status on a signed trip | stored `signed` (and its `signed_at/by`) wins; flag `stale_status_ignored`. Status only moves forward (`entered < printed < signed`); `cancelled`/`rejected` always apply. A push that signs stamps `signed_at/by` from the server |
| Edit / delete / restore of a row in a plant outside the member's plants | `forbidden`, checked against the **stored** row's plant (not the payload); `payments.plant_id` is immutable (`validation immutable`) |
| Edit of a payment someone else entered | only its creator, the owner or the accountant may change it (`forbidden not_creator`; partners included); `payments.direction` is immutable (`validation immutable`); an operator's edit is also held to their history window (`locked history_window`) |
| Phone clock wrong | every pull page carries `server_at`; the phone keeps the offset to it (`sync_state clock.offset_ms`) and dates entries from the server time plus a monotonic timer while the app runs, or the stored offset after a restart. A phone that has never synced dates from its own clock and shows `cabin.clockUnknown` |
| Sign-out | erases the phone (local database, PIN, device claim) so the next account signs in fresh. Allowed only when nothing is left on the phone (`unsentCount`: pending outbox + `rejected_ops` + `photo_queue`); otherwise the sheet shows "Sync first" with no sign-out button, and `App.tsx` refuses any other sign-out path |
| Trip with a typed rate or a discount from a member without `trip.price` (operators by default) | `forbidden price_locked`: the line rate must be the looked-up rate and the discount must stay as saved (0 on create). The owner and accountant set the per-material rates; the app shows operators no rate field or discount |
| Duplicate item ids in one trip | `validation duplicate_item_id`, before pricing or writing |
| Delete then edit from another device | edit rejected `deleted`; owner can restore from Recycle Bin |
| Masters edited on two devices | last received wins; no field merge; audit keeps both |
| Duplicate natural key (vehicle reg, pass number) created offline on two devices | second create → `duplicate_key` + `canonical_id`; server writes `entity_aliases` row, rewrites references to the duplicate in the rest of the same push (masters precede trips in outbox order) and in later pushes; client rewrites local rows + pending outbox payloads to canonical id, drops its copy |

## Photos
Row syncs first with `attachments.status='pending'`. Separate queue: `POST /v1/uploads` → signed token → `PUT /v1/files/:id` (API streams to disk; compressed JPEG ≤300 KB, long edge 1280 px) → `POST /v1/uploads/:id/confirm`. Retry with backoff; never blocks record sync. Storage: warn at 85% device storage, stop photos at 95% (records still save).

## Health
Client shows outbox count; `devices.last_sync_at` feeds the Phase 1.5 "device not synced" alert.

## Boulder inward slips (Slice 1)
- Setting `plant_settings.boulder_slip_print` (default false). When on, the plant has a `challan_series` row `kind = 'boulder_in'`, prefix `{plant_code}IN`; numbers are `{plant_code}IN-{device_code}-{6-digit}`. Devices get `boulder_in` blocks at registration (members with `boulder.create`) and top up at 70% like dispatch series; `SRV` (sync push) and `WEB` (web, console) are the fallbacks and the push result carries `assigned.entry_no`.
- `entry_no` must come from the pushing device's own block (else `validation`) and is unique per account (`duplicate_key`).
- `boulder_rates` pushes and pulls for money roles only (`boulder.rates` permission: owner, partner if allowed); Hide Money devices never receive them or any money field of `boulder_entries`, and see `paid_now_paise` only on their own entries.
- Local SQLite `user_version` 2 appends the new columns and `boulder_rates`; version 1 installs upgrade in place.

## Diesel log (Slice 2)
- New push/pull entities `machinery` (perm `machinery.manage`: owner, partner if allowed; every role pulls it, Hide Money devices included) and `fuel_entries` (perm `fuel.create`, plant-scoped). Hide Money devices pull fuel entries without `amount_paise` and keep none locally; the server keeps what they typed and posts it.
- A device may send `vehicle_reg` instead of `vehicle_id`: the server normalizes it (`MH 12 AB 1234` = `MH12AB1234`), resolves it to an existing vehicle or creates a `hired` one in the same transaction.
- `photo_required.fuel`: the phone puts the photo's id in `proof_ids`, and the outbox holds that entry and its later edits until the photo has uploaded; the server refuses the entry without it (`validation`). Upload `owner_type` is `fuel`.
- A counted day takes diesel entries like any other day (count only); a cancelled entry is locked. Old APKs skip the unknown entities on pull and keep sending diesel as an `expenses` row, which the server keeps accepting.
- Local SQLite `user_version` 3 adds `machinery` and `fuel_entries`; v0, v1 and v2 installs upgrade in place.

## Numbering
Challan numbers: offline per-device blocks. Invoice numbers: server only, consecutive. Never share a series.

**Challan format** `{plant code}{G|N}{R|-}-{device code}-{6-digit seq}`, e.g. `A1GR-003-000457` (plant A1, GST, royalty, device 003; device code = 3 base36 chars). Series created lazily per plant per used GST/royalty combo (`challan_series`, unique `(plant_id,gst,royalty)`).

| Rule | Behaviour |
|---|---|
| Block size | 1,000 numbers per device per series; first block issued at device registration |
| Top-up | at 70% used and online, device calls `POST /v1/numbering/blocks {series_id}`; server allocates from `max(end_no)+1` under a row lock; blocks never overlap |
| Exhausted offline | trip saved `entered` with `challan_no = null`, "number pending" badge, cannot print until online. On push the server assigns next number from plant's server series (code `SRV`) in the same tx, returns it in `assigned`; printing then allowed. Owner warned at 90% used |
| Gaps | number consumed on save even if trip later cancelled; cancelled trips keep number + reason |
| Reprint | same number, `reprint_count+1`, slip stamped DUPLICATE, audit `reprint` |
| Device revoked | unused block range closed (`exhausted_at`); used numbers stay valid |
| Device reinstalled | new `devices` row, new code, never reuses old block (scenario 28) |
| Web / server | only mobile/desktop get a code + blocks. Web trips (online-only) take numbers from per-plant server series code `WEB` allocated in the same tx as the trip. `WEB`/`SRV` can never be device codes (DB check). Implemented table: `server_challan_counters` |

**Invoice format** `{prefix}{fy}/{seq}` e.g. `A1/2627/0042`; non-GST `A1-N/2627/0042`; ≤16 chars (plant code ≤3; the longest non-GST number `ABC-N/2627/99999` caps that series at 5 digits). The hyphen cannot occur in a plant code, so a non-GST prefix never equals another plant's GST prefix (the old `A1N/` equalled plant `A1N`'s). Series created before this change keep their stored prefix; already-issued numbers never change. A number that already exists returns `409 duplicate_key {reason: invoice_number_taken}`; a full series returns `validation series_exhausted`.
- Assigned server-only inside the invoice tx: `select … for update` on `invoice_series`, take `next_no`, increment.
- FY: new series row on 1 April (Asia/Kolkata), starting at 1.
- Draft offline, issue online only; draft has no number.
- Cancelled numbers stay used, shown cancelled in exports, never reissued.
- Non-GST documents: separate `invoice_series` (`kind=non_gst`, prefix `A1-N/`), printed "not a tax invoice".

## Endpoints (this area)
| Method + path | Who | Notes |
|---|---|---|
| `POST /v1/devices/register` | all | mobile/desktop get 3-char code + first number blocks; web gets neither |
| `GET /v1/devices`, `POST /v1/devices/:id/revoke` | owner (2FA) | revoke screen shows last sync time first; next contact → `device_revoked`, app wipes local DB + files |
| `POST /v1/sync/push`, `GET /v1/sync/pull` | all | above; every call needs a session whose device is not revoked + `x-device-id` |
| `POST /v1/numbering/blocks` | mobile, desktop | `{series_id}` → next block |
| `POST /v1/uploads`, `PUT /v1/files/:id`, `POST /v1/uploads/:id/confirm`, `GET /v1/attachments/:id` | all / by role | signed token; short-lived signed link served by API |
| `GET /v1/trips?plant&from&to&party&status` | by role | online list/search beyond local window |
| `POST /v1/trips` | web users | online entry, `WEB` series |
| `GET /v1/trips/lookup?challan_no=` | trip creators | single unsigned trip of any age, minimal fields (history-window exception) |
| `POST /v1/trips/:id/sign` | trip creators | optional `photo_attachment_id` |
| `POST /v1/trips/:id/cancel`, `/reject` | owner, partner, creator before close | reason required; asks keep gate payment as advance or refund |

Session length: 30 days sliding on mobile/desktop, 12 h on web. Every sync call must present a session whose device is not revoked.

## QA scenarios (Tech Doc §21 numbers)
18 whole day offline, 40 trips: all saved + printed, outbox drains on reconnect · 19 app killed during sync: re-sent ops return `duplicate` · 20 two phones edit same trip: later received wins, audit keeps both · 21 owner deletes trip online, operator pushes edit: rejected `deleted` · 22 same new customer created offline on two devices: second `duplicate_key`, alias rewrite · 23 device clock off 2 h: stored with device time, drift flag (>10 min) · 24 device storage nearly full: warn 85%, photos stop 95% · 25 device lost with unsynced ops: owner revokes, unsynced trips lost, last-sync shown first · 26 block exhausted offline: `challan_no` null + "number pending", `SRV` number on push · 27 two devices same series: disjoint blocks · 28 reinstall: new device row/code/block · 61 pull while server mid-write: trigger lock gives commit-order `server_seq` · 62 operator window moves past a record: device prunes locally from `history_days` · 66 accountant enters trip on web: online only, numbered from `WEB` series.
(Exact wording of 18–28, 61–62, 66 in Tech Doc §21; implement tests by these numbers.)
