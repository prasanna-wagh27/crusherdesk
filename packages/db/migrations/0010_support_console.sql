ALTER TABLE "support_cases" ADD COLUMN "assigned_super_admin_id" uuid;--> statement-breakpoint
ALTER TABLE "support_cases" ADD COLUMN "resolution_notes" text;--> statement-breakpoint
ALTER TABLE "support_cases" ADD COLUMN "bundle_expires_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "support_cases" ADD CONSTRAINT "support_cases_assigned_super_admin_id_super_admins_id_fk" FOREIGN KEY ("assigned_super_admin_id") REFERENCES "public"."super_admins"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint

-- Hand-written: cross-tenant reads for the support console. support_cases is under RLS and
-- app_user has no access to diag_logs, support_case_logs or support_access_log, so the console
-- reads them only through these definer functions (columns on the diagnostics allow-list only).
CREATE FUNCTION sa_support_cases(
  p_id uuid, p_status text, p_company text, p_severity text, p_assignee uuid, p_limit int
) RETURNS TABLE (
  id uuid, case_no text, account_id uuid, company_code text, company_name text, plant_id uuid,
  device_id uuid, category text, note text, screen text, severity text, status text, findings text,
  resolution_notes text, data_consent text, assigned_super_admin_id uuid, assigned_name text,
  opened_at timestamptz, closed_at timestamptz, hold_until timestamptz,
  bundle_expires_at timestamptz, bundle_deleted_at timestamptz, frozen_lines bigint
)
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
  AS $$
    SELECT c.id, c.case_no, c.account_id, a.company_code::text, a.name, c.plant_id, c.device_id,
      c.category, c.note, c.screen, c.severity, c.status, c.findings, c.resolution_notes,
      c.data_consent, c.assigned_super_admin_id, s.name, c.opened_at, c.closed_at, c.hold_until,
      c.bundle_expires_at, c.bundle_deleted_at,
      (SELECT count(*) FROM support_case_logs l WHERE l.case_id = c.id)
    FROM support_cases c
    JOIN accounts a ON a.id = c.account_id
    LEFT JOIN super_admins s ON s.id = c.assigned_super_admin_id
    WHERE (p_id IS NULL OR c.id = p_id)
      AND (p_status IS NULL OR c.status = p_status)
      AND (p_company IS NULL OR a.company_code = upper(p_company))
      AND (p_severity IS NULL OR c.severity = p_severity)
      AND (p_assignee IS NULL OR c.assigned_super_admin_id = p_assignee)
    ORDER BY c.opened_at DESC, c.case_no DESC
    LIMIT least(greatest(p_limit, 1), 500)
  $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION sa_support_cases(uuid, text, text, text, uuid, int) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION sa_support_cases(uuid, text, text, text, uuid, int) TO app_user;
--> statement-breakpoint

-- diag_logs is partitioned by received_at: the range is mandatory, so only the day partitions
-- it touches are scanned (the console caps it at 7 days).
CREATE FUNCTION sa_diag_logs(
  p_from timestamptz, p_to timestamptz, p_company text, p_account uuid, p_device uuid,
  p_trace uuid, p_evt text, p_lvl text, p_limit int
) RETURNS TABLE (
  id bigint, received_at timestamptz, device_at timestamptz, account_id uuid, company_code text,
  plant_id uuid, device_id uuid, src text, lvl text, evt text, trace_id uuid, entity text,
  app_version text, data jsonb
)
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
  AS $$
    SELECT d.id, d.received_at, d.device_at, d.account_id, a.company_code::text, d.plant_id,
      d.device_id, d.src, d.lvl, d.evt, d.trace_id, d.entity, d.app_version, d.data
    FROM diag_logs d
    JOIN accounts a ON a.id = d.account_id
    WHERE d.received_at >= p_from AND d.received_at < p_to
      AND (p_account IS NULL OR d.account_id = p_account)
      AND (p_company IS NULL OR a.company_code = upper(p_company))
      AND (p_device IS NULL OR d.device_id = p_device)
      AND (p_trace IS NULL OR d.trace_id = p_trace)
      AND (p_evt IS NULL OR d.evt = p_evt)
      AND (p_lvl IS NULL OR d.lvl = p_lvl)
    ORDER BY d.received_at DESC, d.id DESC
    LIMIT least(greatest(p_limit, 1), 500)
  $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION sa_diag_logs(timestamptz, timestamptz, text, uuid, uuid, uuid, text, text, int) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION sa_diag_logs(timestamptz, timestamptz, text, uuid, uuid, uuid, text, text, int) TO app_user;
--> statement-breakpoint

-- The lines frozen for one case (support_case_logs), oldest first, for the bundle.
CREATE FUNCTION sa_case_log_lines(p_case uuid, p_limit int) RETURNS TABLE (
  received_at timestamptz, device_at timestamptz, device_id uuid, src text, lvl text, evt text,
  trace_id uuid, entity text, app_version text, data jsonb
)
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
  AS $$
    SELECT l.received_at, l.device_at, l.device_id, l.src, l.lvl, l.evt, l.trace_id, l.entity,
      l.app_version, l.data
    FROM support_case_logs l WHERE l.case_id = p_case
    ORDER BY coalesce(l.device_at, l.received_at), l.id
    LIMIT least(greatest(p_limit, 1), 20000)
  $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION sa_case_log_lines(uuid, int) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION sa_case_log_lines(uuid, int) TO app_user;
--> statement-breakpoint

-- Every bundle build (and later query/export) is recorded, never the content.
CREATE FUNCTION sa_log_support_access(p_case uuid, p_actor text, p_action text, p_params jsonb) RETURNS void
  LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = public
  AS $$
    INSERT INTO support_access_log (id, case_id, actor, action, params)
    VALUES (gen_random_uuid(), p_case, p_actor, p_action, p_params)
  $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION sa_log_support_access(uuid, text, text, jsonb) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION sa_log_support_access(uuid, text, text, jsonb) TO app_user;
--> statement-breakpoint

-- diag-retention: bundles past their 24 h life (open cases too). The worker deletes the folder
-- and then sets bundle_deleted_at; a new build clears it again.
CREATE FUNCTION support_expired_bundles() RETURNS TABLE (account_id uuid, case_no text)
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
  AS $$
    SELECT c.account_id, c.case_no FROM support_cases c
    WHERE c.bundle_expires_at IS NOT NULL AND c.bundle_expires_at < now() AND c.bundle_deleted_at IS NULL
    ORDER BY c.case_no
  $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION support_expired_bundles() FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION support_expired_bundles() TO app_user;
