/** Immutable SQLite migration shipped with the client. */
export const initialMigration = `
CREATE TABLE plants (
  id TEXT PRIMARY KEY NOT NULL,
  account_id TEXT,
  version INTEGER,
  server_seq INTEGER,
  created_by TEXT,
  created_at TEXT,
  updated_by TEXT,
  updated_at TEXT,
  deleted_at TEXT,
  deleted_by TEXT,
  name TEXT,
  code TEXT,
  address TEXT,
  gstin TEXT,
  state_code TEXT,
  mode TEXT
);

CREATE TABLE plant_settings (
  plant_id TEXT PRIMARY KEY NOT NULL,
  account_id TEXT,
  default_unit TEXT,
  gst_enabled INTEGER,
  default_gst_bp INTEGER,
  royalty_mode TEXT,
  royalty_as_bill_line INTEGER,
  photo_required TEXT,
  signed_slip_tracking INTEGER,
  rejected_load_tracking INTEGER,
  boulder_intake INTEGER,
  oversell TEXT,
  day_close_roles TEXT,
  challan_lang TEXT,
  paper TEXT,
  copies INTEGER,
  print_amounts INTEGER,
  low_royalty_alert_milli INTEGER,
  version INTEGER,
  server_seq INTEGER,
  updated_by TEXT,
  updated_at TEXT
);

CREATE TABLE memberships (
  id TEXT PRIMARY KEY NOT NULL,
  account_id TEXT,
  version INTEGER,
  server_seq INTEGER,
  created_by TEXT,
  created_at TEXT,
  updated_by TEXT,
  updated_at TEXT,
  deleted_at TEXT,
  deleted_by TEXT,
  user_id TEXT,
  role TEXT,
  plant_ids TEXT,
  hide_money INTEGER,
  history_days INTEGER,
  permissions TEXT,
  active INTEGER
);

CREATE TABLE materials (
  id TEXT PRIMARY KEY NOT NULL,
  account_id TEXT,
  version INTEGER,
  server_seq INTEGER,
  created_by TEXT,
  created_at TEXT,
  updated_by TEXT,
  updated_at TEXT,
  deleted_at TEXT,
  deleted_by TEXT,
  plant_id TEXT,
  name_mr TEXT,
  name_en TEXT,
  sell_unit TEXT,
  tons_per_brass_milli INTEGER,
  default_rate_paise INTEGER,
  hsn TEXT,
  gst_bp INTEGER,
  royalty_rate_paise INTEGER,
  yield_bp INTEGER,
  opening_stock_milli INTEGER,
  low_stock_milli INTEGER,
  active INTEGER
);

CREATE TABLE parties (
  id TEXT PRIMARY KEY NOT NULL,
  account_id TEXT,
  version INTEGER,
  server_seq INTEGER,
  created_by TEXT,
  created_at TEXT,
  updated_by TEXT,
  updated_at TEXT,
  deleted_at TEXT,
  deleted_by TEXT,
  type TEXT,
  name TEXT,
  phone TEXT,
  gstin TEXT,
  address TEXT,
  state_code TEXT,
  gst_enabled INTEGER,
  credit_limit_paise INTEGER,
  credit_days INTEGER,
  credit_policy TEXT,
  credit_state TEXT,
  active INTEGER
);

CREATE TABLE party_sites (
  id TEXT PRIMARY KEY NOT NULL,
  account_id TEXT,
  version INTEGER,
  server_seq INTEGER,
  created_by TEXT,
  created_at TEXT,
  updated_by TEXT,
  updated_at TEXT,
  deleted_at TEXT,
  deleted_by TEXT,
  party_id TEXT,
  name TEXT,
  contact_name TEXT,
  contact_phone TEXT,
  distance_km_x10 INTEGER,
  active INTEGER
);

CREATE TABLE party_opening_dues (
  id TEXT PRIMARY KEY NOT NULL,
  account_id TEXT,
  version INTEGER,
  server_seq INTEGER,
  created_by TEXT,
  created_at TEXT,
  updated_by TEXT,
  updated_at TEXT,
  deleted_at TEXT,
  deleted_by TEXT,
  party_id TEXT,
  plant_id TEXT,
  due_date TEXT,
  amount_paise INTEGER,
  note TEXT
);

CREATE TABLE rates (
  id TEXT PRIMARY KEY NOT NULL,
  account_id TEXT,
  version INTEGER,
  server_seq INTEGER,
  created_by TEXT,
  created_at TEXT,
  updated_by TEXT,
  updated_at TEXT,
  deleted_at TEXT,
  deleted_by TEXT,
  plant_id TEXT,
  material_id TEXT,
  party_id TEXT,
  site_id TEXT,
  type TEXT,
  rate_paise INTEGER,
  freight_rate_paise INTEGER,
  effective_from TEXT
);

CREATE TABLE freight_rates (
  id TEXT PRIMARY KEY NOT NULL,
  account_id TEXT,
  version INTEGER,
  server_seq INTEGER,
  created_by TEXT,
  created_at TEXT,
  updated_by TEXT,
  updated_at TEXT,
  deleted_at TEXT,
  deleted_by TEXT,
  transporter_id TEXT,
  basis TEXT,
  unit TEXT,
  amount_paise INTEGER,
  effective_from TEXT
);

CREATE TABLE vehicles (
  id TEXT PRIMARY KEY NOT NULL,
  account_id TEXT,
  version INTEGER,
  server_seq INTEGER,
  created_by TEXT,
  created_at TEXT,
  updated_by TEXT,
  updated_at TEXT,
  deleted_at TEXT,
  deleted_by TEXT,
  reg_no TEXT,
  owner_type TEXT,
  owner_party_id TEXT,
  capacity_brass_milli INTEGER,
  capacity_ton_milli INTEGER,
  tare_kg INTEGER,
  boulder_tons_per_trip_milli INTEGER,
  puc_until TEXT,
  tax_until TEXT,
  insurance_until TEXT,
  fitness_until TEXT,
  gps_until TEXT
);

CREATE TABLE royalty_passes (
  id TEXT PRIMARY KEY NOT NULL,
  account_id TEXT,
  version INTEGER,
  server_seq INTEGER,
  created_by TEXT,
  created_at TEXT,
  updated_by TEXT,
  updated_at TEXT,
  deleted_at TEXT,
  deleted_by TEXT,
  plant_id TEXT,
  pass_no TEXT,
  pass_type TEXT,
  party_id TEXT,
  vehicle_reg TEXT,
  brass_milli INTEGER,
  issued_at TEXT,
  capture_method TEXT,
  raw_qr TEXT,
  photo_attachment_id TEXT
);

CREATE TABLE challan_series (
  id TEXT PRIMARY KEY NOT NULL,
  account_id TEXT,
  version INTEGER,
  server_seq INTEGER,
  created_by TEXT,
  created_at TEXT,
  updated_by TEXT,
  updated_at TEXT,
  deleted_at TEXT,
  deleted_by TEXT,
  plant_id TEXT,
  gst INTEGER,
  royalty INTEGER,
  prefix TEXT
);

CREATE TABLE device_number_blocks (
  id TEXT PRIMARY KEY NOT NULL,
  account_id TEXT,
  version INTEGER,
  server_seq INTEGER,
  created_by TEXT,
  created_at TEXT,
  updated_by TEXT,
  updated_at TEXT,
  deleted_at TEXT,
  deleted_by TEXT,
  series_id TEXT,
  device_id TEXT,
  start_no INTEGER,
  end_no INTEGER,
  next_no INTEGER,
  exhausted_at TEXT
);

CREATE INDEX device_number_blocks_series_id ON device_number_blocks (series_id);

CREATE TABLE trips (
  id TEXT PRIMARY KEY NOT NULL,
  account_id TEXT,
  version INTEGER,
  server_seq INTEGER,
  created_by TEXT,
  created_at TEXT,
  updated_by TEXT,
  updated_at TEXT,
  deleted_at TEXT,
  deleted_by TEXT,
  plant_id TEXT,
  device_id TEXT,
  series_id TEXT,
  challan_no TEXT,
  business_date TEXT,
  device_at TEXT,
  server_at TEXT,
  clock_drift INTEGER,
  status TEXT,
  vehicle_id TEXT,
  vehicle_reg TEXT,
  party_id TEXT,
  party_name TEXT,
  site_id TEXT,
  site_name TEXT,
  gross_kg INTEGER,
  tare_kg INTEGER,
  net_kg INTEGER,
  weight_source TEXT,
  freight_basis TEXT,
  freight_payee TEXT,
  transporter_id TEXT,
  freight_unit TEXT,
  freight_km_x10 INTEGER,
  freight_rate_paise INTEGER,
  freight_amount_paise INTEGER,
  freight_billed INTEGER,
  freight_gst_bp INTEGER,
  freight_cgst_paise INTEGER,
  freight_sgst_paise INTEGER,
  freight_igst_paise INTEGER,
  royalty_line_paise INTEGER,
  discount_paise INTEGER,
  taxable_paise INTEGER,
  cgst_paise INTEGER,
  sgst_paise INTEGER,
  igst_paise INTEGER,
  total_paise INTEGER,
  pricing_source TEXT,
  pay_mode TEXT,
  paid_now_paise INTEGER,
  royalty_pass_id TEXT,
  signed_at TEXT,
  signed_by TEXT,
  signed_photo_id TEXT,
  rejected_reason TEXT,
  diverted_party_id TEXT,
  diverted_site_id TEXT,
  diverted_trip_id TEXT,
  cancelled_reason TEXT,
  cancelled_at TEXT,
  invoice_id TEXT,
  reprint_count INTEGER
);

CREATE INDEX trips_business_date ON trips (business_date);

CREATE INDEX trips_series_id ON trips (series_id);

CREATE TABLE trip_items (
  id TEXT PRIMARY KEY NOT NULL,
  account_id TEXT,
  version INTEGER,
  server_seq INTEGER,
  created_by TEXT,
  created_at TEXT,
  updated_by TEXT,
  updated_at TEXT,
  deleted_at TEXT,
  deleted_by TEXT,
  trip_id TEXT,
  material_id TEXT,
  material_name TEXT,
  hsn TEXT,
  qty_milli INTEGER,
  unit TEXT,
  qty_brass_milli INTEGER,
  qty_ton_milli INTEGER,
  tons_per_brass_milli INTEGER,
  rate_id TEXT,
  rate_type TEXT,
  rate_paise INTEGER,
  gross_paise INTEGER,
  discount_paise INTEGER,
  taxable_paise INTEGER,
  gst_bp INTEGER,
  cgst_paise INTEGER,
  sgst_paise INTEGER,
  igst_paise INTEGER,
  total_paise INTEGER
);

CREATE INDEX trip_items_trip_id ON trip_items (trip_id);

CREATE TABLE payments (
  id TEXT PRIMARY KEY NOT NULL,
  account_id TEXT,
  version INTEGER,
  server_seq INTEGER,
  created_by TEXT,
  created_at TEXT,
  updated_by TEXT,
  updated_at TEXT,
  deleted_at TEXT,
  deleted_by TEXT,
  plant_id TEXT,
  party_id TEXT,
  direction TEXT,
  method TEXT,
  amount_paise INTEGER,
  trip_id TEXT,
  reference TEXT,
  proof_attachment_id TEXT,
  business_date TEXT,
  device_at TEXT,
  server_at TEXT,
  note TEXT
);

CREATE INDEX payments_business_date ON payments (business_date);

CREATE INDEX payments_trip_id ON payments (trip_id);

CREATE TABLE expenses (
  id TEXT PRIMARY KEY NOT NULL,
  account_id TEXT,
  version INTEGER,
  server_seq INTEGER,
  created_by TEXT,
  created_at TEXT,
  updated_by TEXT,
  updated_at TEXT,
  deleted_at TEXT,
  deleted_by TEXT,
  plant_id TEXT,
  category TEXT,
  method TEXT,
  amount_paise INTEGER,
  vehicle_id TEXT,
  note TEXT,
  bill_attachment_id TEXT,
  business_date TEXT,
  device_at TEXT,
  server_at TEXT
);

CREATE INDEX expenses_business_date ON expenses (business_date);

CREATE TABLE cash_transfers (
  id TEXT PRIMARY KEY NOT NULL,
  account_id TEXT,
  version INTEGER,
  server_seq INTEGER,
  created_by TEXT,
  created_at TEXT,
  updated_by TEXT,
  updated_at TEXT,
  deleted_at TEXT,
  deleted_by TEXT,
  plant_id TEXT,
  kind TEXT,
  amount_paise INTEGER,
  to_user_id TEXT,
  business_date TEXT,
  device_at TEXT,
  server_at TEXT,
  note TEXT
);

CREATE INDEX cash_transfers_business_date ON cash_transfers (business_date);

CREATE TABLE day_closings (
  id TEXT PRIMARY KEY NOT NULL,
  account_id TEXT,
  version INTEGER,
  server_seq INTEGER,
  created_by TEXT,
  created_at TEXT,
  updated_by TEXT,
  updated_at TEXT,
  deleted_at TEXT,
  deleted_by TEXT,
  plant_id TEXT,
  business_date TEXT,
  expected_cash_paise INTEGER,
  counted_cash_paise INTEGER,
  difference_paise INTEGER,
  difference_reason TEXT,
  closed_by TEXT,
  closed_server_at TEXT,
  reopened_at TEXT,
  reopened_by TEXT
);

CREATE INDEX day_closings_business_date ON day_closings (business_date);

CREATE TABLE boulder_entries (
  id TEXT PRIMARY KEY NOT NULL,
  account_id TEXT,
  version INTEGER,
  server_seq INTEGER,
  created_by TEXT,
  created_at TEXT,
  updated_by TEXT,
  updated_at TEXT,
  deleted_at TEXT,
  deleted_by TEXT,
  plant_id TEXT,
  supplier_id TEXT,
  vehicle_id TEXT,
  vehicle_reg TEXT,
  billing TEXT,
  batch_id TEXT,
  tons_milli INTEGER,
  rate_paise INTEGER,
  amount_paise INTEGER,
  slip_no TEXT,
  photo_attachment_id TEXT,
  business_date TEXT,
  device_at TEXT,
  server_at TEXT
);

CREATE INDEX boulder_entries_business_date ON boulder_entries (business_date);

CREATE TABLE royalty_purchases (
  id TEXT PRIMARY KEY NOT NULL,
  account_id TEXT,
  version INTEGER,
  server_seq INTEGER,
  created_by TEXT,
  created_at TEXT,
  updated_by TEXT,
  updated_at TEXT,
  deleted_at TEXT,
  deleted_by TEXT,
  plant_id TEXT,
  material_id TEXT,
  brass_milli INTEGER,
  amount_paise INTEGER,
  reference TEXT,
  receipt_attachment_id TEXT,
  business_date TEXT
);

CREATE INDEX royalty_purchases_business_date ON royalty_purchases (business_date);

CREATE TABLE stock_adjustments (
  id TEXT PRIMARY KEY NOT NULL,
  account_id TEXT,
  version INTEGER,
  server_seq INTEGER,
  created_by TEXT,
  created_at TEXT,
  updated_by TEXT,
  updated_at TEXT,
  deleted_at TEXT,
  deleted_by TEXT,
  plant_id TEXT,
  material_id TEXT,
  delta_brass_milli INTEGER,
  reason TEXT,
  business_date TEXT
);

CREATE INDEX stock_adjustments_business_date ON stock_adjustments (business_date);

CREATE TABLE party_postings (
  id TEXT PRIMARY KEY NOT NULL,
  account_id TEXT,
  plant_id TEXT,
  party_id TEXT,
  source_type TEXT,
  source_id TEXT,
  business_date TEXT,
  debit_paise INTEGER,
  credit_paise INTEGER,
  server_seq INTEGER,
  deleted_at TEXT
);

CREATE INDEX party_postings_business_date ON party_postings (business_date);

CREATE TABLE cash_postings (
  id TEXT PRIMARY KEY NOT NULL,
  account_id TEXT,
  plant_id TEXT,
  source_type TEXT,
  source_id TEXT,
  business_date TEXT,
  amount_paise INTEGER,
  server_seq INTEGER,
  deleted_at TEXT
);

CREATE INDEX cash_postings_business_date ON cash_postings (business_date);

CREATE TABLE stock_postings (
  id TEXT PRIMARY KEY NOT NULL,
  account_id TEXT,
  plant_id TEXT,
  material_id TEXT,
  source_type TEXT,
  source_id TEXT,
  business_date TEXT,
  delta_brass_milli INTEGER,
  server_seq INTEGER,
  deleted_at TEXT
);

CREATE INDEX stock_postings_business_date ON stock_postings (business_date);

CREATE TABLE invoices (
  id TEXT PRIMARY KEY NOT NULL,
  account_id TEXT,
  version INTEGER,
  server_seq INTEGER,
  created_by TEXT,
  created_at TEXT,
  updated_by TEXT,
  updated_at TEXT,
  deleted_at TEXT,
  deleted_by TEXT,
  plant_id TEXT,
  party_id TEXT,
  kind TEXT,
  invoice_no TEXT,
  invoice_date TEXT,
  period_from TEXT,
  period_to TEXT,
  place_of_supply TEXT,
  taxable_paise INTEGER,
  cgst_paise INTEGER,
  sgst_paise INTEGER,
  igst_paise INTEGER,
  total_paise INTEGER,
  status TEXT,
  cancelled_at TEXT,
  cancelled_reason TEXT,
  pdf_attachment_id TEXT
);

CREATE TABLE invoice_lines (
  id TEXT PRIMARY KEY NOT NULL,
  account_id TEXT,
  version INTEGER,
  server_seq INTEGER,
  created_by TEXT,
  created_at TEXT,
  updated_by TEXT,
  updated_at TEXT,
  deleted_at TEXT,
  deleted_by TEXT,
  invoice_id TEXT,
  trip_id TEXT,
  trip_item_id TEXT,
  line_kind TEXT,
  description TEXT,
  hsn TEXT,
  qty_milli INTEGER,
  unit TEXT,
  rate_paise INTEGER,
  taxable_paise INTEGER,
  gst_bp INTEGER,
  cgst_paise INTEGER,
  sgst_paise INTEGER,
  igst_paise INTEGER
);

CREATE INDEX invoice_lines_trip_id ON invoice_lines (trip_id);

CREATE TABLE attachments (
  id TEXT PRIMARY KEY NOT NULL,
  account_id TEXT,
  version INTEGER,
  server_seq INTEGER,
  created_by TEXT,
  created_at TEXT,
  updated_by TEXT,
  updated_at TEXT,
  deleted_at TEXT,
  deleted_by TEXT,
  plant_id TEXT,
  owner_type TEXT,
  owner_id TEXT,
  kind TEXT,
  storage_key TEXT,
  bytes INTEGER,
  mime TEXT,
  status TEXT,
  uploaded_at TEXT
);

CREATE INDEX attachments_owner_id ON attachments (owner_id);

CREATE TABLE outbox (
  sequence INTEGER PRIMARY KEY AUTOINCREMENT,
  op_id TEXT NOT NULL UNIQUE,
  entity TEXT NOT NULL,
  entity_id TEXT NOT NULL,
  action TEXT NOT NULL CHECK (action IN ('upsert', 'delete', 'restore')),
  payload TEXT NOT NULL,
  optimistic_row TEXT,
  base_version INTEGER,
  device_at TEXT,
  trace_id TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0,
  state TEXT NOT NULL DEFAULT 'pending' CHECK (state IN ('pending', 'sent'))
);
CREATE INDEX outbox_state ON outbox (state, sequence);
CREATE INDEX outbox_row ON outbox (entity, entity_id, sequence);
CREATE TABLE sync_state (key TEXT PRIMARY KEY NOT NULL, value TEXT NOT NULL);
CREATE TABLE entity_aliases (
  entity TEXT NOT NULL,
  from_id TEXT NOT NULL,
  to_id TEXT NOT NULL,
  PRIMARY KEY (entity, from_id)
);
CREATE TABLE local_number_blocks (
  id TEXT PRIMARY KEY NOT NULL,
  series_id TEXT NOT NULL,
  prefix TEXT NOT NULL,
  start_no INTEGER NOT NULL,
  end_no INTEGER NOT NULL,
  next_no INTEGER NOT NULL,
  CHECK (start_no <= end_no AND next_no BETWEEN start_no AND end_no + 1)
);
CREATE INDEX local_number_blocks_series ON local_number_blocks (series_id, start_no);
CREATE TABLE photo_queue (
  id TEXT PRIMARY KEY NOT NULL,
  owner_type TEXT NOT NULL,
  owner_id TEXT NOT NULL,
  plant_id TEXT NOT NULL,
  kind TEXT NOT NULL,
  local_path TEXT NOT NULL,
  bytes INTEGER NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0,
  next_attempt_at INTEGER NOT NULL,
  trace_id TEXT NOT NULL
);
CREATE INDEX photo_queue_due ON photo_queue (next_attempt_at, id);
CREATE TABLE file_cleanup (attachment_id TEXT PRIMARY KEY NOT NULL, local_path TEXT);
CREATE TABLE cached_files (attachment_id TEXT PRIMARY KEY NOT NULL, local_path TEXT NOT NULL);
CREATE TABLE diag_events (
  device_seq INTEGER PRIMARY KEY AUTOINCREMENT,
  captured_at INTEGER NOT NULL,
  body TEXT NOT NULL,
  bytes INTEGER NOT NULL
);
CREATE INDEX diag_events_captured ON diag_events (captured_at);
CREATE TABLE diag_event_entities (
  event_id INTEGER NOT NULL REFERENCES diag_events (device_seq) ON DELETE CASCADE,
  entity_id TEXT NOT NULL,
  PRIMARY KEY (event_id, entity_id)
);
CREATE INDEX diag_event_entities_entity ON diag_event_entities (entity_id);
`;

/** Boulder intake & slips (Fuel & Boulder spec v1.5, Slice 1): columns are appended so v1 installs upgrade in place. */
export const boulderIntakeMigration = `
ALTER TABLE boulder_entries ADD COLUMN transporter_id TEXT;
ALTER TABLE boulder_entries ADD COLUMN transport_paise INTEGER;
ALTER TABLE boulder_entries ADD COLUMN gross_kg INTEGER;
ALTER TABLE boulder_entries ADD COLUMN tare_kg INTEGER;
ALTER TABLE boulder_entries ADD COLUMN net_kg INTEGER;
ALTER TABLE boulder_entries ADD COLUMN rate_id TEXT;
ALTER TABLE boulder_entries ADD COLUMN pricing_source TEXT;
ALTER TABLE boulder_entries ADD COLUMN paid_now_paise INTEGER;
ALTER TABLE boulder_entries ADD COLUMN entry_no TEXT;
ALTER TABLE boulder_entries ADD COLUMN series_id TEXT;
ALTER TABLE boulder_entries ADD COLUMN device_id TEXT;
ALTER TABLE boulder_entries ADD COLUMN clock_drift INTEGER;
ALTER TABLE boulder_entries ADD COLUMN status TEXT;
ALTER TABLE boulder_entries ADD COLUMN cancelled_reason TEXT;
ALTER TABLE boulder_entries ADD COLUMN cancelled_at TEXT;
ALTER TABLE payments ADD COLUMN boulder_entry_id TEXT;
ALTER TABLE challan_series ADD COLUMN kind TEXT;
ALTER TABLE plant_settings ADD COLUMN boulder_slip_print INTEGER;
CREATE TABLE boulder_rates (
  id TEXT PRIMARY KEY NOT NULL,
  account_id TEXT,
  version INTEGER,
  server_seq INTEGER,
  created_by TEXT,
  created_at TEXT,
  updated_by TEXT,
  updated_at TEXT,
  deleted_at TEXT,
  deleted_by TEXT,
  plant_id TEXT,
  supplier_id TEXT,
  billing TEXT,
  rate_paise INTEGER,
  transport_paise INTEGER,
  effective_from TEXT
);
CREATE INDEX boulder_rates_supplier ON boulder_rates (supplier_id, effective_from);
CREATE INDEX boulder_entries_entry_no ON boulder_entries (entry_no);
CREATE INDEX payments_boulder_entry_id ON payments (boulder_entry_id);
`;

/** Diesel log (Fuel & Boulder spec v1.5, Slice 2): two new tables, so v1 and v2 installs upgrade in place. */
export const fuelDieselMigration = `
CREATE TABLE machinery (
  id TEXT PRIMARY KEY NOT NULL,
  account_id TEXT,
  version INTEGER,
  server_seq INTEGER,
  created_by TEXT,
  created_at TEXT,
  updated_by TEXT,
  updated_at TEXT,
  deleted_at TEXT,
  deleted_by TEXT,
  plant_id TEXT,
  name TEXT,
  category TEXT,
  active INTEGER
);
CREATE INDEX machinery_plant ON machinery (plant_id);
CREATE TABLE fuel_entries (
  id TEXT PRIMARY KEY NOT NULL,
  account_id TEXT,
  version INTEGER,
  server_seq INTEGER,
  created_by TEXT,
  created_at TEXT,
  updated_by TEXT,
  updated_at TEXT,
  deleted_at TEXT,
  deleted_by TEXT,
  plant_id TEXT,
  vehicle_id TEXT,
  vehicle_reg TEXT,
  machinery_id TEXT,
  driver_name TEXT,
  litres_milli INTEGER,
  amount_paise INTEGER,
  pay_method TEXT,
  supplier_id TEXT,
  odometer_km INTEGER,
  hour_meter_tenth INTEGER,
  meter_changed INTEGER,
  pump_slip_no TEXT,
  photo_attachment_id TEXT,
  status TEXT,
  cancelled_reason TEXT,
  cancelled_at TEXT,
  business_date TEXT,
  device_at TEXT,
  server_at TEXT,
  clock_drift INTEGER
);
CREATE INDEX fuel_entries_business_date ON fuel_entries (business_date);
CREATE INDEX fuel_entries_vehicle ON fuel_entries (vehicle_id, business_date);
CREATE INDEX fuel_entries_machinery ON fuel_entries (machinery_id, business_date);
`;

/**
 * v4: entries the server turned down are kept here instead of being deleted, so nothing typed on
 * the phone is lost; the operator retries or discards each one.
 */
export const rejectedOpsMigration = `
CREATE TABLE rejected_ops (
  op_id TEXT PRIMARY KEY NOT NULL,
  entity TEXT NOT NULL,
  entity_id TEXT NOT NULL,
  action TEXT NOT NULL CHECK (action IN ('upsert', 'delete', 'restore')),
  payload TEXT NOT NULL,
  optimistic_row TEXT,
  base_version INTEGER,
  device_at TEXT,
  trace_id TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  code TEXT NOT NULL,
  rejected_at INTEGER NOT NULL
);
CREATE INDEX rejected_ops_created ON rejected_ops (created_at);
`;
