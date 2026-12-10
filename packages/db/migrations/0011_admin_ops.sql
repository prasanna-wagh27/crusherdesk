CREATE TABLE "backup_dr_drills" (
	"id" uuid PRIMARY KEY NOT NULL,
	"verified_at" timestamp with time zone NOT NULL,
	"verified_by" uuid NOT NULL,
	"restore_duration_sec" integer NOT NULL,
	"notes" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "backup_dr_drills_duration_chk" CHECK (restore_duration_sec >= 0)
);
--> statement-breakpoint
CREATE TABLE "platform_settings" (
	"key" text PRIMARY KEY NOT NULL,
	"value_json" jsonb NOT NULL,
	"updated_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "backup_dr_drills" ADD CONSTRAINT "backup_dr_drills_verified_by_super_admins_id_fk" FOREIGN KEY ("verified_by") REFERENCES "public"."super_admins"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "platform_settings" ADD CONSTRAINT "platform_settings_updated_by_super_admins_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."super_admins"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "backup_dr_drills_at" ON "backup_dr_drills" USING btree ("verified_at" DESC NULLS LAST);--> statement-breakpoint

-- Hand-written: grants and cross-tenant read functions for the ops console (slice 4).
-- platform_settings is a small config table; the drill log is append-only for the app role.
GRANT SELECT, INSERT, UPDATE ON platform_settings TO app_user;
--> statement-breakpoint
GRANT SELECT, INSERT ON backup_dr_drills TO app_user;
--> statement-breakpoint
REVOKE UPDATE, DELETE, TRUNCATE ON backup_dr_drills FROM app_user;
--> statement-breakpoint

-- Executive overview counts. accounts, devices and support_cases are under RLS, so the
-- cross-tenant totals come from this definer function (counts only). "Due" is the trial end for
-- trial companies and the renewal date otherwise, on the IST calendar; due_7d / due_14d are
-- cumulative ("within N days", overdue ones counted separately).
CREATE FUNCTION sa_overview() RETURNS TABLE (
  active_accounts bigint, trial_accounts bigint, renewals_overdue bigint, renewals_7d bigint,
  renewals_14d bigint, cases_low bigint, cases_normal bigint, cases_blocking bigint,
  devices_offline_24h bigint
)
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
  AS $$
    WITH today AS (SELECT (now() AT TIME ZONE 'Asia/Kolkata')::date AS d),
    due AS (
      SELECT CASE WHEN a.status = 'trial' THEN coalesce(a.trial_ends_at, a.renews_on) ELSE a.renews_on END AS due_on
      FROM accounts a WHERE a.status IN ('trial', 'active', 'grace')
    )
    SELECT
      (SELECT count(*) FROM accounts WHERE status = 'active'),
      (SELECT count(*) FROM accounts WHERE status = 'trial'),
      (SELECT count(*) FROM due, today WHERE due.due_on < today.d),
      (SELECT count(*) FROM due, today WHERE due.due_on BETWEEN today.d AND today.d + 7),
      (SELECT count(*) FROM due, today WHERE due.due_on BETWEEN today.d AND today.d + 14),
      (SELECT count(*) FROM support_cases WHERE status IN ('open', 'investigating') AND severity = 'low'),
      (SELECT count(*) FROM support_cases WHERE status IN ('open', 'investigating') AND severity = 'normal'),
      (SELECT count(*) FROM support_cases WHERE status IN ('open', 'investigating') AND severity = 'blocking'),
      (SELECT count(*) FROM devices d JOIN accounts a ON a.id = d.account_id
        WHERE d.revoked_at IS NULL AND d.deleted_at IS NULL AND d.platform <> 'web'
          AND a.status IN ('trial', 'active', 'grace', 'read_only')
          AND coalesce(d.last_seen_at, d.last_sync_at, d.created_at) < now() - interval '24 hours')
  $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION sa_overview() FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION sa_overview() TO app_user;
--> statement-breakpoint

-- Companies whose trial or renewal falls within p_days (overdue ones included), soonest first.
CREATE FUNCTION sa_renewals_due(p_days int) RETURNS TABLE (
  id uuid, company_code text, name text, status text, due_on date, days_left int
)
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
  AS $$
    SELECT x.id, x.company_code, x.name, x.status, x.due_on, (x.due_on - x.today)::int
    FROM (
      SELECT a.id, a.company_code::text AS company_code, a.name, a.status,
        CASE WHEN a.status = 'trial' THEN coalesce(a.trial_ends_at, a.renews_on) ELSE a.renews_on END AS due_on,
        (now() AT TIME ZONE 'Asia/Kolkata')::date AS today
      FROM accounts a WHERE a.status IN ('trial', 'active', 'grace')
    ) x
    WHERE x.due_on IS NOT NULL AND x.due_on <= x.today + least(greatest(p_days, 1), 60)
    ORDER BY x.due_on, x.company_code
    LIMIT 100
  $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION sa_renewals_due(int) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION sa_renewals_due(int) TO app_user;
--> statement-breakpoint

-- Cabin devices (not web) by app version: a count per version, nothing per person.
CREATE FUNCTION sa_fleet_versions() RETURNS TABLE (app_version text, platform text, devices bigint, companies bigint)
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
  AS $$
    SELECT coalesce(d.app_version, 'unknown'), d.platform, count(*), count(DISTINCT d.account_id)
    FROM devices d JOIN accounts a ON a.id = d.account_id
    WHERE d.revoked_at IS NULL AND d.deleted_at IS NULL AND d.platform <> 'web'
      AND a.status IN ('trial', 'active', 'grace', 'read_only')
    GROUP BY 1, 2
    ORDER BY count(*) DESC, 1
  $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION sa_fleet_versions() FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION sa_fleet_versions() TO app_user;
--> statement-breakpoint

-- Devices silent for more than p_hours: company code, device code, version and last contact only.
CREATE FUNCTION sa_fleet_offline(p_hours int, p_limit int) RETURNS TABLE (
  device_id uuid, account_id uuid, company_code text, company_name text, device_code text,
  platform text, app_version text, last_seen_at timestamptz
)
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
  AS $$
    SELECT d.id, a.id, a.company_code::text, a.name, d.code::text, d.platform, d.app_version,
      coalesce(d.last_seen_at, d.last_sync_at, d.created_at)
    FROM devices d JOIN accounts a ON a.id = d.account_id
    WHERE d.revoked_at IS NULL AND d.deleted_at IS NULL AND d.platform <> 'web'
      AND a.status IN ('trial', 'active', 'grace', 'read_only')
      AND coalesce(d.last_seen_at, d.last_sync_at, d.created_at) < now() - make_interval(hours => greatest(p_hours, 1))
    ORDER BY 8, a.company_code
    LIMIT least(greatest(p_limit, 1), 500)
  $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION sa_fleet_offline(int, int) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION sa_fleet_offline(int, int) TO app_user;
--> statement-breakpoint

-- 80 mm Bluetooth printer telemetry: print.result events grouped by app version and failure code.
-- diag_logs is partitioned by received_at, so the window bounds the partitions scanned.
-- Counts and timings only (the event carries ok / code / bytes / ms, never a name or amount).
CREATE FUNCTION sa_printer_stats(p_from timestamptz, p_to timestamptz) RETURNS TABLE (
  app_version text, code text, results bigint, ok bigint, failed bigint, avg_ms numeric,
  p95_ms numeric, companies bigint
)
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
  AS $$
    SELECT coalesce(d.app_version, 'unknown'),
      CASE WHEN (d.data->>'ok') = 'true' THEN 'ok' ELSE coalesce(nullif(d.data->>'code', ''), 'unknown') END,
      count(*),
      count(*) FILTER (WHERE (d.data->>'ok') = 'true'),
      count(*) FILTER (WHERE (d.data->>'ok') IS DISTINCT FROM 'true'),
      round(avg(NULLIF(d.data->>'ms', '')::numeric)),
      round(percentile_cont(0.95) WITHIN GROUP (ORDER BY NULLIF(d.data->>'ms', '')::numeric)::numeric),
      count(DISTINCT d.account_id)
    FROM diag_logs d
    WHERE d.received_at >= p_from AND d.received_at < p_to AND d.evt = 'print.result'
    GROUP BY 1, 2
    ORDER BY 3 DESC, 1, 2
  $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION sa_printer_stats(timestamptz, timestamptz) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION sa_printer_stats(timestamptz, timestamptz) TO app_user;
--> statement-breakpoint

-- OCR volume and failures per IST day.
CREATE FUNCTION sa_ocr_stats(p_days int) RETURNS TABLE (
  day date, total bigint, done bigint, low_confidence bigint, failed bigint, avg_latency_ms numeric
)
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
  AS $$
    SELECT (o.created_at AT TIME ZONE 'Asia/Kolkata')::date AS day, count(*),
      count(*) FILTER (WHERE o.status = 'done'),
      count(*) FILTER (WHERE o.status = 'low_confidence'),
      count(*) FILTER (WHERE o.status = 'failed'),
      round(avg(o.latency_ms))
    FROM ocr_results o
    WHERE o.created_at >= now() - make_interval(days => least(greatest(p_days, 1), 60))
    GROUP BY 1 ORDER BY 1 DESC
  $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION sa_ocr_stats(int) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION sa_ocr_stats(int) TO app_user;
--> statement-breakpoint

-- Companies referred by each dealer (any status), with their codes.
CREATE FUNCTION sa_dealer_referrals() RETURNS TABLE (
  dealer_id uuid, company_code text, status text
)
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
  AS $$
    SELECT a.dealer_id, a.company_code::text, a.status FROM accounts a
    WHERE a.dealer_id IS NOT NULL ORDER BY a.company_code
  $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION sa_dealer_referrals() FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION sa_dealer_referrals() TO app_user;

--> statement-breakpoint

-- Quick jump by case number (CD-10001): the case row only, for the console search box.
CREATE FUNCTION sa_case_by_no(p_no text) RETURNS TABLE (
  id uuid, case_no text, company_code text, company_name text, status text, severity text
)
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
  AS $$
    SELECT c.id, c.case_no, a.company_code::text, a.name, c.status, c.severity
    FROM support_cases c JOIN accounts a ON a.id = c.account_id
    WHERE upper(c.case_no) = upper(p_no)
  $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION sa_case_by_no(text) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION sa_case_by_no(text) TO app_user;
