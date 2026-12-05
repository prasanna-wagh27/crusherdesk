CREATE TABLE "purge_cleanup" (
	"id" uuid PRIMARY KEY NOT NULL,
	"account_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"target" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	"last_error" text,
	"done_at" timestamp with time zone
);
--> statement-breakpoint
ALTER TABLE "cash_postings" ADD COLUMN "deleted_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "party_postings" ADD COLUMN "deleted_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "stock_postings" ADD COLUMN "deleted_at" timestamp with time zone;--> statement-breakpoint
CREATE INDEX "purge_cleanup_pending" ON "purge_cleanup" USING btree ("account_id","created_at") WHERE done_at is null;--> statement-breakpoint

-- Hand-written below (drizzle-kit cannot express RLS, grants or functions).

-- 1. purge_cleanup is a tenant table: RLS like every other one (0001 §4), and the app role may
--    read, add and mark rows; nothing deletes them but the definer functions.
ALTER TABLE purge_cleanup ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation ON purge_cleanup
  USING (account_id = current_account_id()) WITH CHECK (account_id = current_account_id());
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON purge_cleanup TO app_user;
--> statement-breakpoint

-- 2. Accounts with clean-up still to do, for the worker's drain (it then works per account under RLS).
CREATE FUNCTION purge_cleanup_account_ids() RETURNS SETOF uuid
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
  AS $$ SELECT DISTINCT account_id FROM purge_cleanup WHERE done_at IS NULL ORDER BY account_id $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION purge_cleanup_account_ids() FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION purge_cleanup_account_ids() TO app_user;
--> statement-breakpoint

-- 3. purge_records(), as in 0005, with two additions:
--    * the stored files of the purged records and the support folders of the cases that touched
--      them are written to purge_cleanup in this same transaction (durable: no queue needed);
--    * every posting row it hard-deletes gets a tombstone, so a device that missed the soft
--      retirement (deleted_at) before the purge still drops its copy.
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
  IF p_entity NOT IN ('trips', 'payments', 'expenses', 'cash_transfers', 'boulder_entries',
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
