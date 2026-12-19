# Testing and QA traceability (Tech Doc §21, §23, §26.9)

Source of truth for what is tested and what is not. **Every slice updates this file** (tick its scenarios `[x]` with the test file path) and passes `pnpm test:coverage` before the PR. Scenario numbers are Tech Doc §21; diagnostic tests are Tech Doc §26.9 (numbered D1…D22 here, in document order).

Rule for `[x]`: a test file asserts the scenario's expected behaviour as far as it is server-side. Anything the scenario also needs from a device, dashboard or unbuilt screen is noted in italics after the path. `[ ]` with a "partial:" note means some data or flag is tested but the behaviour as written is not yet.

**Status:** §21 **64 / 67** `[x]` · §26.9 **11 / 22** `[x]` (the Tech Doc lists 22 rows, not 12) · coverage gates in "Coverage gates" below.

## Mobile trip, diesel and expense entry

- [x] New vehicle ownership survives draft recovery and sync. Reusing a plate leaves its ownership unchanged. See `apps/mobile/test/units.test.ts` and `apps/api/test/lifecycle.test.ts`.
- [x] Picker placement at the screen edge, above the keyboard and without a measurement is covered in `apps/mobile/test/trip-flow.test.ts`. Daily expenses without an explicit method queue as cash in `apps/mobile/test/remaining.test.ts`.
- [ ] Android check in Marathi — open नवीन गाडी directly and from search, change a picked vehicle and tap a Trips filter. Check the full-width diesel action above dates, outlined मागे on each cash form, and expense category before amount with proof photos still available.

## Android More menu (manual regression)

On the Pixel 10 Pro emulator, open **अधिक** in Marathi. Check that each button has a left icon, a readable label and a right chevron on one horizontal row. Tap a different row and verify the selected background moves without shifting the layout. Verified with the isolated `MorePages` component in `apps/mobile/src/screens/settings.tsx` inside `CabinSheet`. For navigation to the signing screen, see `apps/mobile/maestro/mark-signed.yaml`.

## Mobile trip and customer summaries

`apps/mobile/test/remaining.test.ts` checks mixed brass, ton and cubic foot quantities with cancelled loads excluded. Pixel 10 Pro emulator with fixture data: verified the Trips header shows each unit, the Customers card displays its weekly count once, and the shared close button dismisses the More sheet.

## Mobile keypad, cash buttons and Trips search

- [x] Trips search ignores dashes and spaces on both sides, so `PUNN005004003` finds `PUNN--005-004003`; a filter with no choices (payment on a quantity-only plant) is not shown — `apps/mobile/test/remaining.test.ts`, `apps/mobile/test/activity.test.ts`
- [ ] Device check (Pixel 10 Pro): on a new trip, tap 1 then 5 in the quantity pad and read 15 (the pad no longer moves after the first digit); on Cash, the four buttons are full width and the last two read पैसे जमा and पैसे दिले.

## Mobile owner Home, Settings version and picked choices

- [x] The owner's Brass sold tile counts only units actually entered: brass trips never show the converted tons; a ton or cft line appears only for trips entered in those units — `apps/mobile/test/home-settings.test.ts`, `apps/api/test/reports.test.ts`
- [x] Settings ends with the app version and the APK build number written into app.json by the APK workflow — `apps/mobile/test/home-settings.test.ts`
- [x] Operator password reset lives in Settings (owners only): active operators on the owner's plants — `apps/mobile/test/remaining.test.ts`
- [ ] Device check (Pixel 10 Pro): owner Home shows the shortcuts as three-across icon tiles under today's figures, with no operator buttons at the bottom; on a new trip, a picked truck, customer and material each show as a green card with the label, the picked value and "बदला", not an empty box; on Diesel, a truck picked from a search stays visible and selected.

## Mobile sunlight UI (tokens and shared blocks)

Rules in `apps/mobile/CLAUDE.md`; blocks in `apps/mobile/src/components/blocks.tsx`; look checked in the web preview (`pnpm --filter @crusherdesk/mobile preview`, `?view=blocks` for the gallery).

- [x] Trip rows show the amount for a priced trip, a muted "दर नाही" pill for a trip with no rate (never ₹0 or a blank), no money under Hide Money and only the status on a cancelled trip — `apps/mobile/test/ui-blocks.test.ts`
- [x] Cash book rows tell money in (green ↙), money out (orange ↗) and expense / hand-over / diesel (grey) apart by their leading icon — `apps/mobile/test/ui-blocks.test.ts`
- [x] Dashboard quick actions fit up to 4 in a row, otherwise rows of 3 with the last row centred — `apps/mobile/test/ui-blocks.test.ts`
- [x] Date strips always carry the date ("आज • 17 डिसें", "काल • 16 डिसें", then "शुक्र, 11 डिसें") in mr/hi/en — `apps/mobile/test/cabin-ux.test.ts`
- [x] पाठवलेला माल counts each material's trips once, even when a trip has two lines of it — `apps/mobile/test/activity.test.ts`
- [x] Pixel 10 Pro emulator, Marathi: Phosphor icons in the regular weight, hairline borders, 30 px tab icons with an orange bar under the active tab; the customer card with its dark hairline, बाकी band and फोन करा / WhatsApp; the ← back arrow; आज / 7 दिवस / 30 दिवस / इतर tabs change the period; the ग्राहकाचा दर (and Settings मालाचे दर) button opens the full rate screen, बदल करा opens the rate sheet and Android back closes it; the sign-out sheet with the floating × _(look only; no rate saved, no sign-out)_
- [ ] Device check (Android): white cards with a hairline and light elevation on the #F4F5F7 canvas; filled buttons are #C2410C with white text, and disabled ones are grey with grey text (no faded orange); Trips filters are one scrolling pill row; Cash has no table header and groups rows by day in white cards; finished New trip steps fold to one line with a tick and "बदला"; chips and dropdowns are 56 px; the bottom bar's + New trip pill sits inside the bar without clipping — _typecheck and web preview only, needs a phone_

## §23 Testing strategy

The calculations and the sync protocol carry most of the risk, so they get the deepest tests; UI tests cover the PRD acceptance checklist end to end.

| Layer | What | Tool |
|---|---|---|
| Calculations | Every formula in §11 with table-driven cases, including rounding, IGST vs CGST, freight types, brass/ton round trips | Vitest |
| Postings | For random generated days of trips, payments, expenses and transfers: sum of postings equals the expected balances; re-deriving twice gives identical rows | Vitest property tests (`fast-check`, MIT) |
| Sync | Replay the same push batch N times, random kill points, two devices interleaved, plus REST and worker writes racing a pull: server state identical, no duplicates, `server_seq` strictly increasing in commit order per account, and every committed row pulled exactly once (gaps are expected with a global sequence) | Vitest against Docker Postgres |
| Permissions | Matrix test: every role × every endpoint × Hide Money on/off × window; responses contain no forbidden fields | Vitest + snapshot of response keys |
| Tenancy | Two accounts; Resource routes return 404 to an authenticated owner of the other account | Vitest |
| Printing | Golden bitmaps for each layout and language; byte-exact ESC/POS output | Vitest |
| OCR | Eval set of ≥ 20 slips and ≥ 20 passes with expected fields; pass threshold 90% field accuracy (proposed) | Langfuse datasets |
| Mobile flows | Trip entry, offline day, print, sign, sync | Maestro on a real low-end Android |
| Web flows | Bill, cancel, statement, day close, purge | Playwright |

### Where each layer stands

| Layer | Today |
|---|---|
| Calculations | `packages/shared/test/{calc,money,dates,numbering,edge,ageing}.test.ts` (table-driven) |
| Postings properties | `apps/api/test/postings.property.test.ts` generates 24 days of trips, payments, expenses and cash transfers with fast-check against Postgres. Expected ledger, drawer and stock totals match the live postings. Two re-derivations preserve the business rows while retiring older sync IDs. |
| Sync | `apps/api/test/sync.test.ts` and `packages/sync/test/{sync,background}.test.ts` cover server replay/interleave, SQLite outbox recovery, pull paging, retired postings, aliases, purge, storage and upload queues. Real device restart and network tests remain open. |
| Permissions matrix | `apps/api/test/permission-matrix.test.ts`: role (owner, partner, accountant, operator, Hide Money partner) × every Slice 4 endpoint, plus per-endpoint cases in `lifecycle`, `cashbook`, `sync-entities`; a generated matrix over the older routes is still to add |
| Tenancy | `apps/api/test/tenancy.test.ts` runs 28 authenticated resource checks in both account directions, including fresh TOTP where required. The RLS tests in `packages/db/test/db.test.ts` and route-specific suites cover additional policy boundaries. |
| OCR | server and worker side done: `apps/api/test/ocr.test.ts` (mock vision adapter: blurry, mismatched, typed-weight-kept, budget, retries), `packages/shared/test/ocr.test.ts` (validation rules), `packages/adapters/test/ai.test.ts`. The eval set of 20 slips + 20 passes and Langfuse tracing are not started |
| Files and attachments | `apps/api/test/files.test.ts` (token TTLs, 2 MB limit, magic bytes, role, plant and Hide Money checks, tenancy) |
| Worker jobs | real database: `worker-jobs.test.ts` (CA export, purge-files), `nightly.test.ts` (flags, prune, totals check, diag-retention); real headless Chromium: `pdf.test.ts` (invoice, challan, statement, reports; text read back with `pdftotext` when installed) |
| Members and import | `apps/api/test/members.test.ts` (settings, roles with fresh 2FA, operator password reset, mark-printed), `import.test.ts` and `import-parse.test.ts` (Excel dry run and atomic commit) |
| Web dispatch, billing and ledger | `apps/api/test/web-operations.test.ts` covers the signed-in profile and plant scope, royalty pass linking, preview rate selection, invoice listing and cancellation, and scoped, replay-safe payment postings. `apps/web/test/{web,trip-draft}.test.ts` covers navigation, locale keys, shared pricing inputs and Hide Money. |
| Printing and client packages | `packages/print/test/print.test.ts` checks shaped Noto bitmaps and exact ESC/POS bytes. `packages/{i18n,api-client,local-db}/test/*.test.ts` covers locale, wire and migration behavior. Maestro flows are in `apps/mobile/maestro/`. Device execution and physical print verification remain open. |

### PRD acceptance checklist mapping (4 / 6)

| PRD acceptance item | Test |
|---|---|
| Trip + print under 30 s in Marathi/Hindi | Maestro timed run with 3 trained operators, 90th percentile < 30 s |
| Offline trips and photos sync with zero loss or duplicate numbers | Sync suite + catalogue rows 18–28 |
| Rates, brass/ton and ton-km freight correct | Calculation suite |
| Cash Book closing matches the drawer; UPI separate | Postings suite + catalogue rows 31–35 |
| Operator window and Hide Money enforced; purge needs 2FA | Permission matrix + catalogue rows 16, 50–53, 55 |
| Boulder intake, royalty register and CA export reconcile | Report totals test: every report equals the dashboard for the same filter |

Checklist (tick when the named test exists and passes):

- [ ] Trip + print < 30 s (p90, 3 operators): Maestro
- [ ] Offline sync, zero loss/duplicates: sync suite ✓ for 18–23, 25–28 (see below); SQLite and queue logic covered; Android offline end-to-end pending
- [x] Rates, brass/ton, ton-km freight: `packages/shared/test/calc.test.ts`
- [x] Cash Book closing and UPI separate: rows 31–35 and `apps/api/test/postings.property.test.ts`
- [x] Operator window, Hide Money, purge 2FA: rows 16, 50–53, 55 ✓; `permission-matrix.test.ts` (Slice 4 endpoints) and `recycle.test.ts` (purge needs a fresh code)
- [x] Boulder, royalty, CA export reconcile: `apps/api/test/reports.test.ts` (dashboard tiles = Daily Sales, Material Sales, Expenses and Dues totals for the same date and plant), `apps/api/test/worker-jobs.test.ts` (workbook sheets carry the invoices, payments and balances)

## PRD / BRD core compliance

- `apps/api/test/core-compliance.test.ts` exercises browser TOTP confirmation and owner step-up, plant-scoped actions and operator day closing, GST supplier validation, billed and cancelled ageing, billed unsigned slips, cash recipient validation, audited trip edits, reprint replay and diversion.
- `apps/api/test/{import,worker-jobs,nightly,pdf}.test.ts` covers supplier import, separate purchases and payments in the CA workbook, customer vehicle expiry cleanup and the supplier fields in the rendered invoice. Install Poppler (`pdftotext`) to read back the invoice text locally. CI installs it alongside Chromium.
- `apps/web/test/web.test.ts` checks the day-close navigation for eligible operators, including Hide Money and explicit denial. `apps/mobile/test/remaining.test.ts` checks the recipient saved on a cabin handover.
- `apps/web/e2e/operations.spec.ts` opens owner Settings, confirms the authenticator and downloads the backup codes from the one-time screen.

## Cabin offline parity

- `apps/mobile/test/cabin.test.ts` checks ton-kilometre freight with a transporter and ensures unbilled freight stays out of the customer total.
- `apps/mobile/test/remaining.test.ts` checks offline challan lookup, trip edit and rejection staging, typed ZRTP and DigiTP OCR confirmation. The optional slip OCR test also confirms that compression can finish after the trip is saved.
- `apps/api/test/core-compliance.test.ts` checks server-side photo enforcement, stock warnings on REST and sync, and per-user language. `apps/api/test/pdf.test.ts` renders the scoped customer trip list using Chromium and checks Hide Money access.
- `apps/web/test/report-files.test.ts` checks spreadsheet rows, totals and CSV formula escaping. `apps/web/e2e/operations.spec.ts` checks that a draft survives reload and clears after saving. The day-reopen and purge browser tests use separate enrolled owners to isolate one-use authenticator codes and test data. Android camera capture, the native share sheet and device reconnect still need a physical-device pass.

## Android cabin UI fixes

Pure decisions behind the cabin screens are unit tested; the screens themselves are covered by typecheck and need a pass on a real Android phone (noted in italics).

- [x] Typed numbers open the numeric keyboard: digits only where the save takes whole numbers (bulk trips, gross/tare kg, odometer km), a decimal point for litres, hours, tons, brass and rupees; a decimal where a whole number is needed is refused — `apps/mobile/test/remaining.test.ts` _(keyboard look on a phone)_
- [ ] Bottom sheets and long forms stay above the keyboard on edge-to-edge Android (SDK 54) — _no automated test; `KeyboardAvoidingView` in `CabinSheet` and `ScreenShell`, needs a phone_
- [x] Diesel and Boulder photo buttons are off while storage pauses photos (as on Cash); an optional photo that can no longer be queued is dropped and the entry still saves with a "saved without the photo" note; a required photo still refuses, and other photo errors are never hidden — `apps/mobile/test/screens.test.ts`
- [x] A proof photo given up for good (file confirmed gone, or a 4xx refusal other than 401/403/408/410/429) rewrites every waiting entry (dispatch, gate payment, boulder, fuel, expense; queued or turned down, older builds' rows included) in the same transaction: the photo leaves `proof_ids` and `photo_skipped` is set, so a required photo is flagged instead of `photo_required`; transient read errors, 401/403/408/410/429 and 5xx keep the photo queued with backoff; an optional photo never holds its entry — `packages/sync/test/background.test.ts`
- [x] Android camera recovery: what the photo is for (trip or gate payment, draft, plant, user, device) is written before the camera opens; a recovered photo goes only to that field of the same draft, and stale, mismatched or cancelled results are deleted — `apps/mobile/test/photo-capture.test.ts` _(the native camera restart needs a phone)_
- [x] Save stays off while a required gate receipt photo is missing (waived while storage pauses photos, never for an optional photo), using the same rule as the save — `apps/mobile/test/photo-capture.test.ts`
- [x] 5 wrong passwords lock the number for 15 minutes; the count and its expiry are one atomic Valkey script (a counter without TTL is repaired), success clears it — `apps/api/test/password-lockout.test.ts`
- [x] The app signs in with a password even when Android replays a cookie from an earlier login (no Origin), and an owner's two-factor step works from the app (cookie replayed, no Origin); a cookie with a foreign Origin is still refused, and tests run Better Auth's Origin/CSRF check as production does — `apps/api/test/password-lockout.test.ts`, `apps/api/test/core-compliance.test.ts`
- [x] Camera permission denied for good: the sheet explains it and opens the app's Android settings instead of a dead Allow button, and re-reads the permission on return — `apps/mobile/test/screens.test.ts` _(settings round trip needs a phone)_
- [x] Owner dashboard reloads when another plant or "all plants" is chosen (no stale plant's figures shown meanwhile); locked PIN, Hide Money, operators and plants outside the login are refused, also when the PIN locks mid-request — `apps/mobile/test/remaining.test.ts`
- [x] Owner screen hides "Overdue" and "Needs attention" when nothing is listed under them, including alerts the phone does not list — `apps/mobile/test/screens.test.ts`
- [x] Customer statement: visible From/To labels with the YYYY-MM-DD format; a mistyped or impossible date (2026-02-30) and From after To show a message and keep the buttons off, and the server is never asked; "PDF shared." after the share sheet — `apps/mobile/test/screens.test.ts`, `apps/mobile/test/remaining.test.ts` _(share sheet needs a phone)_
- [x] Expense typed as "Diesel": the Diesel Log opens with the typed amount and cash/UPI method (cheque or bank keep only the amount); an empty amount still saves nothing — `apps/mobile/test/screens.test.ts`, `apps/mobile/test/remaining.test.ts`
- [x] Android back: every page but Home (Trip included) returns to Home instead of closing the app; Home keeps the default; sheets and the PIN screen handle back as Modals — `apps/mobile/test/screens.test.ts` _(hardware back needs a phone)_
- [x] Sync pill says "Uploading (N)" when online with pending work, "Waiting for internet (N)" only when offline, "All saved" when online and empty, in mr/hi/en — `apps/mobile/test/screens.test.ts`
- [x] Every role can sign out from Settings once everything is uploaded; sign-out clears the phone so another account can sign in, and while entries (pending, turned down or photos) are left it shows "Sync first" with no sign-out button — `apps/mobile/test/screens.test.ts`, `apps/mobile/test/cabin.test.ts`, `packages/sync/test/sync.test.ts`
- [x] Only the person who entered a payment, the owner or the accountant changes it; its direction never changes — `apps/api/test/cashbook.test.ts`
- [x] Operators trip at the per-material rates the owner or accountant set: a typed rate or a discount is refused, and the app hides both; the accountant reaches the sale rates list in Masters — `apps/api/test/trips.test.ts`, `apps/web/test/web.test.ts`
- [x] A phone with a wrong clock dates entries from the server time (monotonic timer while running, stored offset after a restart); a never-synced phone shows a note — `packages/sync/test/clock.test.ts`
- [x] Marathi gate amount reads "रक्कम जमा" (Cash and UPI are both offered) — `packages/i18n/test/i18n.test.ts`
- [x] PIN setup asks for the PIN twice: a match saves it, a mismatch saves nothing and starts over with a message; the PIN is exactly 4 digits (a 5- or 6-digit entry is refused with `cabin.pinLength`) and the 5-try lockout is unchanged — `apps/mobile/test/screens.test.ts`
- [x] PIN pad never freezes: new PINs hash with `PIN_ROUNDS` (1,000) instead of 120,000 JS rounds (~10 s without JIT, far longer on budget phones); old PINs still unlock and are re-saved fast; Confirm shows "working" while checking — `apps/mobile/test/cabin.test.ts`
- [x] A printer that is off or stops answering fails the print within 8 s per Bluetooth call (connect or write) instead of leaving the slip "printing" forever; the next print still goes out — `apps/mobile/test/printer.test.ts` _(real printer pull-the-plug check needs a phone)_
- [x] Login screen offers मराठी / हिंदी / English before sign-in; the choice switches the sign-in screens at once and is kept in secure storage across restarts and sign-outs; an unknown or unreadable saved value falls back to Marathi, a failed write still switches for this run, and a slow read never overrides a fresh choice — `apps/mobile/test/screens.test.ts`
- [x] PIN screen never traps the cabin: a PIN record that can't be read or a read that hangs shows Try again and Sign in again; a bad record is dropped at the next sign-in; a PIN check or save that hangs gives up with a message (20 s, or 120 s for a PIN saved by the old slow hash, which shows a "can take up to a minute" note) — `apps/mobile/test/mobile-fixes.test.ts` _(the buttons need a phone)_
- [x] Wrong PIN shows the tries left; Forgot PIN signs in again keeping saved entries and asks for a new PIN; owners and partners can change the PIN from Settings by entering the current one first, and a real lock ends a change in progress — `apps/mobile/test/mobile-fixes.test.ts` _(the screens need a phone)_
- [x] A half-filled trip is kept per plant for the business day through the 2-minute lock, the ×, Android back and a plant switch; it comes back with today's vehicle, customer and materials (removed ones left empty, never a royalty pass), offers Continue or Start over, and clears after Save — `apps/mobile/test/mobile-fixes.test.ts` _(photos are not kept)_
- [x] ~~Changing material re-converts the vehicle's pre-filled load~~ — superseded: nothing is pre-filled any more, see "Cabin trip flow and owner home" below
- [x] Trip save errors name the fix: missing km for per-ton-km freight, missing transporter, a discount bigger than the bill — `apps/mobile/test/mobile-fixes.test.ts`
- [x] Bulk boulder labels Tons, Rate and Transport as per trip and shows the batch total (trips × tons, trips × rate) before Save — `apps/mobile/test/mobile-fixes.test.ts`
- [x] Owner money card: its bottom line is Net today (cash + UPI + cheques − expenses), and Cash in hand from the cash book is shown on its own line; the card's labels are translated — `apps/mobile/test/mobile-fixes.test.ts`, `packages/i18n/test/i18n.test.ts`
- [x] Home's trip count and "not printed" count leave out cancelled trips and returned loads, the same as Today — `apps/mobile/test/mobile-fixes.test.ts`
- [x] Owner dashboard: only the dashboard call is required; cash in hand, Needs Attention and the operator list fill in when they load, with a note when some didn't; offline it shows today's last figures with the time they were read, never once the PIN locks; partners see it too (Hide Money and operators don't) — `apps/mobile/test/mobile-fixes-db.test.ts`, `apps/mobile/test/mobile-fixes.test.ts`, `apps/mobile/test/remaining.test.ts`
- [x] A trip with a quantity change waiting to upload says its slip prints again after the upload, instead of the Reprint button just disappearing — _typecheck only, needs a phone_
- [x] Boulder with "Weigh it" open and no gross is refused with a message instead of saving a hidden Ton value — `apps/mobile/test/mobile-fixes-db.test.ts`
- [x] Payments list customers first for money in and suppliers/transporters first for money out, show each party's type and how many more a search would find; the trip customer picker marks paused and warned customers before Save — `apps/mobile/test/mobile-fixes-db.test.ts` _(picker hint needs a phone)_
- [x] Expense category offers the plant's most used categories as one-tap choices, one spelling each, and still takes free text — `apps/mobile/test/mobile-fixes-db.test.ts`
- [x] Customer statement offers Last 30 days, This month and Last month in one tap, and still takes typed dates — `apps/mobile/test/mobile-fixes.test.ts`
- [x] Messages that tell staff to "contact the owner" tell the owner what to do instead; a save while locked or signed out says so rather than showing "Sign in" as an error — `apps/mobile/test/mobile-fixes.test.ts`
- [x] Trip catalog and Home's trip list are read again only when the engine reports a change or the plant or language changes, not on every render — _typecheck only_


## Mobile UI refresh (approved components, Dec 19)

Design reference: the approved round 2–4 mockups. Rules in `apps/mobile/CLAUDE.md`.

- [x] Customer monograms keep one tint per name (case and outer spaces ignored) and spread names over the tints — `apps/mobile/test/ui-blocks.test.ts`
- [x] Pixel 10 Pro emulator, Marathi, demo account _(look only; nothing saved)_:
  - Borders: hairlines one shade darker (#E2E5EA).
  - Trip feed: orange date strip with white day total; email-style rows (tinted monogram, time chip, material · qty, bold amount coloured by status, black plate, icon tags, orange dot for udhar / no rate).
  - Owner Home: one split card with trips and brass only; जमा / खर्च side by side and डिझेल full width, each with today's figure.
  - अधिक: page cards with one-line hints.
  - Customer page: card with last-trip and range facts, बाकी under a hairline with the overdue badge.
  - Lists: segmented tabs with counts; trip ⋯ menu with a header and icon rows (red Bin last).
  - Payment method: tiles, with a dashed photo tile.
  - Date sheet: preset chips, From / To boxes, calendar with round ends joined by a soft band, Cancel and "लागू करा · N दिवस".
  - Trip saved sheet: green tick, challan number, summary card, a print status line only when auto-print is on, बदल करा (opens the edit sheet) and नवीन ट्रिप.
- [x] Reason chips and other two-line buttons keep their second word on Android (the label fills the button row); calendar end circles stay round — checked on the emulator
- [ ] Device check: trip saved sheet with a paired printer goes "प्रिंट होत आहे…" → "प्रिंट झाली"; Maestro `trip-print.yaml` and `steps/save-offline-trip.yaml` updated for the sheet (`cabin-saved-new`, back closes it) — _needs a phone and a printer; not run against the live demo, which must not get test trips_
- [x] Sweep at Android font scale 1.15, Pixel 10 Pro emulator, Marathi, demo account _(look only; nothing saved)_:
  - No cut words after toggling tabs and filters: period tabs (`मागील 7 दिवस` wraps whole instead of losing `दिवस`), diesel गाडी / मशीन, filter chips, tags, MoneyActions, `+ दिलेली रक्कम` and `+ ड्रायव्हर आणि पावती` (now stacked full width).
  - Every input, select and outline button has a visible 1 dp #D0D5DD outline; focused fields turn orange with the halo (cancel-trip reason, customer sheet, diesel litres, cash amount, vehicle search).
  - Filter dropdowns open under their chip (status-bar offset on Android).
  - Home: one 3-column जमा / खर्च / डिझेल card; refresh is a 44 px icon button, as on Customers.
  - Customers: KPI split (to collect / overdue), edge-to-edge rows with balance and tag; customer page ledger rows with tinted icons.
  - Cash and diesel registers: white header with + नवी नोंद, tabs, range presets, totals card, day groups.
  - Settings: grouped rows (printer and operator reset as disclosures, the printer panel without a repeated title, operators as rows that open the reset sheet); materials and vehicles with outlined pencil buttons and a vehicle search field.
  - PIN: as approved mockup 05: 64 px white keys with a light outline, Inter digits, orange-soft press, on the grey canvas; spinner while checking.
  - All "जतन" labels read "सेव्ह".
- [x] Sync pill says "सर्व सेव्ह झाले" whenever nothing waits, offline too; "इंटरनेटची वाट पाहत आहे (N)" only with entries waiting offline (owner-approved Dec 19) — `apps/mobile/test/screens.test.ts`
- [x] Cash entry opened from its list: an owner or partner sends it to the Bin (not gate cash, which goes with its trip; inside the history window) and it leaves the list at once — `apps/mobile/test/remaining.test.ts`
- [x] Diesel entry opened from its list: its typist, an owner or a partner cancels it with a reason; the whole entry is resent so nothing is blanked; never under Hide Money (the phone has no amount) — `apps/mobile/test/remaining.test.ts`
- [x] Owner-approved flow changes (Dec 19), Pixel 10 Pro emulator, Marathi, demo account _(look only; nothing saved, no cancel or Bin pressed)_: cancel-trip reason chips fill the reason box; Home लक्ष द्या trip rows (this plant, last 7 days) open that trip in the trips list and overdue customers open their page; cash and diesel rows open a detail sheet; their add forms take the whole screen with × and no tab bar; Customers pulls down to refresh (button kept); cash and diesel day headers are the orange trip strip
## Cabin home redesign

The Android cabin now matches the web demo look: a home page, bottom tabs, a full-screen trip entry and a first-launch language chooser. The screens are covered by typecheck and need a pass on a real phone (noted in italics).

- [x] Home is the landing page (today's trip count, not-printed count, one New trip button, latest trips with reprint); Android back from any other page, Trip included, returns to Home — `apps/mobile/test/screens.test.ts` _(layout needs a phone)_
- [x] First launch shows a full मराठी / हिंदी / English chooser before sign-in; the choice is kept and the login screen can reopen it — `apps/mobile/test/screens.test.ts` (login language store) _(chooser screen needs a phone)_
- [x] PIN is exactly 4 digits and submits on the 4th tap; an older PBKDF2 record still unlocks with a 4-digit PIN and is re-saved fast — `apps/mobile/test/screens.test.ts`, `apps/mobile/test/cabin.test.ts`. A phone that kept a 5- or 6-digit PIN from before cannot enter it: after 5 tries it asks for a full sign-in, which drops the old PIN and asks for a new 4-digit one
- [ ] Trip entry: full-screen with close button and no tab bar, vehicle and customer pickers with recent plates, two-column material grid, numbered steps with Print pinned at the bottom — _no automated test; typecheck only, needs a phone_
- [ ] Work pages restyled to match: Trips, Sign slip, Cash, Diesel, Boulder & DigiTP, Owner dashboard and Customers use one page layout (title, summary line, white section cards, labelled fields, wrapping choice grids with "See all", coloured saved/failed notices) and keep the main Save pinned at the bottom; Trips folds Edit / Cancel / Load returned under one "More" button per trip — _no automated test; typecheck only, needs a phone. Save, sync and print logic is unchanged and still covered by `apps/mobile/test/cabin.test.ts`, `apps/mobile/test/screens.test.ts` and `apps/mobile/test/remaining.test.ts`_
- [ ] Settings, More, printer setup, Saved slips, "Not saved" and Report a problem restyled to match: Settings is one page with Plant, Language (segmented), Printer and "Help and account" cards; the printer card shows a Connected / Disconnected badge, the chosen printer, Scan, found printers as a grid, paper width as a segmented switch and Test print beside Bluetooth settings; More is a two-column tile grid with Settings on its own row; Saved slips is a list card with a Printed / Not printed badge per slip and the slip sheet shows the number large with a coloured print-state notice; "Not saved" is a red card with a count badge and Send again / Remove side by side per entry; Report a problem uses a category grid, a Now / This morning / Yesterday switch, a labelled note and Send report pinned at the bottom. Test IDs (`cabin-nav-*`, `cabin-retry-*`, `cabin-discard-*`, `cabin-receipt-*`, `cabin-not-saved`) are kept — _no automated test; typecheck only, needs a phone. Language, printer, sign-out, retry/remove and report logic is unchanged_
- [ ] Owner dashboard and Home follow the web demo (crusherdesk.pages.dev): Owner shows date · plant, low royalty/stock banners on top, four key figures (trips, brass with tonnes below, sales, udhari), a "Today's money" card (cash, UPI, cheques, expenses, cash in hand highlighted), "Needs attention" with a count badge and overdue customers with days in amber (red past 20); Home opens with "Your shift today", date · plant, then New trip, then the two counts. Plant picker uses the choice grid, the sign-out message is a notice, and change-password fields have labels above them — _no automated test; typecheck only, needs a phone. Data and actions unchanged_
- [x] Maestro `mark-signed.yaml` opens the More menu (`cabin-more`) before Sign, since navigation moved to bottom tabs — `apps/mobile/maestro/mark-signed.yaml` _(runs on a device)_

## Cabin trip flow and owner home

Fixes from the 16 Dec phone test. Pure decisions are unit tested; layout needs a pass on a real phone (noted in italics).

- [x] New trip is four picks in order (vehicle, customer, material, brass) with nothing filled in from earlier trips: picking a vehicle brings only its own tare (weighbridge plants), changing the vehicle keeps what was already chosen — `apps/mobile/test/trip-flow.test.ts`, `apps/mobile/test/cabin.test.ts`
- [ ] Brass plants show one quantity box (brass only, no ton), starting empty; the line above Save says the next step ("गाडी निवडा", "ग्राहक निवडा", "माल निवडा", "ब्रास टाका"); the × is a 56 px target with a large icon — _typecheck only, needs a phone_
- [ ] Save shows a spinner and, once saved, goes to the Trips tab with a "ट्रिप सेव्ह झाली" sheet: the challan number, vehicle · customer and one बंद करा button, no print status or Print again. The slip still prints by itself when the printer is on; an unprinted slip waits on the Trips tab. The saved trip's draft is cleared so it is not offered back — _typecheck only, needs a phone_
- [x] Rupee amounts are formatted without passing a BigInt to `Intl` (Android's Hermes throws on it, which closed the app on the owner dashboard) — `packages/i18n/test/i18n.test.ts`
- [ ] A page that fails to draw shows a message and a Home button instead of closing the app — _typecheck only, needs a phone_
- [x] A right PIN that leaves the record unchanged is not written back to secure storage (the slow write behind the unlock delay); misses, cleared misses, re-hashes and new PINs are still saved — `apps/mobile/test/trip-flow.test.ts`
- [ ] PIN entry keeps all four dots filled with a spinner while the PIN is checked; sign-in and change-password buttons, app start, PIN load and the dashboard show spinners while they work — _typecheck only, needs a phone_
- [ ] Bottom tabs are Home, Trips, + New trip, Customers, More with icons (Saved slips tab removed); Customers lists customers for every role, statement PDFs only for money viewers with export access — _typecheck only, needs a phone_
- [ ] Owners and partners who see money land on the dashboard (four figures with icon tiles, money card, attention, overdue); operators keep the cabin home with icon stat cards — _typecheck only, needs a phone_
- [x] Boulder & royalty is listed in More only where the plant uses royalty or boulder intake (both off by default for a new plant, as in `plant_settings` and admin onboarding) — `apps/mobile/test/trip-flow.test.ts`
- [ ] Status bar icons are dark on the white header so the clock and battery show; cabin text gets at least 1.35× (1.5× by default) line height so Marathi matras are not cut at the top — _typecheck only, needs a phone_

## Cabin pickers, boulder in brass, diesel log and customer dates

Fixes from the 17 Dec phone test. Pure logic is unit tested; layout needs a pass on a real phone (noted in italics).

- [x] Every fixed translation key the mobile app uses exists in Marathi, Hindi and English (the customer date button showed `mobile.customDates`); month and weekday lists have 12 and 7 names — `apps/mobile/test/i18n-keys.test.ts`
- [x] Boulder can be entered by tonne, by brass or by trip, one load or several: brass is stored as tons at the plant's `boulder_tons_per_brass_milli` (default 4.5 t, set on the web between 1 and 10 t and sent to phones), a typed brass rate keeps the exact amount (sent per trip), no rate or Hide Money is priced by the server per tonne, a per-trip load may leave tons to the truck's usual load — `apps/mobile/test/cabin-ux.test.ts`, `apps/api/test/boulder-intake.test.ts`
- [x] Boulder summary above Save adds up loads, brass, tons and amount; Save stays off until a vehicle and the needed quantity are in; weighed tons are gross − tare — `apps/mobile/test/cabin-ux.test.ts` _(screen order vehicle → supplier → how measured → quantity → rate needs a phone)_
- [x] Diesel log lists any date range newest first, all or only trucks or machines, amounts only for money viewers; today's total is the same query for one day — `apps/mobile/test/cabin-ux.test.ts` _(date bands and filters need a phone)_
- [x] Date lists and pickers say Today / Yesterday / "शुक्र, 11 डिसें", ranges read "11 डिसें – 17 डिसें", quick ranges are Today, 7 days, 30 days, this month, last month, and the calendar picks a range in two taps (Monday-first weeks, no future days) — `apps/mobile/test/cabin-ux.test.ts` _(calendar sheet needs a phone)_
- [ ] Dropdowns everywhere a list is picked (vehicle, customer, supplier, transporter, pump, machine, payment party, handover recipient, expense type, transaction type), each with an icon tile and a search; a search that finds nothing offers a large orange "Add" with the typed text; operators can add customers, suppliers and transporters (the server already allowed it), owners and allowed partners can add machines, others see "ask the office"; a customer added from New trip is picked at once — _typecheck only, needs a phone_
- [ ] Cash: the type list says what each choice means (पैसे मिळाले (ग्राहकाकडून), पैसे दिले (पुरवठादार / वाहतूकदाराला), खर्च, रोख सुपूर्द, डिझेल) with green / red / amber / blue / purple icons; expense type is a dropdown of recent and standard types plus a new one; Save needs the party, recipient or type — _typecheck only, needs a phone_
- [ ] Customers: Add customer is the orange button for every role; customer rows carry a green / amber / red icon by balance; a customer's trips are grouped under coloured date bands with the truck number as a yellow plate and the challan small; Call and WhatsApp are green — _typecheck only, needs a phone_
- [ ] No emoji or symbol glyphs on cabin screens: keypad delete, done steps and ticks are icons — _typecheck only, needs a phone_

## Customer's own vehicle, Bharat numbers and one pick list

- [x] A trip in the customer's own truck saves with no vehicle number from the web and from a synced cabin push, creates no vehicle, and shows "ग्राहकाची गाडी" on the slip; a trip with neither a vehicle nor the flag is refused — `apps/api/test/lifecycle.test.ts`, `apps/mobile/test/units.test.ts`
- [x] Bharat series numbers are accepted and shown as 22-BH-1234-AA; state numbers as MH-06-AT-8766 — `packages/shared/test/vehicle.test.ts`
- [x] A new vehicle can be added with just its last 4 digits (8766), shown as typed, and a trip saves with it — `packages/shared/test/vehicle.test.ts`, `apps/api/test/rate-backfill.test.ts`
- [ ] Cabin vehicle pick list: a "नवीन गाडी" button above the list focuses the number box; an incomplete number says what is accepted; matching trucks are listed above the add row — _typecheck only, needs a phone_
- [ ] Every dropdown (trip, money, diesel, boulder, trips filters) opens the same pick list; no blue, yellow, peach or red decoration is left; extra material shows its unit — _typecheck and bundle only, needs a phone_

## Coverage gates

`pnpm test:coverage` runs every package's tests (`vitest.config.mts`, one project per app/package, one merged v8 report in `coverage/`) and fails below:

| Scope | Lines | Branches |
|---|---|---|
| `packages/shared`, `packages/sync`, `packages/print` (each gated as soon as the package exists) | 90% | 85% |
| `apps/api/src/{billing,cash,devices,diag,files,import,masters,members,ocr,pdf,plants,recycle,reports,security,support,sync,trips}` (service/domain logic; routes, boot and admin scripts are not in this gate) | 90% | 85% |
| Whole repo (`apps/*/src`, `packages/*/src`; excludes `apps/demo`, schema files, `db/src/testing.ts`) | 80% | none |

CI (`.github/workflows/ci.yml`) runs `pnpm test:coverage` against Postgres 16 + Valkey service containers and uploads `coverage/` as an artifact.

## Deployment packaging

The `Deployment packaging` workflow builds the production Compose images. Its smoke test checks database migration and role bootstrap, WAL archiving and an isolated pgBackRest restore, HTTP health and SPA fallback through Caddy, Marathi PDFs with packaged Chromium and fonts, and shared file access by the non-root API and worker. The [deploy runbook](../DEPLOY.md) covers the live S3 and Android signing checks.

## Pre-launch audit regressions

| Area | Regression coverage |
|---|---|
| Member administration | `apps/api/test/members.test.ts` covers scoped delegation, permission ceilings, fresh owner 2FA for effective grants, and immediate invalidation of browser cookies and bearer sessions on operator reset. |
| Mobile scope and numbering | `apps/mobile/test/cabin.test.ts` covers preserving pending work through a scope change and failed push, retiring cached files, stripping pricing for Hide Money, and waiting for an in-flight PIN write before a revoked wipe. `packages/sync/test/sync.test.ts` covers the initial block for a new series. |
| Files and Hide Money | `apps/api/test/files.test.ts` covers export authorization at link creation and download, confirming during an overlapping upload, and aborted streams. `apps/api/test/sync.test.ts` covers the gate receipt's direction and trip owner on push and pull. |
| OCR and import | `apps/api/test/ocr.test.ts` submits actual OCR job IDs to Valkey through BullMQ and checks deduplication, retry, and live-trip and attachment scope. `apps/api/test/import-parse.test.ts` checks sheet dimensions and the aggregate decompression budget. |
| Worker and web | `apps/api/test/pdf.test.ts` checks the inclusive 366-day date limit and rejects exports over 2,000 source rows before rendering. `packages/db/test/db.test.ts` calls partition recovery concurrently. `apps/web/test/web.test.ts` checks localized operator refusal messages. |

## Codex audit regressions (c52ed3a)

- [x] **A1** Postings retired with `deleted_at`; incremental pulls converge with a fresh pull after edits, cancels, deletes and restores — `apps/api/test/audit-fixes.test.ts` (finding 1), `apps/api/test/sync.test.ts` (fresh pull holds no retired rows)
- [x] **A2** Duplicate trip item ids rejected before pricing/writing; trip total = items + billed charges = ledger debit = invoice total — `apps/api/test/audit-fixes.test.ts` (finding 2)
- [x] **A3** Routine edits keep each line's GST, tons/brass, rate, rate id and HSN snapshot; new or re-rated lines use today's master — `apps/api/test/audit-fixes.test.ts` (finding 3)
- [x] **A4** Purged ids rejected `deleted` inside the push tx (upsert, delete, restore); file/support clean-up via `purge_cleanup` outbox with an idempotent drain; posting rows tombstoned — `apps/api/test/recycle.test.ts` (purge clean-up outbox (finding 4))
- [x] **A5** Edit/delete/restore scoped by the stored row's plant; `payments.plant_id` immutable — `apps/api/test/audit-fixes.test.ts` (finding 5)
- [x] **A6** Non-GST prefix `{plant}-N/` never equals a GST prefix; legacy series keep numbers; collision → `duplicate_key invoice_number_taken`; ≤16 chars — `apps/api/test/audit-fixes.test.ts` (finding 6), `packages/shared/test/audit.test.ts`, `apps/api/test/billing.test.ts`
- [x] **A7** A stale offline status never un-signs a trip; offline `signed` stamps `signed_at/by` — `apps/api/test/audit-fixes.test.ts` (finding 7)
- [x] **A8** Material Sales ↔ Daily Sales freight/tax/royalty bridge; royalty passes filtered on IST days — `apps/api/test/audit-fixes.test.ts` (finding 8)
- [x] **A9** Authorized CA XLSX download (`GET /v1/exports/:id/download`); PDF exports were already implemented — `apps/api/test/audit-fixes.test.ts` (finding 9)
- [x] **A10** Case numbers padded to ≥4 digits, never truncated (CD-10000) — `apps/api/test/audit-fixes.test.ts` (finding 10)
- [x] **A11** Diag intake de-dupes a repeated seq within one batch and concurrent first uploads; 14-day detail / 90-day summary retention unchanged — `apps/api/test/audit-fixes.test.ts` (finding 11), `apps/api/test/nightly.test.ts`
- [x] **A12** Discount never makes a line's taxable negative; aggregates past 2^53 refused — `packages/shared/test/audit.test.ts` (finding 12)
- [x] **A13** `esbuild@0.18.20` (drizzle-kit → @esbuild-kit/core-utils) overridden to 0.25.12; `drizzle-kit check`/`generate` still pass

## Super-admin console Slice 1 (docs/spec/admin-panel.md)

- [x] **SA1** Tenant bearer tokens and Better Auth cookies get 403 on every `/v1/super-admin/*` route, even next to a valid console cookie; no session is 401 — `apps/api/test/super-admin.test.ts` (gate 1)
- [x] **SA2** Duplicate `company_code` rejected case-insensitively (409); bad and reserved codes 400; code editable before the first trip and `locked` (409) after — `apps/api/test/super-admin.test.ts` (gate 2–3)
- [x] **SA3** RBAC across owner, onboarding, support and billing; directory search by code, name, phone, status and dealer — `apps/api/test/super-admin.test.ts` (gate 5 (RBAC))
- [x] **SA4** Suspension needs a fresh TOTP code; five wrong codes lock the admin (Valkey); a used code is refused (90 s replay guard); suspended logins refused — `apps/api/test/super-admin.test.ts` (gate 4)
- [x] **SA5** `super_admin_audit_log` + tenant `audit_log` (Outgrid Admin) commit together and roll back together; console log append-only for the app role — `apps/api/test/super-admin.test.ts` (gate 6)
- [x] **SA6** Passwords hashed by Better Auth and returned once; Company Admin must change it, cabin operators not; change-password clears the flag; one phone in two companies picks one with `x-company-code` — `apps/api/test/super-admin.test.ts` (onboarding steps 2–3)
- [x] **SA7** `read_only` refuses online trips and invoices while offline `POST /v1/sync/push` trips apply — `apps/api/test/super-admin.test.ts` (gate 7)
- [x] **SA8** Step 2 validates GSTIN + address for GST plants, creates GST and non-GST invoice series, and keeps the plan's plant limit — `apps/api/test/super-admin.test.ts` (onboarding steps 2–3)
- [x] **SA9** Migration backfills existing accounts (`CD0001`…, stage `live`, plan code from plan, recorded dealer ids kept) — checked by hand against a database with rows from 0008
- [x] **SA11** Missing or mismatched `X-Target-Account-Id` is 400/403 on every `/accounts/:id/*` route before the session, Valkey or Postgres is touched — `apps/api/test/super-admin-workspace.test.ts` (gate 2)
- [x] **SA12** Customers, vehicles, materials, trips and opening dues created or edited in the workspace get `server_seq`, postings included, and converge in `GET /v1/sync/pull` — `apps/api/test/super-admin-workspace.test.ts` (gate 4)
- [x] **SA13** Workspace writes commit or roll back with `super_admin_audit_log`, the tenant `audit_log` rows and the shared `trace_id` — `apps/api/test/super-admin-workspace.test.ts`
- [x] **SA14** Step 4 Excel dry run writes nothing; commit is all-or-nothing and moves the stage to `masters_imported` — `apps/api/test/super-admin-workspace.test.ts` (steps 4 and 6)
- [x] **SA15** Step 6 mark-live checks company code, plant (GSTIN and address only for GST billing), Company Admin, material and customer; idempotent — `apps/api/test/super-admin-workspace.test.ts` (steps 4 and 6)
- [x] **SA16** Workspace RBAC: onboarding only before go-live, support money edits need a reason note or case id, billing 403, purge owner-only with a fresh code — `apps/api/test/super-admin-workspace.test.ts` (gate 5)
- [x] **SA17** Exports and downloads are named `{company_code}_…` (CA workbook `{company_code}_{plant}_{fy}_CA.xlsx`); the 7 live reports and device list run — `apps/api/test/super-admin-workspace.test.ts`
- [x] **SA18** Cabin web/mobile clients: `must_change_password` forces the change-password screen; `403 company_code_required` shows a company chooser and retries with `x-company-code` — `apps/web/test/web.test.ts`, `apps/mobile/test/cabin.test.ts`
- [x] **SA19** The `onboarding` role gets 403 `account_live` on `POST /accounts/:id/plants` and `/members` once the company is live; the owner role is unaffected — `apps/api/test/super-admin-support.test.ts`
- [x] **SA20** WhatsApp OTP: code kept only as an HMAC with a 5-minute TTL, burnt on first use, locked after 5 wrong tries, 60 s resend cooldown (atomic), Meta rejections recorded and the cooldown given back — `apps/api/test/otp-whatsapp.test.ts`
- [x] **SA21** Daily unique recipients: alert at 200/250, new recipients refused past 250, monthly sent/delivered/failed and ₹0.136 estimate, webhook challenge and error records without phone numbers — `apps/api/test/otp-whatsapp.test.ts`
- [x] **SA22** Scenario 64 owner 2FA reset: owner role only, fresh code, method + reason; TOTP secret, backup codes and sessions removed together, dual audit — `apps/api/test/super-admin-support.test.ts`
- [x] **SA23** Member password reset (RBAC, fresh code for the Company Admin, sessions killed, `must_change_password` defaults) and force device revoke (reason + fresh code, `device_revoked`, dual audit) — `apps/api/test/super-admin-support.test.ts`
- [x] **SA24** Support cases filter by status, company, priority and assignee; update status, assignee and notes; closing starts the 30-day hold — `apps/api/test/super-admin-support.test.ts`
- [x] **SA25** `diag_logs` explorer by received_at range (max 7 days), company, device, trace and event; one partition scanned for a one-day range — `apps/api/test/super-admin-support.test.ts`
- [x] **SA26** Support bundle under `/srv/support/{company_code}/{case_no}/` behind a fresh code, signed download, `support_access_log` rows, removed by diag-retention at 24 h or on close — `apps/api/test/super-admin-support.test.ts`
- [x] **SA10** Console Playwright E2E (below); console helpers unit-tested in `apps/admin/test/lib.test.ts`

## Super-admin console Slice 4 (ops)

- [x] **SA27** Executive overview (all four roles): active/trial companies, renewals due in 7 and 14 days and overdue (IST calendar), open cases by priority, cabin devices offline > 24 h, failed jobs (24 h), WhatsApp unique recipients vs 250, Postgres/Valkey ping, queue depths; quick-jump by company code, phone or case number — `apps/api/test/super-admin-ops.test.ts` (executive overview)
- [x] **SA28** DR drill recorder: owner only, validated, audited, shown on the overview, overdue after 35 days, append-only for the app role — `apps/api/test/super-admin-ops.test.ts` (backup DR drills)
- [x] **SA29** Fleet: APK version distribution, devices offline > 24 h, 80 mm printer telemetry from `print.result` in `diag_logs` (counts, timings and failure codes only); version policy needs owner/support and a fresh code, min ≤ recommended, and is returned by `GET /v1/me` as `appPolicy` — `apps/api/test/super-admin-ops.test.ts` (fleet, APK policy and printer telemetry)
- [x] **SA30** BullMQ monitor: counts per queue, failed jobs without payloads, single-job retry (owner/support, audited; unknown, healthy and foreign queues refused), OCR volume and failure rate — `apps/api/test/super-admin-ops.test.ts` (BullMQ jobs and OCR monitor)
- [x] **SA31** Team: active roster for owner/support; create and edit owner-only behind a fresh code, one-time password and authenticator link, no self-lockout and no removal of the last owner, deactivation ends the session — `apps/api/test/super-admin-ops.test.ts` (super-admin team)
- [x] **SA32** Dealers list referred companies by status (active / trial / suspended) with their company codes — `apps/api/test/super-admin-ops.test.ts` (dealers with referred companies)
- [x] **SA33** Audit explorer (owner only): filters by admin, action (exact or prefix), company, trace and date, pages, CSV export (formula-safe, export itself audited) — `apps/api/test/super-admin-ops.test.ts` (audit log explorer)
- [x] **SA34** `WHATSAPP_APP_SECRET`: with the secret set, `POST /v1/webhooks/whatsapp` needs a valid `X-Hub-Signature-256` over the raw body (401 otherwise, nothing counted); unset keeps the old behaviour — `apps/api/test/super-admin-ops.test.ts` (WHATSAPP_APP_SECRET)
- [x] **SA35** `OTP_PROVIDER=minimoth`: send posts `{phone}` to `/v1/otp/send` with `X-Api-Key`, never calls Meta; verify posts `{phone, code}` to `/v1/otp/verify` (200 = verified, 4xx = wrong or expired and counts a try); 5 wrong tries lock the number and the lock answers without calling MiniMoth; 5xx and network errors cost no try; 60 s atomic cooldown, 10/IP/hr cap, rejected send gives the cooldown back — `apps/api/test/otp-minimoth.test.ts`
- [x] **SA36** Provider switching and console: `OTP_PROVIDER` defaults to `whatsapp` (empty = unset, unknown value refused at boot), `MINIMOTH_BASE_URL` honoured, no key = `otp_not_configured`, default rail still posts to Meta; health and overview show the active provider, ₹0.35 per OTP for MiniMoth (₹0.136 for WhatsApp), daily 200/250 cap and test-send work on both — `apps/api/test/otp-minimoth.test.ts`

## Login with OTP and plant context

- [x] **OTP1** `POST /v1/auth/otp/send` refuses a number that is not an active member of a live company (unknown, removed, suspended company) with 404 `not_registered` before the OTP rail is called; the 10/IP/hr cap counts those refusals too; one send per number per 60 s — `apps/api/test/otp-login.test.ts`, `apps/api/test/otp-whatsapp.test.ts`, `apps/api/test/otp-minimoth.test.ts`
- [x] **OTP2** `POST /v1/auth/otp/verify` with the right code opens the same Better Auth session as password login (cookie and `set-auth-token`, `/v1/me`, device registration and `x-device-id`, `auth_session.login_method = otp`); a wrong code opens nothing and counts towards the 5-try lock; owners with an authenticator app get `twoFactorRedirect` and finish with verify-totp; a phone in two companies picks one after login with `x-company-code`; the server-only sign-in endpoint is not routable — `apps/api/test/otp-login.test.ts`
- [x] **OTP3** An OTP session is not held at `must_change_password` (the flag stays for the next password login); Mobile Number + password login keeps working — `apps/api/test/otp-login.test.ts`
- [x] **OTP4** Web and Android open on Login with OTP (Mobile Number → Send OTP → 6-digit code) with a "Login with password" toggle and no company-code field; refusals map to `login.*` messages in mr/hi/en — `apps/web/test/web.test.ts`, `apps/mobile/test/cabin.test.ts`, `packages/api-client/test/api-client.test.ts`, `apps/web/e2e/operations.spec.ts` (password fallback)
- [x] **OTP5** `GET /v1/me` returns the active company (`company.name`, `company.code`); web shows it with the plant in the top bar (plant switcher for 2+ plants), Android in the cabin header (plant picker sheet for 2+ plants) — `apps/api/test/plant-scope.test.ts`, `apps/web/test/web.test.ts`

## Console end-to-end tests

Run `pnpm --filter @crusherdesk/admin test:e2e` with `TEST_DATABASE_ADMIN_URL` and `TEST_WEB_VALKEY_URL` (or
`TEST_ADMIN_VALKEY_URL`); CI runs it after the web suite. It starts the real Vite console on :5182, the
Fastify API on :3102 and an isolated migrated database with a seeded owner and support admin, a live company
with an open blocking case. `apps/admin/e2e/console.spec.ts`, one shared signed-in session, serial:

- [x] **E1** Login: wrong password refused, password + TOTP lands on the Executive Overview with KPI cards, renewal alert, OTP quota and infrastructure; the owner logs a DR drill
- [x] **E2** Onboarding Steps 1–3 (company and `company_code`, plant with GSTIN, Company Admin and operator with the one-time credentials drawer), Step 4 master add, Step 6 Mark Live
- [x] **E3** Full-access workspace: sticky amber `[COMPANY_CODE]` banner on every tab, Subscription editor saved and reloaded, Masters and Trips tabs, Exit Workspace
- [x] **E4** Support case triage with the assignee picked from `GET /team`; Fleet version policy behind a wrong and then a fresh authenticator code; Jobs and Team pages load
- [x] **E5** Audit log viewer filtered by company and action, CSV export download

## Web end-to-end tests

Run `pnpm --filter @crusherdesk/web test:e2e` with `TEST_DATABASE_ADMIN_URL` and a dedicated local
`TEST_WEB_VALKEY_URL` (CI uses database 14). Playwright uses a compatible installed Chromium
(`CHROMIUM_PATH` may select a system browser) and starts the real Vite frontend, Fastify API, PDF/CA worker
and an isolated migrated PostgreSQL database. The stack removes its database and file directory at exit.

`apps/web/e2e/operations.spec.ts` covers sign-in and membership, dispatch and Mark Printed, invoice issue
and same-day cancel, customer statement PDF, day close with a difference reason and authenticator reopen,
Recycle Bin and owner purge notice plus authenticator verification, Hide Money on HTTP and in the UI,
one-click CA XLSX download, vehicle expiry display, and creating a support case.
`apps/api/test/cashbook.test.ts` checks that non-cash payments and expenses stay outside the drawer and
that close previews honor plant/role rights. `apps/api/test/recycle.test.ts` checks the billed lock in the
bin as well as the transaction's refusal to purge a billed selection.

## Android cabin Slice 8A

Run `pnpm --filter @crusherdesk/mobile test` for the Node tests and
`pnpm --filter @crusherdesk/mobile build` to export the Android Metro bundle.
`apps/mobile/test/cabin.test.ts` uses in-memory SQLite to check vehicle and customer
prefill, shared weight and brass calculations, atomic trip and gate payment writes,
Hide Money, offline credit checks, number exhaustion (QA 26), printer failure and
retry (QA 57), sign-in and TOTP, PIN expiry and lockout, and an interrupted revocation wipe.

For a development build, point `EXPO_PUBLIC_API_URL` at the API and run
`pnpm --filter @crusherdesk/mobile android` with the Android SDK and an emulator or
device. The standard Android emulator can reach a local API at `http://10.0.2.2:3000`
if the API listens on that port. The EAS `staging` and `production` profiles produce
APKs and use a configured HTTPS API origin from the Preview and Production environments.

## Android cabin Slice 8B

`apps/mobile/test/remaining.test.ts` covers an unsigned challan outside the operator's
SQLite history window (QA 16), waiting for an optional signed-slip photo to upload,
printing from server-synced trip rows, a counted day that still allows cancellation, offline
DigiTP data, OCR differences without changing typed weights (QA 60), and replay of
an offline support case with sanitized diagnostics. It also checks integer cash
amounts, a shared bulk boulder batch ID, and the PIN guard for password reset.
The print-only replay test in `apps/api/test/lifecycle.test.ts` checks the counter,
audit, signature and saved pricing in Postgres (QA 13).

Run `pnpm --filter @crusherdesk/mobile test` and
`pnpm --filter @crusherdesk/mobile exec expo export --platform android`.
The mobile app checks OCR status alongside sync and uses the server's difference
flags, leaving the submitted trip weights intact.

## Maestro and physical sign-off

The fixtures and run commands are in [Android Maestro tests](../../apps/mobile/maestro/README.md).
The five flows cover operator login, the Marathi trip-to-print path with a
30-second limit, two offline trips and reconnect, signing an older challan,
and समस्या कळवा with offline delivery. Use the QA account because the flows
write records. The release timing target is p90 under 30 seconds across
three trained operators.

- Install the signed Android APK on the target cabin phone. Run the five
  Maestro flows and verify readability and touch targets in sunlight.
- Pair a physical 80 mm Bluetooth Classic printer. Check the Marathi slip,
  offline save with the printer off, first print after reconnect, and the
  DUPLICATE mark on reprint.
- Verify camera permissions, signed-slip capture and DigiTP QR on device.
  Run the OCR eval set of at least 20 weigh slips and 20 passes with
  expected fields.

## §21 Scenario catalogue (64 / 67)

- [x] **1** Trip · New vehicle typed at entry → Vehicle created inline (reg normalized), becomes a recent chip — `apps/api/test/lifecycle.test.ts`
- [x] **2** Trip · Customer has no rate for the material → Material default used; none → save at zero; typed rate audited `rate_override` — `apps/api/test/trips.test.ts`
- [x] **3** Trip · Rate typed differs from looked-up rate → Saved, audit `rate_override`, shown in Needs Attention — `apps/api/test/trips.test.ts`, `apps/api/test/reports.test.ts` (`GET /v1/attention` lists it under `override`)
- [x] **4** Trip · Two materials on one truck → Two trip items, one challan, one total, and separate stock deductions — `apps/api/test/final-qa.test.ts`
- [x] **5** Trip · Tare greater than gross → Validation error, cannot save — `apps/api/test/trips.test.ts`, `packages/shared/test/calc.test.ts`
- [x] **6** Trip · Brass-only plant, truck partly loaded → Operator edits quantity; audit flag `capacity_edited` — `apps/api/test/trips.test.ts`
- [x] **7** Trip · Material + freight rate and freight also entered → Freight not added to customer amount; freight to transporter still posts to payables — `packages/shared/test/calc.test.ts`, `apps/api/test/trips.test.ts`
- [x] **8** Trip · Over the credit limit under Warn → Trip saved, warning returned, and `credit_override` audited and listed in Needs Attention — `apps/api/test/final-qa.test.ts`
- [x] **9** Trip · Over limit, policy Block, online → Save refused `credit_limit_block` unless owner/partner overrides — `apps/api/test/trips.test.ts`
- [x] **10** Trip · Credit goes over the limit while the phone is offline → Printed trip and its number are retained, with `credit_breach_offline` in Needs Attention — `apps/api/test/final-qa.test.ts`
- [x] **11** Trip · Oversell under Block → Refused online. A printed offline trip keeps its number and shows `oversell_offline` in Needs Attention. A material with no opening, production or adjustment entered is never checked (no warning, no block) — `apps/api/test/final-qa.test.ts`
- [x] **12** Trip · Partial payment at the gate → `paid_now` recorded as a linked payment that posts the credit; remainder stays on ledger — `apps/api/test/trips.test.ts`
- [x] **13** Trip · Edit after printing → Allowed for the creator, also after the day is counted; `edited_after_print`; reprint stamps DUPLICATE — `apps/api/test/lifecycle.test.ts`
- [x] **14** Trip · Load rejected at site → Status rejected with reason; postings removed; optional diverted trip created and linked — `apps/api/test/lifecycle.test.ts`
- [x] **15** Trip · Cancel a trip → Reason required; number kept; postings removed; gate payment stays as advance unless refunded — `apps/api/test/lifecycle.test.ts`
- [x] **16** Trip · Unsigned slip returned 5 days later, window 2 days → Lookup by challan no., mark signed, attach photo; operator sees minimal fields — `apps/api/test/lifecycle.test.ts`
- [x] **17** Trip · Same trip entered twice by mistake → Possible-duplicate warning (same vehicle + customer + material within 20 min) — `apps/api/test/lifecycle.test.ts` _(server flag `duplicate_trip_warning`; the confirm/cancel dialog is device UI)_
- [x] **18** Offline · Whole day offline, 40 trips with photos → All saved and printed; sync completes later with no duplicates — `apps/api/test/sync.test.ts`, `packages/sync/test/sync.test.ts` _(Android photo capture and physical printing are open)_
- [x] **19** Offline · App killed during sync → Re-sent ops return `duplicate`; nothing doubles — `apps/api/test/sync.test.ts`, `packages/sync/test/sync.test.ts`
- [x] **20** Offline · Two phones offline edit the same trip → Later received wins; audit keeps both; `concurrent_edit` — `apps/api/test/sync.test.ts`, `packages/sync/test/sync.test.ts`
- [x] **21** Offline · Owner deletes a trip online while operator edits offline → Push rejected `deleted`; device restores server state — `apps/api/test/sync.test.ts`, `packages/sync/test/sync.test.ts`. Any other rejection keeps the entry on the phone under Not saved, to send again or remove — `packages/sync/test/sync.test.ts`, `packages/local-db/test/sqlite.test.ts`, `apps/mobile/test/screens.test.ts`
- [x] **22** Offline · Same new customer created on two offline devices → Second `duplicate_key` only if phone matches; otherwise both exist — `apps/api/test/sync.test.ts`, `packages/sync/test/sync.test.ts`
- [x] **23** Offline · Device clock 2 hours behind → Stored with device time; drift flag; business date from device; day closing uses server time — `apps/api/test/sync.test.ts`, `apps/api/test/cashbook.test.ts`
- [x] **24** Offline · Warn at 85%; at 95% stop photos while records still save — `packages/sync/test/background.test.ts` _(native storage measurement and warning presentation are app-side)_
- [x] **25** Offline · Device lost with unsynced trips → Owner revokes; revoke screen shows last sync time first — `apps/api/test/sync.test.ts`
- [x] **26** Numbering · Block exhausted while offline → `challan_no` null (number pending); on push the server assigns from the SRV series — `apps/api/test/sync.test.ts`, `packages/sync/test/sync.test.ts` ; the print builder refuses pending numbers in `packages/print/test/print.test.ts`
- [x] **27** Numbering · Two devices in the same series → Disjoint blocks; numbers never collide — `apps/api/test/sync.test.ts`
- [x] **28** Numbering · App reinstalled on the same phone → New device row, new code and block; old block closed — `apps/api/test/sync.test.ts`
- [x] **29** Payments · Customer pays more than due → Balance goes negative = advance; next trips consume it in the ledger — `apps/api/test/cashbook.test.ts`
- [x] **30** Payments · Payment recorded to the wrong customer → Delete (Recycle Bin) and re-enter; audit shows both — `apps/api/test/cashbook.test.ts`
- [x] **31** Payments · UPI payment with screenshot offline → Saved; screenshot uploads later; Cash in Hand unchanged — `apps/api/test/cashbook.test.ts` _(the upload endpoints are tested in `apps/api/test/files.test.ts`; the offline queue is device-side)_
- [x] **32** Cash · Owner takes ₹50,000 from the drawer → Cash handover entry; Cash in Hand drops; closing still matches — `apps/api/test/cashbook.test.ts`
- [x] **33** Cash · Counted cash differs from expected → Difference and reason saved; shown on dashboard — `apps/api/test/cashbook.test.ts`, `apps/api/test/reports.test.ts` (dashboard `days[].difference_paise`, Needs Attention `drawer_difference`)
- [x] **34** Cash · Entry backdated into a counted day → Lands for every writer (count only, no lock); Needs Attention marks the count `count_changed` with how far Cash in Hand moved, only on the count whose days changed; owner reopens with 2FA and counts again to clear it — `apps/api/test/cashbook.test.ts`, `apps/api/test/lifecycle.test.ts`, `apps/api/test/trips.test.ts`, `apps/api/test/fuel-log.test.ts`, `apps/api/test/boulder-intake.test.ts`, `apps/mobile/test/remaining.test.ts`
- [x] **35** Cash · Day not closed by midnight → Stays open; next day opens with computed balance; dashboard shows "day not closed" — `apps/api/test/cashbook.test.ts`, `apps/api/test/reports.test.ts` (`day_not_closed` + `unclosed_days`, cleared by closing the past day; the banner itself is UI)
- [x] **36** Billing · Same trip in two bills at the same moment → DB unique index rejects the second; UI shows locked — `apps/api/test/billing.test.ts` (two racing issues: one wins, one `locked`; the index refuses a second live line directly), `packages/db/test/db.test.ts`
- [x] **37** Billing · Cancel a bill the next day → Refused; message says a credit note is needed — `apps/api/test/billing.test.ts` (`locked`, `credit_note_needed`; same-day cancel releases the trips)
- [x] **38** Billing · Customer GST toggle changed after trips saved → Old trips keep their snapshot GST mode — `apps/api/test/billing.test.ts`
- [x] **39** Billing · GST rate of a material changed mid-month → Trips keep snapshot rate; a bill can mix rates line by line — `apps/api/test/billing.test.ts`
- [x] **40** Royalty · Plant in Bulk mode → No pass field on trips; purchases and passes on the royalty screen; no Trips Without Pass count — `apps/api/test/reports.test.ts` (`trips_without_pass` is null on a bulk plant, counted on a per-trip one), `apps/api/test/sync-entities.test.ts` _(the hidden pass field is device UI)_
- [x] **41** Royalty · Same pass number scanned twice → Second rejected `duplicate_key`; shows which trip uses it — `apps/api/test/sync-entities.test.ts`
- [x] **42** Royalty · Pass brass less than trip brass → Saved; flagged in Needs Attention — `apps/api/test/sync-entities.test.ts`, `apps/api/test/reports.test.ts` (`pass_short` listed)
- [x] **43** Royalty · Balance below threshold → Dashboard alert — `apps/api/test/reports.test.ts` (`low_royalty` appears when purchases − passes drops under the threshold and clears after a purchase)
- [x] **44** Boulder · 15 identical contractor trips → Bulk entry creates 15 rows with one batch ID — `apps/api/test/sync-entities.test.ts`
- [x] **45** Boulder · Per Trip billing, vehicle has no tons-per-trip → Save allowed; stock estimate skipped; warning to set the vehicle value — `apps/api/test/sync-entities.test.ts` _(flag `tons_unknown`; `apps/api/test/reports.test.ts` checks it is listed in Needs Attention, with the audit row written directly)_
- [x] **46** Stock · Material has no yield factor → Stock moves only on opening, sales and adjustments; low-stock alert hidden — `apps/api/test/reports.test.ts` (alert only with a yield; opening posting re-derived on edit), `apps/api/test/slice4-gaps.test.ts` (create, edit, zero, delete, restore), `apps/api/test/sync-entities.test.ts`
- [x] **47** Masters · Material tons-per-brass changed → Past trips keep their snapshot factor; reports use each trip's own factor — `apps/api/test/reports.test.ts` (ton report adds 2 brass × 4.5 t and 2 brass × 4.0 t)
- [x] **48** Masters · Rate changed with a back date → Only trips saved after the change use it; existing trips never re-price — `apps/api/test/sync-entities.test.ts`, `packages/shared/test/calc.test.ts`
- [x] **48a** Masters · A customer's first rate for a material → their earlier open trips of it saved at ₹0 with no rate take it (totals, ledger, audit `rate_filled`; printed ones also `edited_after_print`); cancelled trips, other customers, loads already rated, and materials with a default rate are untouched — `apps/api/test/rate-backfill.test.ts`
- [x] **49** Masters · Excel import with bad rows → Dry run lists row errors; commit is all-or-nothing per file — `apps/api/test/import.test.ts` (the dry run lists every row error as row, column and code only, no cell values, and writes nothing; a clash that appears after the dry run rolls the whole file back at commit; two commits at once import the file once), `apps/api/test/import-parse.test.ts` (cell parsers, xlsx reader, zip-bomb guard)
- [x] **50** Roles · Operator tries a report URL on web → 403 forbidden — `apps/api/test/reports.test.ts` (all seven `/v1/reports/*`, dashboard, attention), `apps/api/test/permission-matrix.test.ts`, `apps/api/test/cashbook.test.ts`
- [x] **51** Roles · Hide Money user calls an API directly → Money fields absent from the response — `apps/api/test/lifecycle.test.ts`, `apps/api/test/trips.test.ts`, `apps/api/test/sync.test.ts`, `apps/api/test/cashbook.test.ts`, `apps/api/test/permission-matrix.test.ts` (role × Hide Money for every Slice 4 endpoint; the other slices' endpoints are covered case by case)
- [x] **52** Roles · Member removed while their device is offline → Next contact: `device_revoked`, local wipe — `apps/api/test/cashbook.test.ts` _(local wipe is device-side)_
- [x] **53** Roles · Partner restricted to plant B opens all-plants dashboard → Only plant B data appears — `apps/api/test/reports.test.ts` (dashboard `all`, plant A is 403, reports and Needs Attention scoped), `apps/api/test/cashbook.test.ts`, `apps/api/test/plant-scope.test.ts` (an operator of Plant 1 can neither read, create, edit, cancel nor delete Plant 2's trips, boulder and diesel entries, expenses, payments and cash transfers over REST or sync push, and pulls none of them; a Plant 1 partner gets 403 for Plant 2 on every report, the dashboard, cash book, day closings, ledger, invoices, exports and boulder rates, and Plant 2's boulder rate card never appears in "all plants")
- [x] **54** Plans · Single-plant account adds a second plant → Refused `plan_limit` with upgrade message — `apps/api/test/slice4-gaps.test.ts`
- [x] **55** Delete · Purge with one billed trip in the selection → Whole request refused; nothing purged — `apps/api/test/recycle.test.ts` (`locked` with the billed ids; no file job)
- [x] **56** Delete · Restore into a counted day → Goes through; the count is marked if its cash moved — `apps/api/test/recycle.test.ts`, `apps/api/test/cashbook.test.ts`
- [x] **57** Print · Printer off → Trip saved, "not printed" chip, retry later — `apps/mobile/test/cabin.test.ts` _(physical SPP printer pending)_
- [x] **58** Print · Render Marathi customer name and script with Noto Devanagari → Match 58/80 mm bitmaps and byte-exact ESC/POS, plus Hindi and English fixtures — `packages/print/test/print.test.ts` _(physical printer certification remains open)_
- [x] **59** OCR · Slip photo blurry → `low_confidence`; user types the weights — `apps/api/test/ocr.test.ts` (blurry read is `low_confidence` with reasons; net mismatch, impossible net and another vehicle's slip likewise; typed weights untouched), `packages/shared/test/ocr.test.ts` _(the typing screen is device-side)_
- [x] **60** OCR · OCR result arrives after the user typed different weights → Typed values kept; difference flagged — `apps/api/test/ocr.test.ts` (trip weights and `weight_source` unchanged; differences stored on the result; one audit row flagged `ocr_weight_difference` with field names only; one Needs Attention item under `ocr_difference`)
- [x] **61** Sync · Pull while the server is mid-write → `server_seq` trigger takes the account lock; no row skipped — `apps/api/test/sync.test.ts`, `packages/db/test/db.test.ts`
- [x] **62** Sync · Operator's window moves past a record → Device prunes locally; no tombstone sent — `apps/api/test/sync.test.ts`, `packages/sync/test/sync.test.ts`
- [ ] **63** Account · Subscription expired (Phase 1 manual) → Owner contacted from the renewal sheet _(manual process; no automated test (record sign-off here))_
- [x] **64** Account · Owner forgets password and loses authenticator → Recovery by backup code; else verified reset of 2FA, logged — `apps/api/test/super-admin-support.test.ts` (SA22)
- [x] **65** Trip · Hide Money operator enters a trip offline → Pushed with quantities only; server prices on receipt; slip prints without amounts — `apps/api/test/sync.test.ts` , `packages/print/test/print.test.ts` (money excluded from slip JSON even when print amounts are enabled)
- [ ] **66** Numbering · Accountant enters a trip on the web → Online only; numbered from the plant's WEB series _(partial: WEB numbering in `apps/api/test/trips.test.ts`; accountant role path not exercised)_
- [x] **67** Billing · Two-material trip with billed freight and a royalty line → Invoice has 2 material lines, 1 freight, 1 royalty; total = trip total = ledger debit — `apps/api/test/billing.test.ts`

## Boulder intake, Slice 1 (Fuel & Boulder spec v1.5 §8)

- [x] `pnpm lint && pnpm typecheck && pnpm db:check && pnpm test:coverage` and the web and admin builds pass (59 files, 741 tests) _(the Android build is not run in CI here)_
- [x] Previous APK keeps syncing after migration 0012; bulk entry, Per Trip estimate, `tons_unknown` and the photo rule are unchanged — `apps/api/test/boulder-intake.test.ts` (older APKs), `apps/api/test/sync-entities.test.ts`, `packages/local-db/test/sqlite.test.ts` (v1 install upgrades in place)
- [x] Hide Money operator's boulder entry is priced by the server from `boulder_rates` (plant rate beats all-plants rate; latest `effective_from` wins; no price or transport accepted from the device) — `apps/api/test/boulder-intake.test.ts`, `packages/shared/test/boulder.test.ts`
- [x] No matching rate: saved at ₹0 (`rate_missing`), no postings, in Needs Attention, re-priced when the rate is created or edited; cancelled and already-priced entries never re-priced — `apps/api/test/boulder-intake.test.ts`
- [x] Weighed entry: `tons_milli = net_kg`, tare pre-filled, never `tons_unknown`; weight, paid-now and amount CHECKs refuse bad rows — `apps/api/test/boulder-intake.test.ts`, `apps/mobile/test/remaining.test.ts`
- [x] Transport owed to the transporter or to the supplier, never both; typed → freight rates → `boulder_rates.transport_paise` — `apps/api/test/boulder-intake.test.ts`, `packages/shared/test/boulder.test.ts`
- [x] Supplier balance = boulder amounts − paid now; cash paid now lowers Cash in Hand, UPI does not; excess is an advance — `apps/api/test/boulder-intake.test.ts`
- [x] Bulk entry of 50 trips with ₹5,000 paid now creates one ₹5,000 payment, `paid_now_paise` on the first row only — `apps/api/test/boulder-intake.test.ts` _(web and API only: the phone no longer offers paid now)_
- [x] Paid now is not offered for own-quarry entries (entry, payment and REST all refuse it) — `apps/api/test/boulder-intake.test.ts`
- [x] The phone's boulder intake has no paid now: supplier boulder runs on credit, so an entry (single, bulk or own quarry, Hide Money or not) never creates a payment or `paid_now_paise` from the phone — `apps/mobile/test/remaining.test.ts`
- [x] Cancelling an entry with paid now leaves the payment as a supplier advance; Cash in Hand does not change — `apps/api/test/boulder-intake.test.ts`
- [x] `MH 12 AB 1234` and `MH12AB1234` land on the same server-created `hired` vehicle — `apps/api/test/boulder-intake.test.ts`
- [x] Two devices offline all day issue boulder slip numbers with no duplicates; a number outside the device's block is refused; SRV and WEB fallbacks — `apps/api/test/boulder-intake.test.ts`, `packages/sync/test/sync.test.ts`
- [x] Slip: DUPLICATE on reprints, amounts only with `print_amounts` and never from Hide Money — `packages/print/test/print.test.ts`
- [x] Intake vs Dispatch with the unknown-tons count; dashboard tons equal the report for the same plant and dates — `apps/api/test/boulder-intake.test.ts`
- [x] CA Purchases sheet: transporter on its own row; cancelled, deleted, `rate_missing` and ₹0 own-quarry entries left out — `apps/api/test/boulder-intake.test.ts`
- [x] Web: boulder entries list with edit and cancel (weights, transport, paid now), boulder rates in Masters, slip toggle in Plant Settings, `rate_missing` on the attention feed; console: boulder rates and entries under Operations — `apps/web/test/web.test.ts` (attention order and labels in all three languages), `apps/api/test/boulder-intake.test.ts` and `apps/api/test/super-admin-workspace.test.ts` (the routes behind them); screens are covered by typecheck and the web and admin builds, not rendered tests
- [x] Mobile pull of `boulder_rates`, extended entries, `boulder_in` series and `boulder_slip_print` into SQLite — `packages/sync/test/sync.test.ts`
- [x] Console workspace routes (`/workspace/boulder-*`, `boulder-yield`) with the `X-Target-Account-Id` lock; Excel import of boulder rates — `apps/api/test/super-admin-workspace.test.ts`, `apps/api/test/import.test.ts`
- [x] `boulder_rates` syncs to money roles only; `paid_now_paise` hidden from other Hide Money devices — `apps/api/test/boulder-intake.test.ts`

## Diesel log, Slice 2 (Fuel & Boulder spec v1.5 §8)

- [x] `pnpm lint && pnpm typecheck && pnpm db:check && pnpm test:coverage` and the web and admin builds pass (61 test files, 801 tests, all coverage gates met)
- [x] Postings: cash fill → −amount in Cash in Hand; UPI fill → nothing posted, listed under Bank/UPI; credit fill → credit on the pump's ledger; no amount (own diesel) → nothing; never through `payments` — `apps/api/test/fuel-log.test.ts`
- [x] Edit re-derives both postings from the new values (cash → credit → UPI → cash); cancel keeps the row with its reason and reverses the postings; delete and restore follow the recycle bin — `apps/api/test/fuel-log.test.ts`
- [x] Expense screen: choosing "Diesel" opens the Diesel Log on the phone and the web (new entries only, English/Marathi/Hindi spellings); old diesel `expenses` still sync and stay in Cash Book and the Expenses sheet, never in the Diesel sheet — `apps/mobile/test/remaining.test.ts`, `packages/shared/test/fuel.test.ts`, `apps/api/test/fuel-log.test.ts`
- [x] km/L: baseline reading shows "—"; a fill without a reading joins the next interval; hand-verified 690 km ÷ 250 L = 2.76 km/L over skipped readings; `meter_changed` starts a new segment; cancelled and deleted fills are left out — `packages/shared/test/fuel.test.ts`, `apps/api/test/fuel-log.test.ts`
- [x] L/hr for machines (200 L over 30.0 h = 6.667) and Σ-based totals; L/trip and Cost per trip count active dispatch and boulder trips, are "—" with 0 trips and always "—" for machines — `apps/api/test/fuel-log.test.ts`
- [x] Needs Attention: truck interval below 0.75× its 30-day km/L and machine interval above 1.25× its L/hr, only after 3 valid earlier intervals; rollback without `meter_changed`; an offline entry that syncs days late is ordered by `(business_date, device_at, id)` and causes no false alert — `packages/shared/test/fuel.test.ts`, `apps/api/test/fuel-log.test.ts`
- [x] Offline `fuel` photo: the phone holds the entry (and later edits of it) behind its photo via `proof_ids`; the server refuses an entry without it when `photo_required.fuel` is on — `packages/sync/test/sync.test.ts`, `apps/mobile/test/remaining.test.ts`, `apps/api/test/fuel-log.test.ts`
- [x] `MH 12 AB 1234` and `MH12AB1234` typed on the phone, over sync and on the web land on one server-created `hired` vehicle; an existing vehicle typed with other spacing resolves to it — `apps/api/test/fuel-log.test.ts`
- [x] Hide Money: the operator can type litres and an amount; every server read (list, sync pull) leaves the amount out, the device keeps none, dashboard and report are refused — `apps/api/test/fuel-log.test.ts`, `apps/mobile/test/remaining.test.ts`
- [x] Dashboard diesel litres equal the Diesel Report total for the same plant and date; cancelled and deleted entries leave both — `apps/api/test/fuel-log.test.ts`
- [x] CA export `Diesel` sheet (`Date, Plant, Truck or machine, Litres, Amount ₹, Paid how, Pump, Slip no.`): cancelled and deleted rows left out, `pay_method` null rows kept with blank Amount and Paid how — `apps/api/test/fuel-log.test.ts`, `apps/api/test/worker-jobs.test.ts` (nine sheets)
- [x] Diesel Report PDF in Marathi/Hindi/English from the same loader as the screen; Excel/CSV built from localized headers — `apps/api/test/pdf.test.ts`, `apps/web/test/web.test.ts`
- [x] The nine CHECK constraints refuse what the application would have caught; old APKs keep syncing — `apps/api/test/fuel-log.test.ts`
- [x] Machinery: owner and allowed partner manage it, operators and accountants cannot; plant-specific vs all-plants; archive hides it from new entries only; unique per plant; sync down to Hide Money devices; Excel import — `apps/api/test/fuel-log.test.ts`, `apps/api/test/import.test.ts`
- [x] Tenancy and RLS: another company sees nothing and cannot use our machines or plants — `apps/api/test/fuel-log.test.ts`
- [x] SQLite v3: a v2 (and v1) install upgrades in place with `machinery` and `fuel_entries`, `photo_required.fuel` needs no migration; pull of both entities — `packages/local-db/test/sqlite.test.ts`, `packages/sync/test/sync.test.ts`
- [x] Console: Machinery & Diesel under Operations, `machinery` Excel import; workspace routes with the `X-Target-Account-Id` lock — `apps/api/test/super-admin-workspace.test.ts`, `apps/api/test/import.test.ts`
- [x] Web: Diesel Log (list, add, edit, cancel with reason), Machinery in Masters, `photo_required.fuel` toggle, diesel alerts in all three languages, dashboard tile, Diesel Report — `apps/web/test/web.test.ts` (menu, labels, workbook); screens are covered by typecheck and the web and admin builds, not rendered tests

## §26.9 Diagnostic logging tests (11 / 22)

Each is a Vitest case. Phase 1 builds the logger, allow-list, trace ids, partitions, `/v1/diag/batch`, the retention job and the case upload (§26.10); consent, bundle and `support:bundle` rows belong to Phase 1.5.

- [x] **D1** Allow-list → A log call carrying a party name, vehicle number, amount, quantity, rate or phone writes none of them; an unknown data key is dropped and counted; a string over 64 characters is rejected; an unknown event name fails the build — `apps/api/test/diag.test.ts`, `packages/shared/test/diag.test.ts` _(names, amounts, phones and plates never stored; unknown keys dropped and counted in `dropped_keys`; an unknown event name is a type error at build time (typecheck), and dropped as `unknown_event` if a device sends it anyway)_
- [ ] **D2** Credentials → `password`, `otp`, `token`, `authorization` never appear in diag_logs, pino files or Sentry _(partial: pino only, `apps/api/test/app.test.ts`; diag_logs and Sentry not built)_
- [ ] **D3** Sentry scrub → An exception with a party name and amount reaches Sentry with error class, code and location only; no request body or input breadcrumb _(Sentry not wired)_
- [ ] **D4** Trace linking → One Save on a test device produces client, API, sync_ops, audit_log and worker rows with the same trace_id _(partial: push → `sync_ops` + `audit_log` in `apps/api/test/sync.test.ts`; client and worker rows missing)_
- [x] **D5** Partition routing → Lines with device_at 3 days ahead and 40 days back are stored in today's partition by received_at and never fail to insert — `apps/api/test/diag.test.ts`
- [ ] **D6** UNLOGGED → Every diag_logs partition is unlogged; a pgBackRest backup and WAL archive contain no diag_logs data; after a crash the retention job recreates today's and tomorrow's partitions _(partial: every partition is `relpersistence = 'u'` and today's exists in `apps/api/test/diag.test.ts`, `packages/db/test/db.test.ts`; the job recreating dropped partitions is in `apps/api/test/nightly.test.ts`; backup and a real crash are not tested)_
- [x] **D7** Idempotent upload → The same batch sent twice inserts each line once (last_seq); lines at or below last_seq insert nothing — `apps/api/test/diag.test.ts`, `packages/sync/test/background.test.ts` (ascending gzipped NDJSON, 14-day/20 MiB local buffer and 1 MiB daily upload budget)
- [x] **D8** Offline report → A report made with no network uploads on reconnect and creates one case — `apps/api/test/diag.test.ts`, `apps/mobile/test/remaining.test.ts` _(device queue and replay tested with the transport stubbed)_
- [x] **D9** Case upload after wipe → After diag_logs is emptied, a case upload still lands in support_case_logs in full — `apps/api/test/diag.test.ts`
- [x] **D10** Budget → A device over 1 MB a day uploads only warn and error; a case upload still arrives in full; the server returns 429 above 2 MB — `apps/api/test/diag.test.ts` _(budget is a Valkey counter per device and IST day)_
- [ ] **D11** Lead-up buffer → A forced error writes the 500 debug lines before it
- [x] **D12** Retention → The job drops exactly the partition older than 14 days, writes its summary rows, keeps summaries for 90 days; no per-account setting — `apps/api/test/nightly.test.ts` (the 20-day-old partition is summarized and dropped, the 14-day-old and newer ones stay; one summary row per device, event and reject code from warn and error lines only; summaries older than 90 days go; a second run changes nothing; the retention function takes no account argument)
- [x] **D13** Case hold → A case's copied lines survive the partition drop and are deleted 30 days after the case closes, with the bundle folder — `apps/api/test/nightly.test.ts` (frozen lines and the /srv/support folder of a case past `hold_until` are removed and `bundle_deleted_at` set; findings are kept; open cases and cases still on hold are untouched; the lines survive the drop of the partition they were copied from)
- [x] **D14** Purge: database → Purging a trip removes every diag_logs and support_case_logs line with that trip id; a billed trip is refused — `apps/api/test/recycle.test.ts` (diag_logs and support_case_logs lines with the trip id removed), `apps/api/test/recycle.test.ts` (billed trip refused, 55)
- [ ] **D15** Purge: devices → Applying a tombstone deletes local diag_events lines and diag_event_entities rows, in SQLite and IndexedDB _(SQLite, durable file cleanup and restart retry covered by `packages/sync/test/sync.test.ts`; IndexedDB is outside this SQLite slice)_
- [x] **D16** Purge: offline backlog → A batch from a phone that has not pulled the tombstone has its lines for the purged id dropped, and last_seq still advances — `apps/api/test/diag.test.ts`
- [x] **D17** Purge: bundle folders → After a purge, /srv/support/<case_no>/ is deleted for a case touching the purged id; the worker retries after a forced failure — `apps/api/test/recycle.test.ts` (`purge_cleanup` outbox rows written in the purge transaction, drain job enqueued after commit; drain removes files and the case folder with no queue job, a `../escape` row fails with attempts 1 and `storage_key_outside_root`, a second drain is a no-op), `apps/api/test/worker-jobs.test.ts` (legacy payload: folder and files deleted, case marked, a second run is harmless) _(BullMQ's own retry timer is not exercised)_
- [ ] **D18** Account closure → 30 days after closure, diag_logs, support_case_logs, support_cases rows and /srv/support/ folders for the account are gone _(not built: no closure date on `accounts` yet; retention step 5)_
- [ ] **D19** Owner consent → With data_consent none/declined the bundle has no entities/ folder and no amounts or names; after approval it does; phone approval writes owner_consent; consent ends when the case closes _(Phase 1.5 (bundle CLI))_
- [ ] **D20** Clock order → Devices at +4 and −2 minutes produce a correctly ordered timeline.ndjson _(Phase 1.5 (bundle CLI))_
- [ ] **D21** Bundle → For a seeded rejected trip the bundle has trace, reject code and error keys, audit_log metadata and a failing integrity check, with no values _(Phase 1.5 (bundle CLI))_
- [ ] **D22** Access → support_reader cannot update or delete; app_user cannot select from diag_logs; every bundle build writes support_access_log _(partial: all three role checks in `apps/api/test/diag.test.ts` and `packages/db/test/db.test.ts`; `support_access_log` belongs to the bundle CLI, Phase 1.5)_

## Mobile sync review fixes

- [x] **MS1** Ops held behind an unsent photo never hang sync: the push loop stops when nothing is pushable and still pulls and tops up; photos upload before the push loop and a finished upload starts another run; a failed upload (network or 5xx) backs off while sync stays online; a mix of held and free ops pushes the free ones first — `packages/sync/test/sync.test.ts`, `apps/mobile/test/engine-sync.test.ts`
- [x] **MS2** A boulder payment (`boulder_entry_id`) stays in the outbox behind its entry's unsent photo, like a gate payment behind its trip, so the server never answers `not_found` and drops it; unlinked or photo-free payments are not held — `packages/sync/test/sync.test.ts`
- [x] **MS3** A समस्या कळवा case that fails to send keeps its own backoff (`attempts`, `next_attempt`; 1 min doubling to 1 h, Retry-After honoured) without marking sync offline; `validation`, `forbidden` and `duplicate_key` drop the case; only an expired session or revoked device is rethrown; the periodic diagnostics upload runs even when a case fails; older `cabin_cases` tables gain the columns in place — `apps/mobile/test/support-cases.test.ts`, `apps/mobile/test/engine-sync.test.ts`, `apps/mobile/test/remaining.test.ts`
- [ ] **MS4** A scope change whose local reset fails and whose sign-out then also fails still shows the setup error instead of an unhandled rejection — `apps/mobile/src/App.tsx` _(no React Native renderer in the Node test setup; typecheck only, needs a device pass)_
- [x] **MS5** A Bluetooth print that fails after at least one chunk was accepted is recorded as printed (trip and boulder slip), so the next print is stamped DUPLICATE, and `partial` lets the screen ask the operator to check the paper (`cabin.printCheckPaper`); a failure before any chunk, or after sign-out, records nothing — `apps/mobile/test/printer.test.ts`
- [x] **MS6** A GST or royalty change hands every active trip-creating handset (not revoked, seen in 30 days, `trip.create` at the plant) a block in each series the plant now uses, in the same transaction; the phone adopts a block it never stored from the pull (never one it holds, an exhausted one or one whose series has not arrived), tops up every dispatch series rather than only the current combination, and so numbers a trip offline right after a toggle and after switching back; a series never received still saves as number pending — `apps/api/test/numbering-settings.test.ts`, `packages/sync/test/sync.test.ts`, `apps/mobile/test/numbering-toggle.test.ts`
- [x] **MS7** The weighbridge net readout shows the net in the plant's default unit (`convertQty` with the material's tons per brass), and extra material lines are typed, labelled and sent in that unit, billed in each material's own unit; brass, ton and cft plants keep correct line totals — `apps/mobile/test/units.test.ts`

### Quantity-only dispatch

- `apps/admin/e2e/console.spec.ts` creates a material by name and records a 2.5-brass trip with only customer, vehicle and material.
- `apps/api/test/{import,super-admin-workspace,trips}.test.ts` covers name-only imports, non-GST go-live, plant entry mode, and zero-rate dispatch without a price override.
- `apps/web/test/trip-draft.test.ts` and `apps/mobile/test/cabin.test.ts` verify unpriced web and offline brass trips without a manual rate.

### Android Hermes startup

`apps/mobile/test/startup.test.ts` checks entry registration with a UTF-8-only decoder, the real fast-png import, early crypto setup, Latin-1 aliases and byte offsets, UTF-8 and fatal errors, and preservation of a full native decoder.

### Admin editing and trip timestamps

- `apps/admin/e2e/console.spec.ts` edits a team member, customer, supplier, vehicle and material in the company workspace. It checks saved names, fractional brass capacity, the rate after reload, and spacing for the Customer select indicator.
- The same browser test checks the trip list against the recorded timestamp in Asia/Kolkata. `apps/mobile/test/cabin.test.ts` checks the original save time on the offline receipt and sync payload. `apps/api/test/sync.test.ts` verifies that delayed sync preserves device time.

## Second test pass fixes (13 Dec 2026)

- [x] **T4** Console Issue asks first: the confirm names the bill type and total, says the invoice number is used for good and that a cancel works only the same day — `apps/admin/test/access.test.ts` (issue invoice confirm)
- [x] **T32** Console confirms Read only and Grace (Suspend keeps its code step-up) and Mark live; the one-time credentials drawer warns before closing uncopied; each screen is role-checked like its API (no-access page), unknown paths show not-found; the header nav wraps below 1000px — `apps/admin/test/access.test.ts`, `apps/admin/test/routes.test.tsx`, `apps/admin/e2e/console.spec.ts` (E2)
- [x] **T40** Demo-only strings (demo controls, demo PIN hints, sample scan labels) are gone from the shared `packages/i18n` catalogs that ship in the web and Android bundles; `apps/demo/locales` keeps its own copy — `packages/i18n/test/i18n.test.ts` (no demo-only strings)
- [x] **T36–37** Demo sample data: phone numbers are `+91 00000 …` (no Indian number starts with 0, so none can ring) and the Call button never dials; the company and every GST customer get a 15-character GSTIN with a correct mod-36 check character — `apps/demo/test/fictional.test.ts`
- [x] **T38** Demo settings and the challan screen no longer show a paid WhatsApp add-on, auto-send, an 8 pm owner summary or Monday payment reminders, none of which the product has — checked by `tsc` on apps/demo (the fields are gone from `Settings`)
- [x] **T39** Demo Recycle bin opens a real screen (owner only): deleted trips of the plant shown, newest first, with when and why, and Restore; the dashboard's deleted-trip line opens it instead of a developer toast — `apps/demo/test/recycle-bin.test.ts`
- [x] **T33–35** Website: phone menu (nav, live demo, Log in, language) below 1080px, header fits 360px, meta descriptions ≤ 160 characters, the free GST bill format taxes billed freight (regenerated workbook recalculated in LibreOffice: goods 14,400 + freight 2,000 = taxable 16,400, 2.5% + 2.5% = 820, royalty 500, total 17,720), brass calculator 3 decimals throughout, one Marathi "Home", Marathi sample slip — checked by `pnpm --filter @crusherdesk/site build` (no site test runner)

### Mobile trip history and customer statements

`apps/mobile/test/remaining.test.ts` exercises inclusive date ranges and plant isolation in SQLite, combined search and filters, cancelled totals, printer-free status, money visibility and ledger tabs. For Android QA, open an unpaired phone, verify Save and a saved trip without printer warnings, then select a printer in Settings and verify optional printing. Check the customer contact and due amount, switch ranges and customers quickly, then check offline retry and PDF sharing.

### Android APK cache verification

Run `.github/workflows/android-apk.yml` twice at the same revision. Compare the release step and total duration, Gradle tasks restored from cache, and ccache hits in the job summary. Both attempts must run the mobile typecheck and tests, build the release bundle, verify the signature, package and API URL, check both ARM ABIs and upload the signed APK. A cache miss must still produce a complete APK.

### Mobile dispatch and pricing

`apps/mobile/test/activity.test.ts` covers quantity summaries, plant and customer scope, effective pricing, pending trips and the distinction between an absent rate and a priced zero total. On Android, check Home, Trips, Customers and New Trip in Marathi, Hindi and English. Verify that a plant without rates has no sales card, unpriced trips show a dash, and Hide Money still shows quantities without any amounts. Check that configuring a new rate leaves earlier slips unchanged. Use test data only.

## Mobile dispatch without rates

- `apps/mobile/test/activity.test.ts` checks one trip per dispatch, separate customer quantities per unit and absent prices. `packages/i18n/test/i18n.test.ts` checks singular and plural counts.
- Android checks: one shortcut strip, review reason and reference, no price placeholders for unpriced loads, retained advances, and the draft decision before Save. Check that expanding extras reveals the controls. Include mixed units and a plant with boulder intake enabled.

### Quantity-only trip follow-up

`apps/mobile/test/activity.test.ts` checks empty-date filters, vehicle registration on local dispatches, tab defaults with and without advances, and discounts on priced and unpriced trips. Android checks cover draft quantity, unit labels, optional charges, and the invalid-discount Save guard.

### Android cabin UI regression checks

- `apps/mobile/test/screens.test.ts` checks that a paired printer, including a legacy pairing, does not print on save without explicit opt-in. A connection and a numbered receipt are also required.
- `apps/mobile/test/trip-flow.test.ts` covers the More menu with absent, disabled and enabled intake settings. `apps/mobile/test/remaining.test.ts` covers the pending weighed load in the intake register, disabled intake visibility and diesel log money visibility.
- On an isolated emulator with Marathi sample data, select vehicle, customer, material and brass on a single form. Check Save enables without payment. Switch diesel between vehicle and machine, verify the selector and meter labels and check both cash directions. Check the intake and printing switches, app version and build in Settings.
- `apps/mobile/maestro/steps/save-offline-trip.yaml` and `apps/mobile/maestro/trip-print.yaml` check that a saved trip shows its number on Home and leaves New Trip accessible without dismissing a modal. With automatic printing enabled, open Trips to check print status. Also check cash, diesel, intake and royalty pass saves return to Home, while invalid input keeps the draft visible.

### Android cabin layout after the Uniwind migration

- `apps/mobile/maestro/cabin-layout.yaml` checks Customers, trip history, More → Diesel → logs, and New Trip from an unlocked Marathi workspace. Verify the bottom tabs stay above the gesture bar and the sheet clears the status bar.
- `apps/mobile/maestro/steps/save-offline-trip.yaml` and `apps/mobile/maestro/trip-print.yaml` scroll to the quantity input and use the system keyboard. Confirm the chosen vehicle, customer, material and quantity persist in trip history after saving.
- `apps/mobile/test/cabin-ux.test.ts` verifies offline diesel totals, plant and machine filtering, and deduplication when the saved entry syncs.

### Cabin registers and dropdowns
- `apps/mobile/test/remaining.test.ts` checks receipts, payments, expenses and handovers separately, including local saves before sync, an IST midnight boundary, deleted rows, cross-plant access, Hide Money and duplicate prevention after sync.
- `apps/mobile/maestro/cabin-layout.yaml` opens the diesel register from More, switches machine and truck filters, opens New entry, returns to the list and checks the New Trip vehicle dropdown.
- On Android, check the owner shortcuts, cash tabs, search and date range, the three trip filters and the vehicle and customer dropdowns. Verify that a new cash entry appears in its own tab and that closing a dropdown leaves the other fields intact.
- `apps/mobile/test/engine-sync.test.ts` checks immediate offline language switching, local persistence and retry after a failed preference update.

### Material tons per brass and HSN start blank

- [x] A material created without tons per brass or HSN keeps both blank, and clearing them on edit saves them as empty — `apps/api/test/sync-entities.test.ts`, `apps/api/test/import.test.ts`
- [x] A trip on a material with blank tons per brass converts at the standard 4.5 t and keeps HSN empty on the line — `apps/api/test/trips.test.ts`

## Pre-go-live review fixes (Android, sync, backend)

- [x] A required proof photo is waived while storage pauses photos: cash, boulder and diesel entries save with `photo_skipped` — `apps/mobile/test/screens.test.ts`, `apps/mobile/test/cabin-ux.test.ts`
- [x] A failed push still pulls, then reports the error — `packages/sync/test/sync.test.ts`
- [x] Number top-ups skip series the login may not number, and one refused series does not stop the rest — `packages/sync/test/sync.test.ts`
- [x] A photo that can never upload (file gone, server refusal) leaves the queue; one blocked by a server outage keeps retrying — `packages/sync/test/background.test.ts`
- [x] Trusted time counts across deep sleep and ignores a phone clock set back — `packages/sync/test/clock.test.ts`
- [ ] Server: `photo_skipped` accepted with the owner flag; unknown handler errors reject one op (`internal`); data errors (class 22/23) reject as `validation`; 5 wrong passwords lock that login for 15 min; closed accounts refused; browser sessions end after 12 h — API tests not yet written (need Postgres + Valkey)
- [ ] On a real Android phone: printer scan with screen off mid-scan, Bluetooth permission set to "don't ask again", Bluetooth off, camera kill-and-restore of the slip photo, print on the New Architecture build

### Operator customer pricing

`apps/api/test/sync-entities.test.ts` covers creating and revising today’s customer rate, rejecting duplicate and stale writes, and blocking Hide Money, default rates, plant changes, backdating and freight changes.

### Operator customers and materials

- [x] Operators correct any customer's name, phone and village; GSTIN, state, GST, credit terms, active and type are refused, another customer's number is a clean rejection, and the owner's fields stay as saved — `apps/api/test/sync-entities.test.ts`, `packages/shared/test/calc.test.ts`
- [x] Operators add a material to their plant and change the name, unit and price of it or of an all-plant material; adding an all-plant material, other plants, moving a material, owner fields (HSN, GST, royalty, yield, stock, active) and Hide Money are refused — `apps/api/test/sync-entities.test.ts`, `packages/shared/test/calc.test.ts`
- [x] Operators (Hide Money included) and settings holders edit any vehicle's number, ownership, capacity and tare, not only the ones they added — `apps/api/test/sync-entities.test.ts`, `packages/shared/test/calc.test.ts`
- [x] The phone's material form: price shown as rupees reads the same paise back (a comma counts as the point); a new material is sent with this plant, an edit sends the name and only what changed so an unsynced phone never rewinds the owner's unit or price; a name-only edit keeps the stored unit, price, phone and village on the server — `apps/mobile/test/units.test.ts`, `apps/api/test/sync-entities.test.ts`
- [x] A price or unit change (material, or a customer's price) waits while this phone has unsent entries, because the server prices a queued trip when it arrives; a rename or a new material does not wait; an edit with a blank price cannot be saved — `apps/mobile/src/screens/masters.tsx` (guard on `pendingCount`, tested in `packages/sync`), `apps/mobile/test/units.test.ts`
- [ ] On a phone (new APK): operator edits a customer from Customers → customer → Edit; operator and owner add and edit a material from More → Materials (each row has an Edit button); operator adds and edits a vehicle from More → Vehicles (search by number; a number already in the list is refused); the new material and vehicle appear on New trip after sync

## Trip edit and Bin with permanent audit

- [x] Operator and owner edit any uninvoiced trip of their plant (not only their own) inside the history window: vehicle, customer, material, quantity, weights and pay mode with a reason; ledger, stock, cash and gate payment move in one transaction and `trip.edited` keeps the field diff — `apps/api/test/trip-edit-bin.test.ts`, `apps/api/test/lifecycle.test.ts`
- [x] Refused: no reason, `other` without a note, accountant, stale version, another plant, outside the window, invoiced (edit and bin) — `apps/api/test/trip-edit-bin.test.ts`
- [x] Hide Money edits are re-priced by the server and may not send rates; the owner edits rate and discount — `apps/api/test/trip-edit-bin.test.ts`
- [x] Pay mode: credit → cash/UPI creates the gate payment, partial takes the typed amount (never above the total), cash/UPI → credit removes it — `apps/api/test/trip-edit-bin.test.ts`
- [x] Move to Bin (operator, owner, partner, Hide Money; not accountant) drops the trip from dashboard, cash book, daily sales, trip list, ledger, stock and payments and reverses the gate payment; the challan number is never reused — `apps/api/test/trip-edit-bin.test.ts`
- [x] Owner/partner restore with a reason re-applies postings and the same gate payment ids, audit `trip.restored`; operators and Hide Money cannot restore; nobody can purge a trip — `apps/api/test/trip-edit-bin.test.ts`, `apps/api/test/recycle.test.ts`
- [x] History endpoint lists create, edit (with diff), bin and restore with who, when and why — `apps/api/test/trip-edit-bin.test.ts`
- [x] Phone `cabin_edit` with a reason; an older app's edit without one applies as `not_given` and shows in Needs Attention; a sync delete with or without a reason bins; phone pull stays consistent through edit, bin and restore — `apps/api/test/trip-edit-bin.test.ts`
- [x] Partners hold `record.delete`/`record.restore` by default (owner can switch off); operators hold `trip.bin` but not `trip.edit.any` — `packages/shared/test/calc.test.ts`
- [x] Reason presets and the before/after diff — `packages/shared/test/trip-changes.test.ts`; every reason translated in mr/hi/en — `packages/i18n/test/i18n.test.ts`
- [x] Web edit body: integer paise and milli, only changed fields, mandatory reason, tare ≤ gross, partial needs an amount — `apps/web/test/trip-edit.test.ts`, `apps/web/test/field-errors.test.tsx`
- [x] Phone: operators edit any trip of their plant inside the window (not only their own) — vehicle, customer, materials (add/remove lines), quantities, pay mode and gate amount — with a mandatory reason, quantities only so Hide Money holds; one pending edit at a time; a customer's-own-truck trip edits without a plate and a saved plate is never blanked — `apps/mobile/test/remaining.test.ts`, `apps/mobile/test/i18n-keys.test.ts`
- [x] Phone: Move to Bin (red, last in the ⋯ menu) needs a reason, stages a `delete` with it, works for Hide Money and cancelled trips, and drops the trip from today's list at once; refused outside the window, invoiced, or for accountants — `apps/mobile/test/remaining.test.ts`
- [ ] On a phone (new APK): edit another operator's trip (customer, material, partial payment) and Move a trip to Bin offline, then sync; the owner sees both in the trip History and the Bin on the web
