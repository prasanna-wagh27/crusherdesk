CREATE TABLE "fuel_entries" (
	"id" uuid PRIMARY KEY NOT NULL,
	"account_id" uuid NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"server_seq" bigint DEFAULT 0 NOT NULL,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone,
	"deleted_by" uuid,
	"plant_id" uuid NOT NULL,
	"vehicle_id" uuid,
	"vehicle_reg" text,
	"machinery_id" uuid,
	"driver_name" text,
	"litres_milli" bigint NOT NULL,
	"amount_paise" bigint,
	"pay_method" text,
	"supplier_id" uuid,
	"odometer_km" integer,
	"hour_meter_tenth" integer,
	"meter_changed" boolean DEFAULT false NOT NULL,
	"pump_slip_no" text,
	"photo_attachment_id" uuid,
	"status" text DEFAULT 'active' NOT NULL,
	"cancelled_reason" text,
	"cancelled_at" timestamp with time zone,
	"business_date" date NOT NULL,
	"device_at" timestamp with time zone,
	"server_at" timestamp with time zone,
	"clock_drift" boolean DEFAULT false NOT NULL,
	CONSTRAINT "fuel_entries_litres_chk" CHECK (litres_milli > 0),
	CONSTRAINT "fuel_entries_one_target_chk" CHECK ((vehicle_id is not null) <> (machinery_id is not null)),
	CONSTRAINT "fuel_entries_odometer_truck_chk" CHECK (odometer_km is null or vehicle_id is not null),
	CONSTRAINT "fuel_entries_hours_machine_chk" CHECK (hour_meter_tenth is null or machinery_id is not null),
	CONSTRAINT "fuel_entries_odometer_chk" CHECK (odometer_km is null or odometer_km >= 0),
	CONSTRAINT "fuel_entries_hours_chk" CHECK (hour_meter_tenth is null or hour_meter_tenth >= 0),
	CONSTRAINT "fuel_entries_pay_method_chk" CHECK (pay_method is null or pay_method in ('cash','upi','credit')),
	CONSTRAINT "fuel_entries_paid_how_chk" CHECK ((pay_method is null) = (amount_paise is null)),
	CONSTRAINT "fuel_entries_amount_chk" CHECK (amount_paise is null or amount_paise > 0),
	CONSTRAINT "fuel_entries_credit_pump_chk" CHECK (pay_method is distinct from 'credit' or supplier_id is not null)
);
--> statement-breakpoint
CREATE TABLE "machinery" (
	"id" uuid PRIMARY KEY NOT NULL,
	"account_id" uuid NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"server_seq" bigint DEFAULT 0 NOT NULL,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone,
	"deleted_by" uuid,
	"plant_id" uuid,
	"name" text NOT NULL,
	"category" text NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	CONSTRAINT "machinery_category_chk" CHECK (category in ('excavator', 'loader', 'dg_set', 'other'))
);
--> statement-breakpoint
CREATE INDEX "fuel_entries_plant_date" ON "fuel_entries" USING btree ("account_id","plant_id","business_date");--> statement-breakpoint
CREATE INDEX "fuel_entries_vehicle" ON "fuel_entries" USING btree ("account_id","vehicle_id","business_date") WHERE vehicle_id is not null;--> statement-breakpoint
CREATE INDEX "fuel_entries_machinery" ON "fuel_entries" USING btree ("account_id","machinery_id","business_date") WHERE machinery_id is not null;--> statement-breakpoint
CREATE INDEX "fuel_entries_seq" ON "fuel_entries" USING btree ("account_id","server_seq");--> statement-breakpoint
CREATE UNIQUE INDEX "machinery_name" ON "machinery" USING btree ("account_id",coalesce("plant_id", '00000000-0000-0000-0000-000000000000'::uuid),lower("name")) WHERE deleted_at is null;--> statement-breakpoint
CREATE INDEX "machinery_seq" ON "machinery" USING btree ("account_id","server_seq");

-- Hand-written, as in 0012: machinery and fuel_entries are new synced tenant tables, so they get what
-- 0001 gave the earlier ones: the server_seq trigger (it also serializes writers per account), RLS and
-- the app grants. Nothing is deleted from either (soft delete only; fuel entries are purgeable below).
CREATE TRIGGER stamp_row BEFORE INSERT OR UPDATE ON machinery
  FOR EACH ROW EXECUTE FUNCTION stamp_row('versioned');
--> statement-breakpoint
CREATE TRIGGER stamp_row BEFORE INSERT OR UPDATE ON fuel_entries
  FOR EACH ROW EXECUTE FUNCTION stamp_row('versioned');
--> statement-breakpoint
ALTER TABLE machinery ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE fuel_entries ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation ON machinery
  USING (account_id = current_account_id()) WITH CHECK (account_id = current_account_id());
--> statement-breakpoint
CREATE POLICY tenant_isolation ON fuel_entries
  USING (account_id = current_account_id()) WITH CHECK (account_id = current_account_id());
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON machinery, fuel_entries TO app_user;
--> statement-breakpoint

-- purge_records(), as in 0007, with fuel_entries added to the purgeable records (the owner's Recycle
-- Bin hard delete). Everything else is unchanged; the existing grants on the function carry over.
CREATE OR REPLACE FUNCTION purge_records(p_account uuid, p_entity text, p_ids uuid[], p_actor uuid)
  RETURNS int
  LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = public, pg_temp
  AS $$
DECLARE
  ids uuid[];
  n int;
  bad uuid[];
  event_id uuid := md5('purge:' || txid_current()::text || ':' || p_account::text)::uuid;
BEGIN
  IF p_account IS NULL OR p_actor IS NULL OR p_entity IS NULL OR coalesce(cardinality(p_ids), 0) = 0 THEN
    RAISE EXCEPTION 'validation' USING ERRCODE = 'CD002';
  END IF;
  SELECT array_agg(DISTINCT i) INTO ids FROM unnest(p_ids) AS i;
  IF cardinality(ids) > 500 THEN RAISE EXCEPTION 'validation' USING ERRCODE = 'CD002', DETAIL = 'too_many'; END IF;
  IF p_entity NOT IN ('trips', 'payments', 'expenses', 'cash_transfers', 'boulder_entries', 'fuel_entries',
                      'stock_adjustments', 'royalty_purchases', 'royalty_passes') THEN
    RAISE EXCEPTION 'validation' USING ERRCODE = 'CD002', DETAIL = 'entity_not_purgeable';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM memberships
                 WHERE account_id = p_account AND user_id = p_actor AND role = 'owner' AND active) THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE = 'CD003';
  END IF;

  EXECUTE format('SELECT count(*) FROM %I WHERE account_id = $1 AND id = ANY($2) AND deleted_at IS NOT NULL', p_entity)
    INTO n USING p_account, ids;
  IF n <> cardinality(ids) THEN RAISE EXCEPTION 'not_in_bin' USING ERRCODE = 'CD004'; END IF;
  IF p_entity = 'trips' THEN
    SELECT array_agg(t.id) INTO bad FROM trips t
    WHERE t.account_id = p_account AND t.id = ANY(ids)
      AND (t.invoice_id IS NOT NULL OR t.status = 'billed' OR EXISTS (
        SELECT 1 FROM invoice_lines l JOIN invoices i ON i.id = l.invoice_id
        WHERE l.account_id = p_account AND l.trip_id = t.id AND l.deleted_at IS NULL AND i.status = 'issued'));
    IF bad IS NOT NULL THEN
      RAISE EXCEPTION 'locked' USING ERRCODE = 'CD001', DETAIL = array_to_string(bad, ',');
    END IF;
  END IF;

  -- 2. Dependents. Postings were retired with the soft delete; removed here, each with a tombstone.
  WITH d AS (DELETE FROM party_postings WHERE account_id = p_account AND source_id = ANY(ids) RETURNING id)
    INSERT INTO tombstones (account_id, entity, entity_id) SELECT p_account, 'party_postings', id FROM d
    ON CONFLICT DO NOTHING;
  WITH d AS (DELETE FROM cash_postings WHERE account_id = p_account AND source_id = ANY(ids) RETURNING id)
    INSERT INTO tombstones (account_id, entity, entity_id) SELECT p_account, 'cash_postings', id FROM d
    ON CONFLICT DO NOTHING;
  WITH d AS (DELETE FROM stock_postings WHERE account_id = p_account AND source_id = ANY(ids) RETURNING id)
    INSERT INTO tombstones (account_id, entity, entity_id) SELECT p_account, 'stock_postings', id FROM d
    ON CONFLICT DO NOTHING;
  IF p_entity = 'trips' THEN
    DELETE FROM trip_items WHERE account_id = p_account AND trip_id = ANY(ids);
    UPDATE payments SET trip_id = NULL WHERE account_id = p_account AND trip_id = ANY(ids);
  END IF;
  -- Files and support folders to remove after commit: durable outbox rows, same transaction.
  INSERT INTO purge_cleanup (id, account_id, kind, target)
    SELECT gen_random_uuid(), p_account, 'file', a.storage_key FROM attachments a
    WHERE a.account_id = p_account AND a.owner_id = ANY(ids);
  INSERT INTO purge_cleanup (id, account_id, kind, target)
    SELECT gen_random_uuid(), p_account, 'support_case', c.case_no FROM support_cases c
    WHERE c.account_id = p_account AND (c.touched_entity_ids && ids OR c.entity_id = ANY(ids));
  DELETE FROM ocr_results WHERE account_id = p_account AND attachment_id IN
    (SELECT id FROM attachments WHERE account_id = p_account AND owner_id = ANY(ids));
  DELETE FROM attachments WHERE account_id = p_account AND owner_id = ANY(ids);
  DELETE FROM sync_ops WHERE account_id = p_account AND entity_id = ANY(ids);

  DELETE FROM audit_log WHERE account_id = p_account AND entity_id = ANY(ids);
  DELETE FROM diag_logs WHERE account_id = p_account AND entity_ids && ids;
  DELETE FROM support_case_logs WHERE account_id = p_account AND entity_ids && ids;
  UPDATE support_cases
    SET touched_entity_ids = ARRAY(SELECT x FROM unnest(touched_entity_ids) AS x WHERE x <> ALL(ids)),
        entity_id = CASE WHEN entity_id = ANY(ids) THEN NULL ELSE entity_id END
    WHERE account_id = p_account AND (touched_entity_ids && ids OR entity_id = ANY(ids));

  EXECUTE format('DELETE FROM %I WHERE account_id = $1 AND id = ANY($2)', p_entity) USING p_account, ids;

  INSERT INTO tombstones (account_id, entity, entity_id)
    SELECT p_account, p_entity, i FROM unnest(ids) AS i
    ON CONFLICT DO NOTHING;

  INSERT INTO purge_events (id, account_id, purged_by, record_count, entity_counts)
    VALUES (event_id, p_account, p_actor, cardinality(ids), jsonb_build_object(p_entity, cardinality(ids)))
    ON CONFLICT (id) DO UPDATE
      SET record_count = purge_events.record_count + EXCLUDED.record_count,
          entity_counts = purge_events.entity_counts || EXCLUDED.entity_counts;
  RETURN cardinality(ids);
END $$;
