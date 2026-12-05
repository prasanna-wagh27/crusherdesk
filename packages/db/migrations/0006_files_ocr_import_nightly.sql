CREATE TABLE "import_jobs" (
	"id" uuid PRIMARY KEY NOT NULL,
	"account_id" uuid NOT NULL,
	"requested_by" uuid NOT NULL,
	"entity" text NOT NULL,
	"status" text DEFAULT 'dry_run' NOT NULL,
	"total_rows" integer NOT NULL,
	"error_count" integer NOT NULL,
	"errors" jsonb NOT NULL,
	"rows" jsonb NOT NULL,
	"result" jsonb,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"committed_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "nightly_flags" (
	"id" uuid PRIMARY KEY NOT NULL,
	"account_id" uuid NOT NULL,
	"plant_id" uuid,
	"code" text NOT NULL,
	"entity" text NOT NULL,
	"entity_id" uuid NOT NULL,
	"detail" text DEFAULT '' NOT NULL,
	"raised_on" date NOT NULL,
	"cleared_on" date
);
--> statement-breakpoint
ALTER TABLE "ocr_results" ADD COLUMN "trip_id" uuid;--> statement-breakpoint
ALTER TABLE "ocr_results" ADD COLUMN "reasons" text[];--> statement-breakpoint
ALTER TABLE "ocr_results" ADD COLUMN "differences" jsonb;--> statement-breakpoint
CREATE INDEX "import_jobs_account" ON "import_jobs" USING btree ("account_id","created_at" DESC NULLS LAST);--> statement-breakpoint
CREATE UNIQUE INDEX "nightly_flags_open" ON "nightly_flags" USING btree ("account_id","code","entity_id","detail") WHERE cleared_on is null;--> statement-breakpoint
CREATE INDEX "ocr_results_attachment" ON "ocr_results" USING btree ("attachment_id");--> statement-breakpoint

-- Slice 5. Hand-written below: tenant policies and grants for the new tables, and the definer
-- functions the worker needs because app_user cannot read across accounts or touch diag tables.

ALTER TABLE import_jobs ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation ON import_jobs
  USING (account_id = current_account_id()) WITH CHECK (account_id = current_account_id());
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON import_jobs TO app_user;
--> statement-breakpoint
ALTER TABLE nightly_flags ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation ON nightly_flags
  USING (account_id = current_account_id()) WITH CHECK (account_id = current_account_id());
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON nightly_flags TO app_user;
--> statement-breakpoint

-- Nightly and other all-accounts jobs iterate accounts, then work inside one tenant transaction
-- each. Only ids leave this function.
CREATE FUNCTION job_account_ids() RETURNS SETOF uuid
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
  AS $$ SELECT id FROM accounts WHERE status <> 'closed' ORDER BY id $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION job_account_ids() FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION job_account_ids() TO app_user;
--> statement-breakpoint

-- diag-retention step 2 (Tech Doc §26.4): every day partition older than p_keep_days (IST days)
-- is summarized (warn + error lines only, counts and ids, no data values) and dropped. One
-- transaction per call, so a failure leaves partitions and summaries as they were.
CREATE FUNCTION diag_retention_run(p_keep_days int DEFAULT 14)
  RETURNS TABLE (dropped int, summarized int)
  LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = public, pg_temp
  AS $$
DECLARE
  today date := (now() AT TIME ZONE 'Asia/Kolkata')::date;
  r record;
  part_day date;
  n int;
BEGIN
  dropped := 0;
  summarized := 0;
  FOR r IN
    SELECT c.relname::text AS relname
    FROM pg_inherits i JOIN pg_class c ON c.oid = i.inhrelid
    WHERE i.inhparent = 'diag_logs'::regclass AND c.relname ~ '^diag_logs_[0-9]{8}$'
    ORDER BY c.relname
  LOOP
    part_day := to_date(substr(r.relname, 11), 'YYYYMMDD');
    IF part_day < today - p_keep_days THEN
      EXECUTE format(
        'INSERT INTO diag_error_summary (day, account_id, device_id, src, evt, reject_code, line_count, first_at, last_at, sample_trace_id)
         SELECT %L::date, account_id, device_id, src, evt, nullif(data->>''code'', ''''), count(*)::int,
                min(received_at), max(received_at), (array_agg(trace_id) FILTER (WHERE trace_id IS NOT NULL))[1]
         FROM %I WHERE lvl IN (''warn'', ''error'')
         GROUP BY account_id, device_id, src, evt, nullif(data->>''code'', '''')
         ON CONFLICT (day, account_id, coalesce(device_id, ''00000000-0000-0000-0000-000000000000''::uuid), src, evt, coalesce(reject_code, ''''))
         DO UPDATE SET line_count = EXCLUDED.line_count, first_at = EXCLUDED.first_at,
                       last_at = EXCLUDED.last_at, sample_trace_id = EXCLUDED.sample_trace_id',
        part_day::text, r.relname);
      GET DIAGNOSTICS n = ROW_COUNT;
      summarized := summarized + n;
      EXECUTE format('DROP TABLE %I', r.relname);
      dropped := dropped + 1;
    END IF;
  END LOOP;
  RETURN NEXT;
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION diag_retention_run(int) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION diag_retention_run(int) TO app_user;
--> statement-breakpoint

-- Step 3: error summaries live 90 days.
CREATE FUNCTION diag_prune_summaries(p_days int DEFAULT 90) RETURNS int
  LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = public, pg_temp
  AS $$
DECLARE n int;
BEGIN
  DELETE FROM diag_error_summary WHERE day < (now() AT TIME ZONE 'Asia/Kolkata')::date - p_days;
  GET DIAGNOSTICS n = ROW_COUNT;
  RETURN n;
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION diag_prune_summaries(int) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION diag_prune_summaries(int) TO app_user;
--> statement-breakpoint

-- Step 4: closed cases past hold_until lose their frozen log lines. The cases whose
-- /srv/support/<case_no>/ folder is still to be removed come back to the worker, which deletes
-- the folder and then sets bundle_deleted_at (so a failed delete is retried next night).
CREATE FUNCTION support_expire_cases() RETURNS TABLE (account_id uuid, case_no text)
  LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = public, pg_temp
  AS $$
BEGIN
  DELETE FROM support_case_logs l
    USING support_cases c
    WHERE l.case_id = c.id AND c.closed_at IS NOT NULL AND c.hold_until < now();
  RETURN QUERY
    SELECT c.account_id, c.case_no FROM support_cases c
    WHERE c.closed_at IS NOT NULL AND c.hold_until < now() AND c.bundle_deleted_at IS NULL
    ORDER BY c.case_no;
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION support_expire_cases() FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION support_expire_cases() TO app_user;
