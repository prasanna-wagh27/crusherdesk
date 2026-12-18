# Calculations, postings, billing, reports spec (Tech Doc §11, §18, §20, API rows billing/ledger/cash/dashboard/reports/import, scenarios 1–17, 29–49, 54, 67)

All formulas = pure functions in `packages/shared/calc`, unit-tested, imported by API, worker and every client. No app re-implements a formula. Integer math only; `roundDiv(a,b)` half away from zero; products via BigInt/safe-int check (`mulRoundDiv`).

## Trip line and totals
| Step | Formula |
|---|---|
| Unit conversion | `brass_milli = roundDiv(ton_milli×1000, tons_per_brass_milli)`; `ton_milli = roundDiv(brass_milli×tons_per_brass_milli, 1000)`; 1 brass = 100 cft |
| Weight → qty | `net_kg = gross_kg − tare_kg` (>0, else validation error, scenario 5); `ton_milli = net_kg` |
| Brass-only mode | `qty = vehicle.capacity_brass_milli` unless edited; edit sets audit flag `capacity_edited` (6) |
| Item gross | `roundDiv(qty_milli × rate_paise, 1000)` |
| Discount allocation | trip discount split across items ∝ item gross; remainder paise → largest item (ties: first item in line order, deterministic); parts sum exactly to discount. A share never exceeds its item's gross (taxable ≥ 0): shares are floored, then remainder paise go one by one in largest-gross order, skipping full items. Every aggregate (item, trip, invoice, report sums) is checked with `Number.isSafeInteger` (`safeSum` / `assertSafeInt`); an out-of-range value is `validation value_out_of_range` / `total_out_of_range`, never a rounded float |
| Item taxable / tax | `taxable = gross − discount_share`; same state: `CGST = SGST = roundDiv(taxable×bp, 20000)`; other state: `IGST = roundDiv(taxable×bp, 10000)`; bp from item's material snapshot. State = `parties.state_code` vs `plants.state_code` |
| Freight fixed | amount entered |
| Freight per unit | `roundDiv(Q × freight_rate, 1000)`, Q = Σ item qty converted to `freight_unit` |
| Freight per ton-km | `roundDiv(total ton_milli × km_x10 × rate, 10000)` (35 t × 20 km × ₹6 = ₹4,200) |
| Material+freight rate (`rate_type`) | freight inside item rate; `freight_billed=false` |
| Billed freight tax | at GST rate of the item with largest taxable value (confirm with CA) |
| Royalty bill line | when `royalty_as_bill_line`: Σ items `roundDiv(qty_brass_milli × material.royalty_rate_paise, 1000)`; no GST unless CA says |
| Trip taxable | Σ item taxable + billed freight + royalty line |
| Trip total | Σ item totals + billed freight + its tax + royalty line |
| Hide Money device | pushes items qty-only; server prices with same functions at `business_date`, sets `pricing_source='server'` |

Rate lookup: customer+site+material → customer+material → material default → zero. A brass trip needs only vehicle, customer, material and positive brass quantity. Without prices or charges it still counts toward trips and stock, with zero customer debit. For new materials the service defaults to brass and zero paise; tons per brass and HSN stay blank unless the owner fills them, and a blank tons per brass converts at the standard 4.5 t (the trip line snapshots 4500). GST applies only when enabled for both plant and customer. For rate cards use `effective_from <= business_date`, newest first; snapshot rate id. Rate changes never re-price saved trips (48); material tons-per-brass change keeps trip's snapshot factor (47); customer GST toggle / material GST change keep snapshots (38, 39). **Edits:** a line with the same id and material and no new rate keeps its saved `gst_bp`, `tons_per_brass_milli`, `rate_paise`, `rate_id`, `hsn` and name (even if the material is now inactive); current master values apply only to new lines or a deliberate material/rate change. Duplicate line ids → `validation duplicate_item_id`. Invariant (tested): trip total = Σ item totals + billed charges = ledger debit = invoice total.

## Posting rules (server derives in the same tx; clients mirror offline)
Postings are never hand-edited or updated; on source change the old rows are retired (`deleted_at` set, which bumps `server_seq` so devices pull the removal) and new rows derived. Every balance/report reads `deleted_at IS NULL`. Purge hard-deletes posting rows and writes tombstones for them.
| Source | party_postings | cash_postings | stock_postings |
|---|---|---|---|
| Party opening dues **[BRD v3.2]** (one row per due) | debit (credit if negative) | — | — |
| Trip not cancelled/rejected | debit customer `total_paise` | — | `sold`: −`qty_brass` per item |
| Gate payment (`payments.trip_id`, same batch as trip) | credit customer amount | +amount if cash | — |
| Trip freight to transporter | credit transporter freight (we owe) (`freight_payable`) | — | — |
| Payment in | credit customer | +amount if cash | — |
| Payment out (supplier/transporter) | debit party | −amount if cash | — |
| Expense | — | −amount if cash | — |
| Cash transfer handover/deposit | — | −amount | — |
| Cash transfer float_in | — | +amount | — |
| Boulder entry | credit supplier `amount_paise` (if supplier); credit transporter `transport_paise` (if a separate transporter) | — | `produced_est` per material with `yield_bp` (skip if tons unknown) |
| Boulder paid now (`payments`, out, `boulder_entry_id`) | debit supplier | −amount if cash | — |
| Boulder entry cancelled or deleted | entry postings removed; the paid-now payment stays as a supplier advance | unchanged | estimate reversed |
| Stock adjustment | — | — | delta |
| Trip cancelled/rejected | trip postings removed; linked gate payment stays → customer advance unless refund (payment out) recorded | unchanged | sold reversed |
| Trip edited (reason required) | postings retired and re-derived from the new lines | gate payment follows the pay mode: credit → removed; cash/UPI → one payment of the new total (or the typed amount); cash ↔ UPI switches its method; partial → the typed amount (kept if blank), never above the new total (`gate_exceeds_total`) | re-derived |
| Trip moved to Bin | trip postings removed; every live gate payment binned with it | gate cash reversed | sold reversed |
| Trip restored from Bin | postings re-derived | exactly the gate payments binned with the trip restored | re-derived |
| Invoice issued/cancelled | none (invoice totals = trips' totals) | — | — |

`trips.paid_now_paise` is display/print snapshot only; **`payments` is the only payment posting source**.

## Derived figures
| Figure | Query |
|---|---|
| Customer balance | Σ(debit − credit) over `party_postings`; negative = advance (29) |
| Overdue days | oldest unpaid debit (FIFO vs credits) vs today, compared with `credit_days` |
| Ageing **[BRD v3.2]** | buckets 0–30 / 31–60 / 61–90 / 91–180 / 181–365 / 365+ (overrides Tech Doc 0–15/16–30/31–60/60+) |
| Cash in Hand end of day D | Σ `cash_postings.amount` for plant, `business_date ≤ D` |
| Drawer difference | counted − Cash in Hand at closing |
| Credit check on new trip | `balance + this trip's unpaid part > credit_limit` → apply `credit_policy` (online, or offline for money roles) |
| Stock | Σ `stock_postings.delta` per plant+material |
| Royalty balance | Σ purchases brass − Σ passes brass |
| `parties.credit_state` | server recomputes `ok/warn/block` after every posting; Hide Money devices get only this flag |

**Invariant / test:** for any set of trips, `Σ trip totals = Σ invoice line totals` (lines copy item taxable+tax and the trip's freight/royalty lines; nothing recomputed). Every report total for a date+plant must equal the dashboard figure (tested).

## Billing lifecycle (§18)
1. **Preview** `POST /v1/invoices/preview` — trips of one customer+plant+range with status `printed|signed`, `invoice_id null`, not cancelled/rejected. GST and non-GST trips cannot share a document (tax invoice vs "not a tax invoice" bill).
2. **Issue** `POST /v1/invoices {party_id, trip_ids[], invoice_date}` — one tx: lock `invoice_series`, take number, insert `invoices` + `invoice_lines` (copy item taxable/tax; one freight + one royalty line per trip where present), set `trips.invoice_id`, status `billed`, audit. Unique indexes `il_item/il_freight/il_royalty` make double billing impossible under race (36).
3. **PDF** worker renders A4 (Marathi or English per plant), stores attachment, returns share link. `GET /v1/invoices/:id/pdf` cached.
4. **Cancel** `POST /v1/invoices/:id/cancel` — only while `invoice_date = today_IST`; status `cancelled`, number kept, trips released (`invoice_id null`, status back to `signed`/`printed`), lines soft-deleted, reason audited. Later → `locked` ("credit note needed", Phase 1.5) (37).
| Case | Behaviour |
|---|---|
| Offline edit of a trip billed online | push rejected `locked`; device restores server copy |
| Customer GSTIN missing on GST bill | allowed as B2C, no recipient GSTIN printed, warning |
| Supplier tax details | a tax invoice requires the plant address and a valid GSTIN for the plant state |
| Customer other state | IGST instead of CGST+SGST |
| Totals changed after preview | issue recomputes; if differs → `stale_preview`, UI refreshes |
| Bill across 1 April | allowed; invoice takes FY of its `invoice_date` |
| Gate cash paid | allowed; invoice shows full amount; payment already credited ledger |
| Royalty as bill line | already in trip total/ledger; bill copies as one royalty line per trip, no GST (confirm CA) |

## Reports (§20) — plant scope + Hide Money honoured; operators have no report access
| Report (PRD FR-G2) | Source | Filters |
|---|---|---|
| Daily Sales Register | trips + trip_items | plant, range, GST/non-GST, status |
| Material-Wise Sales | trip_items by material in one unit | plant, range, unit |
| Customer Dues & Ageing | party_postings, FIFO ageing (buckets per BRD v3.2 above) | plant, party |
| Customer Statement | party_postings with running balance; PDF | party, range |
| Site Cash Book & 1-Page Day Closing | cash_postings + day_closings | plant, date |
| Boulder Intake & Stock Summary | boulder_entries + stock_postings | plant, range, material |
| Expenses by Category | expenses | plant, range, category, method |
| Vehicle Trips & Freight | trips by vehicle; freight by payee | plant, range, vehicle, transporter |
| Internal Royalty Register | royalty_purchases, royalty_passes, trips without pass | plant, range |
| CA export (FR-D5) | invoices+lines, non-GST bills, dated supplier purchases, payments out, expenses, payables, balances | plant, range; one XLSX, a sheet each |

**Material Sales ↔ Daily Sales bridge:** both reports return `material_total_paise + freight_paise + freight_tax_paise + royalty_paise = trip_total_paise` with `reconciled: true` (Daily Sales per row and in totals, Material Sales as `bridge`). Royalty register filters `coalesce(issued_at, created_at)` on IST business days.

Dashboard + short reports = live SQL over postings. Long reports and every PDF/XLSX = worker jobs writing a file + link (`export_jobs`; files kept 7 days).

## Endpoints (this area)
| Method + path | Who | Notes |
|---|---|---|
| `POST /v1/invoices/preview`, `POST /v1/invoices`, `POST /v1/invoices/:id/cancel`, `GET /v1/invoices/:id/pdf` | accountant+ | above |
| `GET /v1/parties/:id/ledger?from&to` | money roles | postings + running balance |
| `POST /v1/parties/:id/statement` | money roles | PDF job → shareable link |
| `GET /v1/cashbook?plant&date` | money roles | opening, postings, Cash in Hand |
| `POST /v1/day-closings`, `POST /v1/day-closings/:id/reopen` | per settings / owner+2FA | closing uses server time (23) |
| `GET /v1/dashboard?plant=<id or all>&date=` | owner, partner | trips, qty, sales, cash, UPI, expenses, udhari, top overdue, royalty, stock, needs-attention |
| `GET /v1/attention?date` | owner, partner | edits, overrides, deletes, unsigned, drawer differences, clock drift, offline breaches |
| `POST /v1/exports → {job_id}`, `GET /v1/exports/:id` (adds `download_url` when done), `GET /v1/exports/:id/download` | money roles; download: requester or owner, job plants within the member's plants (else 404) | PDF or XLSX; download returns a short-lived signed link; `locked export_not_ready` / `export_failed` otherwise |
| `POST /v1/import/:entity` (xlsx) → dry-run; `POST /v1/import/:id/commit` | owner | customers, sites, rates, vehicles, materials, opening balances/dues; bad rows: dry run lists errors, commit is all-or-nothing per file (49, proposed) |
| `GET /v1/masters/*` | by role | online search |
| `GET/PUT /v1/plants/:id/settings`, `/members` | owner | role changes need 2FA |

Queues: `ocr` (3 tries, exp backoff), `pdf` (3), `export` (2; files 7 d), `purge-files` (drains the `purge_cleanup` outbox: on purge nudge, on boot, every 15 min), `postings-rebuild` (manual), `nightly` cron 02:30 IST (vehicle document expiry flags, low royalty/low stock flags, prune `sync_ops` > 30 d, verify postings totals per account), `diag-retention`, `diag-leak-scan` (Phase 1.5), `backup-check` (monthly). PDFs: HTML templates → Playwright Chromium in worker (one shared browser, one page at a time, Noto Sans Devanagari); no pdfkit/pdf-lib/react-pdf (matras); Typst fallback.

## Credit / stock / audit flags (named in scenarios)
Audit flags: `rate_override`, `capacity_edited`, `credit_override`, `edited_after_print`, `concurrent_edit`, `credit_breach_offline`, `oversell_offline`, `rate_filled`.

- Stock check (11): only for a material whose stock is kept at the plant, i.e. it has a live non-sale `stock_postings` row (opening, production or adjustment). Without one there is nothing to oversell: no `oversell_warning`, no `oversell_offline`, no `oversell_block`.
- First customer rate (`rate_filled`): saving (create, edit or restore) a customer rate with no other live rate for that customer or for all customers on that material (plants overlapping) and a material default of ₹0 also prices that customer's earlier lines saved at ₹0 with no rate (same plant and site when the rate names them). Billed, cancelled, rejected and deleted trips are skipped. Each trip goes through the edit path (snapshot kept except rate; totals, postings, credit state, audit `rate_filled`, plus `edited_after_print` when printed). Lines that already carry a rate are never re-priced (48). Errors: `credit_limit_block`, `oversell_block`, `stale_preview`, `locked`, `duplicate_key`, `plan_limit`, `day_closed` (closing a day twice).

## QA scenarios (Tech Doc §21)
1 new vehicle typed inline (reg normalized, becomes recent chip) · 2 no customer rate → material default, else zero, audited `rate_override` · 3 typed ≠ looked-up rate: saved, audit `rate_override`, in Needs Attention · 4 two materials: two items, one challan, one total · 5 tare > gross: validation error · 6 brass-only partly loaded: edit qty, `capacity_edited` · 7 material+freight rate and freight entered: freight not added to customer amount, freight to transporter still posts payable · 8 over limit, Warn: saved, `credit_override` audited · 9 over limit, Block, online: `credit_limit_block` unless owner/partner overrides · 10 over limit, Block, offline stale: local balance (money roles) or `credit_state` (Hide Money); server never rejects a printed trip, flags `credit_breach_offline` · 11 oversell Block: refused online; offline flagged `oversell_offline` · 12 partial payment at gate: linked payment posts credit, remainder on ledger · 13 edit after print: creator, any day (a count never locks), flag `edited_after_print`, reprint DUPLICATE · 14 load rejected: status `rejected` + reason, postings removed, optional linked diverted trip · 15 cancel: reason required, number kept, postings removed, gate payment stays as advance unless refund · 16 unsigned slip back after 5 days (operator window 2 d): lookup by challan no., sign, photo, minimal fields · 17 duplicate trip warning: same vehicle+customer+material within 20 min · 29 overpay → negative balance = advance, auto-consumed in ledger · 30 wrong customer payment: delete + re-enter, audit both · 31 UPI offline w/ screenshot: saved, uploads later, Cash in Hand unchanged · 32 ₹50,000 handover: cash drops, closing matches · 33 counted ≠ expected: difference + reason saved, on dashboard · 34 backdated into a counted day: lands for every writer, count marked `count_changed` in Needs Attention; owner reopens with 2FA and counts again to clear it · 35 day not closed by midnight: stays open, next day opens with computed balance, dashboard "day not closed" · 36 same trip in two bills: unique index rejects second, UI `locked` · 37 cancel bill next day: refused, credit note needed · 38 customer GST toggle changed: old trips keep snapshot · 39 material GST changed mid-month: snapshot, bill can mix rates per line · 40 Bulk royalty plant: no pass field on trips, no Trips Without Pass · 41 same pass scanned twice: second `duplicate_key` showing using trip · 42 pass brass < trip brass: saved, flagged · 43 royalty balance below threshold: dashboard alert · 44 15 identical contractor trips: bulk entry = 15 rows, one `batch_id` · 45 per-trip boulder, vehicle no tons-per-trip: save allowed, estimate skipped, warning · 46 no yield factor: stock moves only opening/sales/adjustments, low-stock alert hidden · 47 tons-per-brass changed: snapshot kept · 48 back-dated rate: only later trips use it · 49 Excel import bad rows: dry run, commit · 54 single-plant adds second plant: `plan_limit` + upgrade message · 67 two-material trip with billed freight + royalty line: invoice = 2 material + 1 freight + 1 royalty line; invoice total = trip total = ledger debit.


## Boulder intake pricing (Slice 1, `apps/api/src/boulder`, `packages/shared/src/calc.ts`)
- Weighed: `net_kg = gross_kg − tare_kg`, `tons_milli = net_kg` (no rounding); tare defaults to `vehicles.tare_kg`; never `tons_unknown`.
- Material: per ton `roundDiv(tons_milli × rate_paise, 1000)`, per trip `rate_paise`. Own quarry: 0.
- Brass (phone only; no new billing basis): the load is stored in tons, `tons_milli = roundDiv(brass_milli × plant_settings.boulder_tons_per_brass_milli, 1000)` (default 4500). A typed brass rate is sent as `billing = per_trip` with `rate_paise = roundDiv(brass_milli × rate_per_brass_paise, 1000)`, so the amount is exactly brass × rate with no per-ton rounding. With no typed rate (or a Hide Money device) it is sent `per_ton` and the server prices the tons from its rate card.
- Rate lookup (`pickBoulderRate`): latest `effective_from <= business_date` of the entry's plant; only if none, the latest all-plants (`plant_id` null). A device sends a rate only for money roles; Hide Money devices, and any entry with a supplier and no typed rate, are priced by the server (`pricing_source = server`).
- No rate: saved at ₹0 with `pricing_source = rate_missing`, no postings, Needs Attention `rate_missing`. Creating, editing or restoring a `boulder_rates` row re-prices that supplier's `rate_missing AND status = 'active' AND deleted_at IS NULL` entries (and their postings) only.
- Transport (`boulderFreightPaise`): typed → the transporter's `freight_rates` (per ton billing: per-ton × tons, else per trip; per trip billing the reverse) → `boulder_rates.transport_paise`. With a transporter it is owed only to the transporter; without one it is added to the supplier's `amount_paise`. Own quarry without a transporter owes nobody.
- Paid now: one `payments` row (cash or UPI), never for own quarry; a bulk batch has one row linked to the first entry, `paid_now_paise` only on that row. Cancelling leaves it as an advance.
- Intake vs Dispatch (`boulder-yield`/`boulder-stock`): dispatch tons ÷ intake tons in basis points (null with no intake); loads with unknown tons are counted aside and left out.

## Diesel log (Slice 2, `apps/api/src/fuel`, `packages/shared/src/fuel.ts`)
- Postings (`deriveFuelPostings`, `source_type = 'fuel'`): `credit` with a pump → `party_postings` credit on the pump (supplier); `cash` → `cash_postings` −amount; `upi` → nothing (listed under Bank/UPI on the cash book); no amount → nothing. Never `payments`. Edit, delete, restore and cancel delete and re-derive; a cancelled or deleted entry has no postings.
- Figures sort fills by `(business_date, device_at, id)`, so an offline entry that syncs late is placed by its own time. Cancelled and deleted entries are left out. The first reading of a target (and the first after `meter_changed`) is the baseline and shows "—"; fills with no reading join the next interval's litres; an interval with Δ ≤ 0 gives no figure (Δ < 0 raises `meter_rollback` unless `meter_changed`) and its later reading becomes the new baseline.
- Trucks: km/L = Σ km ÷ Σ litres over valid intervals (×1000 as an integer, `mulRoundDiv`). Machines: L/hr = Σ litres ÷ Σ hours (hour meter in tenths). No floats; alert tests cross-multiply in BigInt.
- L/trip and Cost per trip = litres (amount) ÷ trips, where trips are dispatch trips (not cancelled, not deleted) plus boulder entries (not cancelled, not deleted); null with 0 trips and always null for machines.
- Needs Attention: truck interval below 0.75× its 30-day average km/L, machine interval above 1.25× its 30-day average L/hr, each only with ≥ 3 valid earlier intervals in the window; `meter_rollback`; shown on the entry's business day or the IST day it reached the server.
- Reports: `GET /v1/reports/fuel` (money viewers) and the `diesel_report` PDF read one loader (`packages/db/src/fuel-report.ts`); dashboard `diesel_litres_milli` = `fuelLitresTotal`, so the tile equals the report total for the same plant and dates.
