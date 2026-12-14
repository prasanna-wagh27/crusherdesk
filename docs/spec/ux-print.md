# Cabin UX, printing, OCR spec (Tech Doc §16, §17, §25; scenarios 13, 57–60, 65; testing rows Printing/OCR/Mobile)

Scope per BRD v3.2: Android (cabin + owner) and web in Phase 1; **iOS and Windows desktop are Phase 2**. Desktop/iOS rows below are kept so the layout package stays platform-neutral; do not build them now.

## §25 Operator UX guardrails (override any conflicting screen design; each has a test)
| # | Rule | How built | Test |
|---|---|---|---|
| 1 | **Trip in 4 taps + Print**: Vehicle → Customer → Material → Weight or Brass → Print | vehicle chips (last 8 used); customer + site pre-filled from vehicle's last trip; material pre-filled from customer's last trip; pay mode defaults to customer's usual; tare pre-filled from `vehicles.tare_kg`. Everything else behind collapsed Marathi chips: `+ वाहन भाडे` (freight), `+ डिस्काउंट` (discount), `+ अजून माल` (another material), `+ पैसे मिळाले` (cash received), `+ पास` (royalty pass); a chip opens only when tapped or when a plant setting makes the field mandatory | 90% of trips < 30 s in timed test (3 trained operators); repeat trip for same vehicle needs no typing |
| 2 | **Printing just works** | device remembers printer (Bluetooth address in local settings); connects silently on app open and on Print, retries twice before showing anything; one pill on every screen: `प्रिंटर जोडला आहे` (green) / `प्रिंटर जोडलेला नाही` (red, tap reconnects); pairing is a one-time Settings screen, never Android's BT menu mid-queue; if print fails the trip is already saved and shows "not printed" | printer off/on between trips: next Print succeeds with no user action |
| 3 | **No sync jargon** | one pill: green `सर्व नोंदी पाठवल्या`, amber `५ नोंदी पाठवायच्या आहेत` with waiting count; never the words outbox, locked, rejected, conflict; rejected ops resolve automatically (server copy wins) and list on owner's Needs Attention with operator's name | force a `locked` rejection: operator sees nothing new; owner sees one attention item |
| 4 | **OCR never blocks the gate** | manual weight is instant: big numeric keypad, tare pre-filled, net computed live; Slip Scan optional, photo saved with trip and read in background; later result only flags differences | Print reachable with no network call |
| 5 | **Owner resets operator passwords** | Members → operator → Reset password: two taps on an unlocked owner device; server sets temporary 6-digit password, shows once, revokes operator's other sessions, audits. Operators may use 6-digit numeric password (logins rate-limited, device-bound); owners/accountants 8+ chars; no logout button on operator cabin phones | owner resets and operator signed in again within a minute |
Also: touch targets ≥ 56 px; high-contrast sunlight theme; Indian number format (`₹1,00,000`); Marathi default on operator devices. Hide Money devices: slips never show rates/amounts.

## §16 Printing pipeline (`packages/print`)
Every slip is an image sent as raster, so Marathi/Hindi print on any ESC/POS thermal printer.
1. **Layout**: JSON (rows, fonts, alignment, QR of challan id) from trip + plant settings (`print_amounts`, language, copies) + reprint state. Defined once in `packages/print`.
2. **Render**: mobile = hidden RN view captured with `react-native-view-shot`; web/desktop = same layout on HTML canvas. Width **576 px for 80 mm, 384 px for 58 mm** (203 dpi). Fonts Noto Sans Devanagari / Noto Sans, bundled.
3. **Rasterize**: 1-bit, threshold default 160, optional Floyd–Steinberg dithering for logos.
4. **Encode** ESC/POS: `ESC @` init, `GS v 0` raster in bands of 256 rows, feed 4 lines, `GS V 66` partial cut if profile supports.
5. **Send**: Android Bluetooth Classic SPP via `react-native-bluetooth-classic`, chunks of 512 bytes with 20 ms gaps. Web: A4 or 80 mm via print CSS (`@page { size: 80mm auto }`) + browser dialog. (Desktop: raw bytes via OS spooler or `webContents.print({silent:true, deviceName})` — Phase 2.)
Printer profiles (`print/profiles.ts`): width in dots, cutter yes/no, max chunk, band height, density command. Ship 2–3 tested models; unknown printers use safe default (384 px, no cut). Certify: buy 3 common 80 mm BT models and test.
| Case | Behaviour |
|---|---|
| Printer not paired/off (57) | trip saved (`entered`); Print retries; Today's list shows "not printed" chip |
| Print fails mid-job | retry sends whole job; not a reprint until it succeeds once |
| Second print | DUPLICATE stamp, `reprint_count+1`, audit `reprint` |
| Copies > 1 | copy 1 "ORIGINAL", later "CUSTOMER COPY" / "TRANSPORT COPY" |
| iOS (Phase 2) | no BT Classic; share PDF of the slip only |
| Number pending | print blocked until number assigned |
| A4 challan / invoice | PDF by client (challan) or worker (invoice) using same layout data |
| Marathi name on cheap printer (58) | prints correctly (bitmap) |
| Hide Money device (65) | no rates/amounts regardless of `print_amounts` |
Tests: golden bitmaps per layout + language; byte-exact ESC/POS output.

### Boulder inward slip
`buildBoulderSlipLayout` (80 mm or 58 mm): number, date and time, plant, vehicle, supplier or "own quarry", gross/tare/net or "per trip", supplier slip no., signature line, QR. Same bitmap pipeline as dispatch challans; reprints show DUPLICATE (device-local counter). Amounts only when `print_amounts` is on and never from a Hide Money device. Offered only when `boulder_slip_print` is on and the entry has its number.

## Diesel log (Slice 2)
Phone: a "Diesel" tab (and quick action) after Cash. Truck chip or typed plate, or a machine chip; litres; odometer (truck) or hour meter (machine); "Meter changed"; an "Amount paid" chip (amount, Cash/UPI/Credit, pump) and a "Driver and slip" chip; optional photo (required when `photo_required.fuel`). Choosing "Diesel" on the Expense screen opens this screen. Hide Money operators can type the amount but see no amounts afterwards. Web: Diesel Log screen with list, add, edit, cancel (reason), Machinery in Masters, Diesel Report with PDF and Excel/CSV.

## §17 OCR and pass capture
QR read on device (works offline); photos read by a vision model in the worker after upload; a person always confirms before values count.
| Input | Where | How |
|---|---|---|
| DigiTP QR | device, offline | `expo-camera` barcode scan; raw string → `royalty_passes.raw_qr`; parser in `packages/shared` extracts pass no., brass, vehicle once format confirmed (open decision 1: store raw, parse pass number only when obvious) |
| DigiTP photo/screenshot | worker | vision model → `{pass_no, pass_type, vehicle_reg, brass, issued_at, confidence}` |
| Weighbridge slip (dharam kanta) | worker | vision model → `{slip_no, vehicle_reg, gross_kg, tare_kg, net_kg, date, confidence}` |
Flow: (1) Scan Slip → photo saved with record, queued for upload; (2) after upload client calls `POST /v1/ocr {attachment_id, kind}`; worker calls model via Vercel AI SDK `generateObject` with the Zod schema for that kind; (3) worker validates: `net = gross − tare` within 20 kg, vehicle matches trip's after normalization, plausible ranges (net 1–60 t); failure ⇒ `status='low_confidence'` + reasons; (4) result arrives via pull (or screen polls `GET /v1/ocr/:id`); form fills, mismatches highlighted, user confirms; `weight_source='slip_scan'` set only after confirmation; (5) offline: user types weights at once; later OCR never overwrites typed values, only flags differences in attention feed (60).
Model policy: cheapest vision model passing an eval set (≥ 20 slips + ≥ 20 passes; 90% field accuracy proposed), traced in Langfuse with cost per call; re-run on any model/prompt change; only slip/pass images go to the provider (DPDP agreement). Budget 300 calls/account/day (proposed). Queue `ocr`: 3 tries exp backoff then `failed`. Adapter in `packages/adapters` (`ai`).

## Royalty pass (UX hooks)
`+ पास` chip: scan QR / photo / type; unique pass no. per account (`duplicate_key` shows the trip using it, 41); pass brass < trip brass saves and flags (42). Bulk-mode plants: no pass field on trips (40).

## QA scenarios
13 edit after printing: creator before day close, flag `edited_after_print`, reprint stamps DUPLICATE · 57 printer off: trip saved, "not printed" chip, retry later · 58 Marathi customer name on cheap printer prints correctly (bitmap) · 59 slip photo blurry: `low_confidence`, user types weights · 60 OCR result after user typed different weights: typed kept, difference flagged · 65 Hide Money operator enters trip offline: qty only pushed, server prices on receipt, slip prints without amounts.
Mobile Maestro flows (proposed, real low-end Android): trip entry, offline day, print, sign, sync. Web Playwright flows: bill, cancel, statement, day close, purge (enable the `playwright` plugin only for those sessions).
