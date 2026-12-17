# Schema spec (Tech Doc §4–§10)

Authority: Drizzle source in `packages/db/src/schema/*` + `migrations/`. This file is the contract it implements.
Precedence: BRD v3.2 > PRD > this. Overrides already applied here are marked **[BRD v3.2]**.

## Conventions (every table unless stated)
| Topic | Rule |
|---|---|
| Tenancy | every row has `account_id`; plant-scoped rows also `plant_id`. Every query filters by session `account_id`; RLS on `app.account_id` (set per tx) is the backstop. API connects as `app_user`, never owner |
| IDs | uuid v7, generated on device for synced rows |
| Human numbers | challan / invoice numbers are text columns, never IDs |
| Money | bigint paise (Drizzle `mode:'number'`, `Number.isSafeInteger`). Rates per base unit in paise |
| Quantity | bigint milli-units + unit enum `brass\|ton\|cft` (3.5 brass = 3500) |
| Weight | integer kg (gross, tare, net) |
| Factors | `tons_per_brass_milli` (4.5 t = 4500); `yield_bp` (85% = 8500); tax in bp (5% = 500) |
| Time | `device_at` timestamptz (device), `server_at` (on receipt), `business_date` date in Asia/Kolkata from device time; drift > 10 min ⇒ `clock_drift = true` |
| Versioning | `version int` +1 on every server-side change; `server_seq bigint` from one global sequence set by trigger under per-account advisory lock; index `(account_id, server_seq)` on every synced table |
| Soft delete | `deleted_at`, `deleted_by`. Uniqueness on masters/operational rows = partial unique `WHERE deleted_at IS NULL`; restoring into a taken key ⇒ `duplicate_key`. Challan and invoice numbers fully unique |
| Audit cols | `created_by, created_at, updated_by, updated_at` |
| Enums | PG enums mirrored as Zod enums in `packages/shared` |
| Rounding | one `roundDiv(a,b)` (half away from zero), once per line, only on unit conversion / rate / tax |
| Snapshots | trip stores rate, unit factor, GST rate, party names used; master edits never change history |

**STD** = `id uuid pk, account_id uuid not null, version int not null default 1, server_seq bigint not null, created_by uuid, created_at timestamptz, updated_by uuid, updated_at timestamptz, deleted_at timestamptz, deleted_by uuid`.
Every STD table also: `create index on <t> (account_id, server_seq);`
Better Auth owns `user/session/account/verification/two_factor` (we prefix `auth_`); `users.auth_user_id` references it.

## §5 Accounts, plants, users, devices, settings
```sql
create type plan_code as enum ('single_plant','multi_plant');
create type role_code as enum ('owner','partner','operator','accountant');

create table accounts (id uuid primary key, name text not null, owner_user_id uuid not null,
  plan plan_code not null, max_plants smallint not null,            -- 1 or 3
  renews_on date,                                                   -- manual in Phase 1
  status text not null default 'active',                            -- trial|active|grace|read_only|closed
  dealer_id uuid, default_language text not null default 'mr', created_at timestamptz not null default now());

create table plants (STD, name text not null,
  code text not null check (code ~ '^[A-Z0-9]{1,3}$'),
  address text, gstin text, state_code char(2) not null default '27',
  mode text not null default 'weighbridge');                        -- weighbridge|brass_only
create unique index plants_code on plants (account_id, code) where deleted_at is null;

create table users (id uuid primary key, auth_user_id text unique not null, name text not null,
  phone text, email text, language text not null default 'mr', created_at timestamptz not null default now());

create table memberships (STD,                                      -- never soft-deleted; use active=false
  user_id uuid not null references users(id), role role_code not null, plant_ids uuid[] not null,
  hide_money boolean not null default false,
  history_days smallint,                                            -- null=unlimited; default 2 for operators
  permissions jsonb not null default '{}', active boolean not null default true,
  unique (account_id, user_id));

create table devices (STD, user_id uuid not null references users(id),
  code char(3),                                                     -- base36 '000'-'ZZZ'; mobile/desktop only; null for web
  platform text not null,                                           -- android|ios|desktop|web
  app_version text, last_sync_at timestamptz, last_seen_at timestamptz, revoked_at timestamptz,
  unique (account_id, code));                                       -- codes never reused
-- impl: CHECK code not in ('WEB','SRV')

create table plant_settings (plant_id uuid primary key references plants(id), account_id uuid not null,
  default_unit text not null default 'brass', gst_enabled boolean not null default false,
  default_gst_bp int not null default 500,
  royalty_mode text not null default 'off',                         -- per_trip|bulk|off
  royalty_as_bill_line boolean not null default false, photo_required jsonb not null default '{}',
  signed_slip_tracking boolean not null default false, rejected_load_tracking boolean not null default false,
  boulder_intake boolean not null default false,
  boulder_tons_per_brass_milli int not null default 4500,          -- migration 0015: boulder typed in brass -> tons (API: 1000..10000)
  oversell text not null default 'warn',                            -- warn|block
  day_close_roles role_code[] not null default '{owner,partner,accountant}',
  challan_lang text not null default 'mr', paper text not null default '80mm',  -- 80mm|58mm|a4
  copies smallint not null default 1, print_amounts boolean not null default false, -- ignored on Hide Money devices
  low_royalty_alert_milli bigint,
  version int not null default 1, server_seq bigint not null, updated_by uuid, updated_at timestamptz);
create index on plant_settings (account_id, server_seq);
```
Owner PIN lock is device-local (secure store); not on server.

## §6 Masters
```sql
create type unit_code as enum ('brass','ton','cft');
create type party_type as enum ('customer','supplier','transporter');
create type vehicle_owner as enum ('own','customer','hired');
create type rate_type as enum ('ex_plant','material_plus_freight');

create table materials (STD, plant_id uuid,                         -- null = all plants
  name_mr text not null, name_en text, sell_unit unit_code not null default 'brass',
  tons_per_brass_milli int, default_rate_paise bigint not null,         -- migration 0017: blank = standard 4.5 t for conversions
  hsn text, gst_bp int not null default 500,                         -- migration 0017: no default, blank stays blank
  royalty_rate_paise bigint,                                        -- per brass: 60000 stone, 20000 M-Sand
  yield_bp int, opening_stock_milli bigint not null default 0, low_stock_milli bigint,
  active boolean not null default true);

create table parties (STD, type party_type not null, name text not null,
  phone text,                                                       -- E.164 +91XXXXXXXXXX before save
  gstin text, address text, state_code char(2), gst_enabled boolean not null default false,
  credit_limit_paise bigint, credit_days smallint,
  credit_policy text not null default 'warn',                       -- off|warn|block
  credit_state text not null default 'ok',                          -- ok|warn|block; server-derived after every posting; synced to Hide Money devices instead of balances
  opening_balance_paise bigint not null default 0, opening_as_of date,  -- see [BRD v3.2] below
  active boolean not null default true);
create index on parties (account_id, type, name);
create unique index parties_phone on parties (account_id, type, phone) where phone is not null and deleted_at is null;

create table party_sites (STD, party_id uuid not null references parties(id), name text not null,
  contact_name text, contact_phone text, distance_km_x10 int, active boolean not null default true);
create index on party_sites (party_id);

create table rates (STD, plant_id uuid, material_id uuid not null references materials(id),
  party_id uuid references parties(id), site_id uuid references party_sites(id),
  type rate_type not null default 'ex_plant', rate_paise bigint not null,   -- per material.sell_unit
  freight_rate_paise bigint, effective_from date not null);
create index on rates (account_id, material_id, party_id, site_id, effective_from desc);

create table vehicles (STD, reg_no text not null,                   -- uppercase, no spaces
  owner_type vehicle_owner not null, owner_party_id uuid references parties(id),
  capacity_brass_milli bigint, capacity_ton_milli bigint,
  tare_kg int,                                                      -- last weighed tare; pre-fills trip tare
  boulder_tons_per_trip_milli bigint,
  puc_until date, tax_until date, insurance_until date, fitness_until date, gps_until date);
create unique index vehicles_reg on vehicles (account_id, reg_no) where deleted_at is null;

create table freight_rates (STD, transporter_id uuid not null references parties(id),
  basis text not null,                                              -- per_trip|per_unit|per_ton_km
  unit unit_code,                                                   -- required when per_unit
  amount_paise bigint not null, effective_from date not null,
  check (basis <> 'per_unit' or unit is not null));
```
Rate lookup (`packages/shared`): customer+site+material → customer+material → material default → zero; each `effective_from <= business_date`, newest first. Chosen rate id is snapshotted on the trip item.

**[BRD v3.2] opening dues (FR-A3)** replace the single `opening_balance_paise/opening_as_of`: table `party_opening_dues (STD, party_id, plant_id?, due_date date, amount_paise bigint)` — one row per due, negative = advance, no bucket logic. Each row posts a `party_postings` `opening` line. Ageing buckets **[BRD v3.2]**: 0–30 / 31–60 / 61–90 / 91–180 / 181–365 / 365+.

## §7 Trips and challans
```sql
create type trip_status as enum ('entered','printed','signed','billed','cancelled','rejected');
create type pay_mode as enum ('cash','upi','credit','partial');
create type freight_basis as enum ('none','fixed','per_unit','per_ton_km');
create type freight_payee as enum ('own','customer','transporter');

create table challan_series (STD, plant_id uuid not null references plants(id),
  gst boolean not null, royalty boolean not null, prefix text not null);      -- 'A1GR'
create unique index on challan_series (plant_id, gst, royalty) where deleted_at is null;

create table device_number_blocks (STD,                             -- offline trip devices only
  series_id uuid not null references challan_series(id), device_id uuid not null references devices(id),
  start_no int not null, end_no int not null, next_no int not null, exhausted_at timestamptz);
create index on device_number_blocks (series_id, end_no desc);

create table trips (STD, plant_id uuid not null, device_id uuid not null, series_id uuid not null,
  challan_no text,                                                  -- 'A1GR-003-000457'; null only while number pending
  business_date date not null, device_at timestamptz not null, server_at timestamptz,
  clock_drift boolean not null default false, status trip_status not null default 'entered',
  vehicle_id uuid, vehicle_reg text /* null: customer's own truck */, party_id uuid not null, party_name text not null,
  site_id uuid, site_name text, gross_kg int, tare_kg int, net_kg int,
  weight_source text,                                               -- manual|slip_scan|capacity|weighbridge(Phase 2)
  freight_basis freight_basis not null default 'none', freight_payee freight_payee, transporter_id uuid,
  freight_unit unit_code, freight_km_x10 int, freight_rate_paise bigint,
  freight_amount_paise bigint not null default 0, freight_billed boolean not null default false,
  freight_gst_bp int not null default 0,                            -- rate of principal item (confirm with CA)
  freight_cgst_paise bigint not null default 0, freight_sgst_paise bigint not null default 0,
  freight_igst_paise bigint not null default 0,
  royalty_line_paise bigint not null default 0,                     -- computed at save
  discount_paise bigint not null default 0, taxable_paise bigint not null,
  cgst_paise bigint not null default 0, sgst_paise bigint not null default 0, igst_paise bigint not null default 0,
  total_paise bigint not null,
  pricing_source text not null default 'device',                    -- device|server
  pay_mode pay_mode not null,
  paid_now_paise bigint not null default 0,                         -- display/print only; never posts
  royalty_pass_id uuid, signed_at timestamptz, signed_by uuid, signed_photo_id uuid,
  rejected_reason text, diverted_party_id uuid, diverted_site_id uuid, diverted_trip_id uuid,
  cancelled_reason text, cancelled_at timestamptz, invoice_id uuid, reprint_count smallint not null default 0);
  -- no day_closed column: derive from day_closings
create unique index trips_challan on trips (account_id, challan_no);          -- full unique
create unique index trips_pass on trips (account_id, royalty_pass_id)
  where royalty_pass_id is not null and deleted_at is null and status not in ('cancelled','rejected');
create index on trips (account_id, plant_id, business_date);
create index on trips (account_id, party_id, business_date);
create index on trips (account_id, server_seq);
create index on trips (account_id, status) where status in ('printed','entered');

create table trip_items (STD, trip_id uuid not null references trips(id) on delete cascade,
  material_id uuid not null, material_name text not null, hsn text,   -- null when the material has no HSN
  qty_milli bigint not null, unit unit_code not null, qty_brass_milli bigint not null, qty_ton_milli bigint not null,
  tons_per_brass_milli int not null, rate_id uuid, rate_type rate_type not null, rate_paise bigint not null,
  gross_paise bigint not null,                                      -- roundDiv(qty*rate,1000)
  discount_paise bigint not null default 0,                         -- item share of trip discount
  taxable_paise bigint not null,                                    -- gross - discount
  gst_bp int not null default 0, cgst_paise bigint not null default 0, sgst_paise bigint not null default 0,
  igst_paise bigint not null default 0, total_paise bigint not null);
create index on trip_items (trip_id);
```
Server always stores priced trips (money not null). Client schema allows null money (Hide Money push; priced row returns on pull).
Lifecycle: entered → printed → signed → billed; exits cancelled, rejected. Rejected keeps challan_no; diversion = new trip with `diverted_trip_id` link.

## §8 Money
```sql
create type pay_method as enum ('cash','upi','cheque','bank');
create type pay_direction as enum ('in','out');

create table payments (STD, plant_id uuid not null, party_id uuid not null, direction pay_direction not null,
  method pay_method not null, amount_paise bigint not null check (amount_paise > 0),
  trip_id uuid,                                                     -- gate payment, same outbox batch as trip
  reference text, proof_attachment_id uuid, business_date date not null, device_at timestamptz, server_at timestamptz, note text);
create index on payments (account_id, plant_id, business_date);
create index on payments (trip_id) where trip_id is not null;

create table expenses (STD, plant_id uuid not null, category text not null, method pay_method not null,
  amount_paise bigint not null check (amount_paise > 0), vehicle_id uuid, note text, bill_attachment_id uuid,
  business_date date not null, device_at timestamptz, server_at timestamptz);
create index on expenses (account_id, plant_id, business_date);

create table cash_transfers (STD, plant_id uuid not null, kind text not null,       -- handover|deposit|float_in
  amount_paise bigint not null check (amount_paise > 0), to_user_id uuid,
  business_date date not null, device_at timestamptz, server_at timestamptz, note text);
create index on cash_transfers (account_id, plant_id, business_date);

create table day_closings (STD, plant_id uuid not null, business_date date not null,   -- never soft-deleted; reopen sets reopened_at
  expected_cash_paise bigint not null, counted_cash_paise bigint not null, difference_paise bigint not null,
  difference_reason text, closed_by uuid not null, closed_server_at timestamptz not null,
  reopened_at timestamptz, reopened_by uuid, unique (plant_id, business_date));

create table party_postings (id uuid primary key, account_id uuid not null, plant_id uuid, party_id uuid not null,   -- derived
  source_type text not null,                                        -- opening|trip|payment|freight_payable|boulder
  source_id uuid not null, business_date date not null,
  debit_paise bigint not null default 0, credit_paise bigint not null default 0, server_seq bigint not null,
  deleted_at timestamptz);                                          -- retired on re-derive (migration 0007); readers filter IS NULL
create index on party_postings (account_id, party_id, business_date);
create index on party_postings (source_type, source_id);
create index on party_postings (account_id, server_seq);

create table cash_postings (id uuid primary key, account_id uuid not null, plant_id uuid not null,                  -- derived
  source_type text not null,                                        -- payment|expense|transfer
  source_id uuid not null, business_date date not null, amount_paise bigint not null, server_seq bigint not null,
  deleted_at timestamptz);                                          -- retired on re-derive (0007)
create index on cash_postings (account_id, plant_id, business_date);
create index on cash_postings (source_type, source_id);
create index on cash_postings (account_id, server_seq);

create table invoice_series (STD, plant_id uuid not null, fy text not null,         -- '2627'
  kind text not null,                                               -- gst|non_gst
  prefix text not null,                                             -- 'A1/' | 'A1-N/' (legacy 'A1N/' kept); number = prefix||fy||'/'||seq
  next_no int not null default 1, unique (plant_id, fy, kind));

create table invoices (STD, plant_id uuid not null, party_id uuid not null,
  kind text not null,                                               -- tax_invoice|non_gst_bill (printed 'not a tax invoice')
  invoice_no text, invoice_date date not null, period_from date, period_to date, place_of_supply char(2),
  taxable_paise bigint not null, cgst_paise bigint not null, sgst_paise bigint not null,
  igst_paise bigint not null, total_paise bigint not null,
  status text not null default 'issued',                            -- issued|cancelled
  cancelled_at timestamptz, cancelled_reason text, pdf_attachment_id uuid);
create unique index invoices_no on invoices (account_id, invoice_no);         -- never reused
create index on invoices (account_id, party_id, invoice_date);

create table invoice_lines (STD, invoice_id uuid not null references invoices(id), trip_id uuid not null,
  trip_item_id uuid,                                                -- null for freight/royalty lines
  line_kind text not null default 'material',                       -- material|freight|royalty
  description text not null, hsn text, qty_milli bigint, unit unit_code, rate_paise bigint,
  taxable_paise bigint not null, gst_bp int not null,
  cgst_paise bigint not null, sgst_paise bigint not null, igst_paise bigint not null,
  check ((line_kind = 'material') = (trip_item_id is not null)));
create index on invoice_lines (invoice_id);
-- billing lock at DB level
create unique index il_item on invoice_lines (trip_item_id) where line_kind='material' and deleted_at is null;
create unique index il_freight on invoice_lines (trip_id) where line_kind='freight' and deleted_at is null;
create unique index il_royalty on invoice_lines (trip_id) where line_kind='royalty' and deleted_at is null;
```
Credit/debit notes (Phase 1.5): `invoices.kind in ('credit_note','debit_note')` + `ref_invoice_id`; no new table.

## §9 Boulder, stock, royalty
```sql
create table boulder_entries (STD, plant_id uuid not null, supplier_id uuid,        -- null = own quarry
  vehicle_id uuid, vehicle_reg text not null, billing text not null,                -- per_ton|per_trip
  batch_id uuid,                                                    -- bulk entry = N rows sharing batch_id
  tons_milli bigint,                                                -- weighed, or vehicle.boulder_tons_per_trip; null if unknown
  rate_paise bigint not null default 0, amount_paise bigint not null default 0, slip_no text,
  photo_attachment_id uuid, business_date date not null, device_at timestamptz, server_at timestamptz,
  -- migration 0012 (boulder intake): all nullable or defaulted so the previous APK keeps syncing
  transporter_id uuid, transport_paise bigint not null default 0,
  gross_kg int, tare_kg int, net_kg int,                            -- weighed: tons_milli = net_kg
  rate_id uuid, pricing_source text not null default 'device',      -- device|server|rate_missing
  paid_now_paise bigint not null default 0,                         -- snapshot; the payments row posts
  entry_no text, series_id uuid, device_id uuid, clock_drift boolean not null default false,
  status text not null default 'active', cancelled_reason text, cancelled_at timestamptz);
create index on boulder_entries (account_id, plant_id, business_date);
create unique index boulder_entry_no on boulder_entries (account_id, entry_no) where entry_no is not null;
-- boulder_weights_chk: (gross is null) = (tare is null); gross > tare >= 0; net = gross - tare
-- boulder_amounts_chk: paid_now_paise >= 0 and transport_paise >= 0
-- boulder_paid_now_chk: paid_now_paise = 0 or supplier_id is not null (own quarry pays nobody)

create table boulder_rates (STD, plant_id uuid,                     -- null = every plant
  supplier_id uuid not null, billing text not null,                 -- per_ton|per_trip
  rate_paise bigint not null, transport_paise bigint not null default 0, effective_from date not null);
-- checks: rate_paise >= 0, transport_paise >= 0, billing in (per_ton, per_trip)
create unique index boulder_rates_key on boulder_rates
  (account_id, coalesce(plant_id, '00000000-0000-0000-0000-000000000000'), supplier_id, billing, effective_from)
  where deleted_at is null;
-- RLS tenant_isolation, stamp_row trigger and (account_id, server_seq) index as every synced table.
-- Also in 0012: payments.boulder_entry_id uuid (partial index where not null);
-- challan_series.kind text not null default 'dispatch' (dispatch|boulder_in), unique index now
-- (plant_id, kind, gst, royalty) where deleted_at is null; plant_settings.boulder_slip_print boolean not null default false.

-- Slice 2 (migration 0013): the diesel log. Both tables have RLS tenant_isolation, the stamp_row trigger
-- and an (account_id, server_seq) index; fuel_entries is purgeable from the recycle bin.
create table machinery (STD, plant_id uuid,                         -- null = every plant
  name text not null, category text not null,                       -- excavator|loader|dg_set|other
  active boolean not null default true);                            -- archived machines keep showing on old entries
create unique index machinery_name on machinery
  (account_id, coalesce(plant_id, '00000000-0000-0000-0000-000000000000'), lower(name)) where deleted_at is null;

create table fuel_entries (STD, plant_id uuid not null,
  vehicle_id uuid, vehicle_reg text,                                -- a truck: the typed plate becomes a hired vehicle
  machinery_id uuid,                                                -- or a machine
  driver_name text, litres_milli bigint not null,
  amount_paise bigint, pay_method text,                             -- cash|upi|credit; both null = own diesel
  supplier_id uuid,                                                 -- the pump (a supplier party); required for credit
  odometer_km int, hour_meter_tenth int, meter_changed boolean not null default false,
  pump_slip_no text, photo_attachment_id uuid,
  status text not null default 'active', cancelled_reason text, cancelled_at timestamptz,
  business_date date not null, device_at timestamptz, server_at timestamptz, clock_drift boolean not null default false);
-- fuel_entries_litres_chk litres_milli > 0
-- fuel_entries_one_target_chk (vehicle_id is not null) <> (machinery_id is not null)
-- fuel_entries_odometer_truck_chk odometer_km is null or vehicle_id is not null
-- fuel_entries_hours_machine_chk hour_meter_tenth is null or machinery_id is not null
-- fuel_entries_odometer_chk / fuel_entries_hours_chk  readings >= 0
-- fuel_entries_pay_method_chk pay_method is null or in (cash, upi, credit)
-- fuel_entries_paid_how_chk (pay_method is null) = (amount_paise is null)
-- fuel_entries_amount_chk amount_paise is null or > 0
-- fuel_entries_credit_pump_chk pay_method is distinct from 'credit' or supplier_id is not null
-- indexes: (account_id, plant_id, business_date), partial (account_id, vehicle_id|machinery_id, business_date), (account_id, server_seq)
-- Also in 0013: attachments.owner_type, cash_postings.source_type and party_postings.source_type accept 'fuel';
-- plant_settings.photo_required accepts a `fuel` key; purge_records may purge fuel_entries.

create table production_entries (STD, plant_id uuid not null, material_id uuid not null, shift text,   -- Phase 1.5
  qty_milli bigint not null, unit unit_code not null, business_date date not null);

create table stock_adjustments (STD, plant_id uuid not null, material_id uuid not null,
  delta_brass_milli bigint not null, reason text not null, business_date date not null);

create table stock_postings (id uuid primary key, account_id uuid not null, plant_id uuid not null,   -- derived
  material_id uuid not null,
  source_type text not null,                                        -- opening|produced_est|produced|sold|adjustment
  source_id uuid not null, business_date date not null, delta_brass_milli bigint not null, server_seq bigint not null,
  deleted_at timestamptz);                                          -- retired on re-derive (0007)
create index on stock_postings (account_id, plant_id, material_id, business_date);
create index on stock_postings (source_type, source_id);

create table royalty_purchases (STD, plant_id uuid not null, material_id uuid, brass_milli bigint not null,
  amount_paise bigint not null, reference text, receipt_attachment_id uuid, business_date date not null);
create index on royalty_purchases (account_id, plant_id, business_date);

create table royalty_passes (STD, plant_id uuid not null, pass_no text not null,
  pass_type text not null default 'tp',                             -- tp|zrtp
  party_id uuid, vehicle_reg text, brass_milli bigint not null, issued_at timestamptz,
  capture_method text not null,                                     -- qr|ocr|typed
  raw_qr text, photo_attachment_id uuid);
create unique index royalty_pass_no on royalty_passes (account_id, pass_no) where deleted_at is null;
create index on royalty_passes (account_id, plant_id, issued_at);
```
- Produced estimate: per boulder entry, post `produced_est` for every material with `yield_bp`: `tons × yield ÷ material tons_per_brass`. No yield ⇒ stock moves only via opening/adjustments/sales; low-stock alert hidden for that material. Unknown tons ⇒ skipped.
- Royalty balance = Σ `royalty_purchases.brass_milli` − Σ `royalty_passes.brass_milli` per plant. Trips Without Pass = trips in a `per_trip` plant with `royalty_pass_id` null.

## §10 System tables
```sql
create table attachments (STD, plant_id uuid,
  owner_type text not null,                                         -- trip|expense|payment|boulder|pass|slip|invoice|export
  owner_id uuid not null, kind text not null,
  storage_key text not null,                                        -- '<account>/<yyyy>/<mm>/<id>.jpg' under /srv/files
  bytes int, mime text, status text not null default 'pending',     -- pending|uploaded|failed
  uploaded_at timestamptz);
create index on attachments (owner_type, owner_id);

create table audit_log (id uuid primary key, account_id uuid not null, entity text not null, entity_id uuid not null,
  action text not null, actor_user_id uuid, device_id uuid, trace_id uuid,
  at timestamptz not null default now(), old jsonb, new jsonb, flags text[]);       -- app role: INSERT+SELECT only
create index on audit_log (account_id, entity, entity_id);
create index on audit_log (account_id, at desc);
create index on audit_log (trace_id) where trace_id is not null;

create table purge_events (id uuid primary key, account_id uuid not null, purged_by uuid not null,
  purged_at timestamptz not null default now(), record_count int not null, entity_counts jsonb not null);

create table sync_ops (op_id uuid primary key, account_id uuid not null, device_id uuid not null,
  entity text not null, entity_id uuid not null,
  result text not null,                                             -- applied|duplicate|rejected
  reject_code text, trace_id uuid,
  canonical_id uuid,                                                -- duplicate_key: the existing row's id
  received_at timestamptz not null default now());
create index on sync_ops (trace_id) where trace_id is not null;

create table entity_aliases (account_id uuid not null, entity text not null, from_id uuid not null, to_id uuid not null,
  created_at timestamptz not null default now(), primary key (account_id, entity, from_id));

create table tombstones (account_id uuid not null, entity text not null, entity_id uuid not null,
  server_seq bigint not null, primary key (account_id, entity, entity_id));        -- account-wide purges only
create index on tombstones (account_id, server_seq);

create table purge_cleanup (id uuid primary key, account_id uuid not null,   -- outbox, written inside purge_records (0007)
  kind text not null,                                               -- file (storage_key) | support_case (case_no)
  target text not null, created_at timestamptz not null default now(),
  attempts int not null default 0, last_error text, done_at timestamptz);
create index purge_cleanup_pending on purge_cleanup (account_id, created_at) where done_at is null;   -- RLS tenant_isolation

create table ocr_results (id uuid primary key, account_id uuid not null, attachment_id uuid not null,
  kind text not null, status text not null, fields jsonb, model text, cost_micro_usd int, latency_ms int,
  server_seq bigint not null, created_at timestamptz not null default now());
create index on ocr_results (account_id, server_seq);

create table export_jobs (id uuid primary key, account_id uuid not null, requested_by uuid not null,
  report text not null, params jsonb not null, status text not null, attachment_id uuid,
  created_at timestamptz not null default now());

create sequence server_seq;
create function set_server_seq() returns trigger language plpgsql as $$
begin
  perform pg_advisory_xact_lock(hashtextextended(new.account_id::text, 0));
  new.server_seq := nextval('server_seq');
  return new;
end $$;
-- BEFORE INSERT OR UPDATE on every synced and derived table
revoke update, delete on audit_log from app_user;
create function purge_records(p_account uuid, p_entity text, p_ids uuid[], p_actor uuid)
  returns int language plpgsql security definer as $$ /* see logging-security.md §Purge */ $$;
```
Implementation note: the implemented trigger is `stamp_row()` (also bumps `version`/`updated_at` on UPDATE); same lock + sequence semantics as `set_server_seq`. `server_seq` has per-account gaps; guarantee is order, not continuity. Every writer (sync, REST, worker, purge fn) goes through trigger tables, so all take the account lock; different accounts never wait.

Added beyond Tech Doc (already built): `party_opening_dues`, `server_challan_counters` (WEB/SRV series), `auth_*` prefix, DB check forbidding device codes `WEB`/`SRV`.

Diagnostics tables (`diag_logs`, `diag_device_state`, `diag_error_summary`, `support_cases`, `support_case_logs`, `support_access_log`): see `logging-security.md`.
