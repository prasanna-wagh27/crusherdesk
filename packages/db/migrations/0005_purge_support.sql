-- Slice 4: owner purge (Tech Doc §19) and the support-case intake (§26.6).
-- Hand-written; drizzle-kit cannot express functions or sequences.

-- 1. purge_records(): the only path that hard-deletes business rows. SECURITY DEFINER, so app_user
--    needs no DELETE grant; it therefore re-checks every precondition itself and trusts nothing the
--    caller already checked. The API calls it once per entity inside ONE transaction, so a refusal
--    (`locked`) anywhere rolls the whole request back and nothing is purged.
--    Errors: SQLSTATE CD001 locked (DETAIL = offending ids), CD002 validation, CD003 forbidden,
--    CD004 not_in_bin.
CREATE FUNCTION purge_records(p_account uuid, p_entity text, p_ids uuid[], p_actor uuid)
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
  -- Records the law may require (invoices, their lines) and masters are not purgeable here.
  IF p_entity NOT IN ('trips', 'payments', 'expenses', 'cash_transfers', 'boulder_entries',
                      'stock_adjustments', 'royalty_purchases', 'royalty_passes') THEN
    RAISE EXCEPTION 'validation' USING ERRCODE = 'CD002', DETAIL = 'entity_not_purgeable';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM memberships
                 WHERE account_id = p_account AND user_id = p_actor AND role = 'owner' AND active) THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE = 'CD003';
  END IF;

  -- 1. Every id is in this account's Recycle Bin.
  EXECUTE format('SELECT count(*) FROM %I WHERE account_id = $1 AND id = ANY($2) AND deleted_at IS NOT NULL', p_entity)
    INTO n USING p_account, ids;
  IF n <> cardinality(ids) THEN RAISE EXCEPTION 'not_in_bin' USING ERRCODE = 'CD004'; END IF;
  -- ... and none is billed or on an issued invoice. One billed record refuses the whole request.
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

  -- 2. Dependents. Postings were removed with the soft delete; deleted again here as a backstop.
  DELETE FROM party_postings WHERE account_id = p_account AND source_id = ANY(ids);
  DELETE FROM cash_postings WHERE account_id = p_account AND source_id = ANY(ids);
  DELETE FROM stock_postings WHERE account_id = p_account AND source_id = ANY(ids);
  IF p_entity = 'trips' THEN
    DELETE FROM trip_items WHERE account_id = p_account AND trip_id = ANY(ids);
    -- A gate payment that is kept becomes an unlinked receipt.
    UPDATE payments SET trip_id = NULL WHERE account_id = p_account AND trip_id = ANY(ids);
  END IF;
  DELETE FROM ocr_results WHERE account_id = p_account AND attachment_id IN
    (SELECT id FROM attachments WHERE account_id = p_account AND owner_id = ANY(ids));
  DELETE FROM attachments WHERE account_id = p_account AND owner_id = ANY(ids);
  DELETE FROM sync_ops WHERE account_id = p_account AND entity_id = ANY(ids);

  -- 3. History: audit rows of the records, and every diagnostic line that names one of them.
  DELETE FROM audit_log WHERE account_id = p_account AND entity_id = ANY(ids);
  DELETE FROM diag_logs WHERE account_id = p_account AND entity_ids && ids;
  DELETE FROM support_case_logs WHERE account_id = p_account AND entity_ids && ids;
  UPDATE support_cases
    SET touched_entity_ids = ARRAY(SELECT x FROM unnest(touched_entity_ids) AS x WHERE x <> ALL(ids)),
        entity_id = CASE WHEN entity_id = ANY(ids) THEN NULL ELSE entity_id END
    WHERE account_id = p_account AND (touched_entity_ids && ids OR entity_id = ANY(ids));

  EXECUTE format('DELETE FROM %I WHERE account_id = $1 AND id = ANY($2)', p_entity) USING p_account, ids;

  -- 4. Tombstones: every device deletes its copy, its files and its local diagnostic lines.
  INSERT INTO tombstones (account_id, entity, entity_id)
    SELECT p_account, p_entity, i FROM unnest(ids) AS i
    ON CONFLICT DO NOTHING;

  -- 5. One event per request (= per transaction): who, when, how many of each. No ids, no values.
  INSERT INTO purge_events (id, account_id, purged_by, record_count, entity_counts)
    VALUES (event_id, p_account, p_actor, cardinality(ids), jsonb_build_object(p_entity, cardinality(ids)))
    ON CONFLICT (id) DO UPDATE
      SET record_count = purge_events.record_count + EXCLUDED.record_count,
          entity_counts = purge_events.entity_counts || EXCLUDED.entity_counts;
  RETURN cardinality(ids);
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION purge_records(uuid, text, uuid[], uuid) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION purge_records(uuid, text, uuid[], uuid) TO app_user;
--> statement-breakpoint

-- 2. Case numbers CD-0001, CD-0002 ... (global: case_no is unique across accounts).
CREATE SEQUENCE support_case_no_seq;
--> statement-breakpoint
GRANT USAGE ON SEQUENCE support_case_no_seq TO app_user;
--> statement-breakpoint

-- 3. On open, a case freezes the device's diagnostic lines from 24 h before the problem (or the
--    report) until now. app_user cannot read diag_logs, so this one definer function does the
--    copy, for the caller's own case only.
CREATE FUNCTION copy_case_logs(p_account uuid, p_case uuid) RETURNS int
  LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = public, pg_temp
  AS $$
DECLARE
  c support_cases%ROWTYPE;
  n int;
BEGIN
  SELECT * INTO c FROM support_cases WHERE id = p_case AND account_id = p_account;
  IF NOT FOUND THEN RAISE EXCEPTION 'not_found' USING ERRCODE = 'CD004'; END IF;
  INSERT INTO support_case_logs (case_id, received_at, device_at, clock_offset_ms, account_id, plant_id, user_id,
      device_id, device_seq, src, lvl, evt, trace_id, session_id, op_id, entity, entity_ids, app_version, data)
    SELECT p_case, d.received_at, d.device_at, d.clock_offset_ms, d.account_id, d.plant_id, d.user_id,
      d.device_id, d.device_seq, d.src, d.lvl, d.evt, d.trace_id, d.session_id, d.op_id, d.entity, d.entity_ids,
      d.app_version, d.data
    FROM diag_logs d
    WHERE d.account_id = p_account
      AND (c.device_id IS NULL OR d.device_id = c.device_id)
      AND d.received_at >= coalesce(c.happened_at, c.opened_at) - interval '24 hours'
    ON CONFLICT DO NOTHING;
  GET DIAGNOSTICS n = ROW_COUNT;
  RETURN n;
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION copy_case_logs(uuid, uuid) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION copy_case_logs(uuid, uuid) TO app_user;
