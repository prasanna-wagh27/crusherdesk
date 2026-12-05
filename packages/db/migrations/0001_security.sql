-- CrusherDesk: database-level guarantees (Tech Doc §4, §10, §19, §22, §26.4).
-- Hand-written; drizzle-kit cannot express triggers, RLS, roles or partitioned tables.

-- 1. Roles. NOLOGIN here; logins and passwords are set outside migrations by
--    packages/db/src/scripts/bootstrap-roles.ts, so no secret lives in a migration.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app_user') THEN CREATE ROLE app_user NOLOGIN; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'diag_writer') THEN CREATE ROLE diag_writer NOLOGIN; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'support_reader') THEN CREATE ROLE support_reader NOLOGIN; END IF;
END $$;
--> statement-breakpoint

-- 2. Tenant id of the current transaction (set by withTenant via set_config(..., true)).
CREATE FUNCTION current_account_id() RETURNS uuid
  LANGUAGE sql STABLE
  AS $$ SELECT nullif(current_setting('app.account_id', true), '')::uuid $$;
--> statement-breakpoint

-- 3. server_seq: one global sequence; the trigger serializes writers per account so
--    server_seq order equals commit order within an account (Tech Doc §10, §12).
--    On UPDATE of a versioned table it also bumps version and updated_at, so
--    "version increments on every server-side change" (Tech Doc §4) holds for every writer.
CREATE SEQUENCE server_seq;
--> statement-breakpoint
CREATE FUNCTION stamp_row() RETURNS trigger
  LANGUAGE plpgsql
  AS $$
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended(NEW.account_id::text, 0));
  NEW.server_seq := nextval('server_seq');
  IF TG_OP = 'UPDATE' AND TG_ARGV[0] = 'versioned' THEN
    NEW.version := OLD.version + 1;
    NEW.updated_at := now();
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint

-- Attached to every table that has a server_seq column (synced and derived tables).
DO $$
DECLARE
  r record;
  kind text;
BEGIN
  FOR r IN
    SELECT c.table_name
    FROM information_schema.columns c
    JOIN information_schema.tables t ON t.table_schema = c.table_schema AND t.table_name = c.table_name
    WHERE c.table_schema = 'public' AND c.column_name = 'server_seq' AND t.table_type = 'BASE TABLE'
  LOOP
    SELECT CASE WHEN EXISTS (
      SELECT 1 FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = r.table_name AND column_name = 'version'
    ) THEN 'versioned' ELSE 'plain' END INTO kind;
    EXECUTE format(
      'CREATE TRIGGER stamp_row BEFORE INSERT OR UPDATE ON %I FOR EACH ROW EXECUTE FUNCTION stamp_row(%L)',
      r.table_name, kind
    );
  END LOOP;
END $$;
--> statement-breakpoint

-- 4. Row-level security on every tenant table (Tech Doc §4, §22): the backstop behind
--    the account filter every query already carries. Not forced, so the table owner
--    (migrations, maintenance functions) is unaffected; the app connects as app_user.
ALTER TABLE accounts ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation ON accounts
  USING (id = current_account_id()) WITH CHECK (id = current_account_id());
--> statement-breakpoint
DO $$
DECLARE
  r record;
BEGIN
  FOR r IN
    SELECT c.table_name
    FROM information_schema.columns c
    JOIN information_schema.tables t ON t.table_schema = c.table_schema AND t.table_name = c.table_name
    WHERE c.table_schema = 'public' AND c.column_name = 'account_id' AND t.table_type = 'BASE TABLE'
      AND c.data_type = 'uuid' -- auth_account.account_id is Better Auth's text provider id, not a tenant
      AND c.table_name NOT LIKE 'auth\_%'
      AND c.table_name <> 'diag_error_summary' -- written only by the retention job (security definer)
  LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', r.table_name);
    EXECUTE format(
      'CREATE POLICY tenant_isolation ON %I USING (account_id = current_account_id()) WITH CHECK (account_id = current_account_id())',
      r.table_name
    );
  END LOOP;
END $$;
--> statement-breakpoint

-- 5. Grants for app_user (API and worker).
--    Business tables: SELECT, INSERT, UPDATE only. Deletes are soft (deleted_at); the only
--    hard delete is the owner purge, which runs inside a SECURITY DEFINER function
--    (Tech Doc §19), so app_user is not given DELETE on business tables at all.
GRANT USAGE ON SCHEMA public TO app_user, diag_writer, support_reader;
--> statement-breakpoint
GRANT USAGE ON SEQUENCE server_seq TO app_user;
--> statement-breakpoint
DO $$
DECLARE
  r record;
BEGIN
  FOR r IN
    SELECT table_name FROM information_schema.tables
    WHERE table_schema = 'public' AND table_type = 'BASE TABLE'
      AND table_name NOT LIKE 'diag\_%'
      AND table_name NOT IN ('audit_log', 'purge_events', 'support_case_logs', 'support_access_log', '__drizzle_migrations')
  LOOP
    EXECUTE format('GRANT SELECT, INSERT, UPDATE ON %I TO app_user', r.table_name);
  END LOOP;
END $$;
--> statement-breakpoint
-- Derived postings are deleted and re-derived (Tech Doc §8); sync_ops is pruned after 30 days.
GRANT DELETE ON party_postings, cash_postings, stock_postings, sync_ops TO app_user;
--> statement-breakpoint
-- Better Auth manages its own sessions, verifications and credentials.
GRANT DELETE ON auth_user, auth_session, auth_account, auth_verification, auth_two_factor TO app_user;
--> statement-breakpoint
-- audit_log is append-only for the app role (Tech Doc §10).
GRANT SELECT, INSERT ON audit_log TO app_user;
--> statement-breakpoint
REVOKE UPDATE, DELETE, TRUNCATE ON audit_log FROM app_user;
--> statement-breakpoint
-- purge_events rows are written only by the purge function.
GRANT SELECT ON purge_events TO app_user;
--> statement-breakpoint

-- 6. Diagnostic logs (Tech Doc §26.4): a range-partitioned parent with no storage of its
--    own; every day partition is created UNLOGGED, so nothing here reaches WAL or backups.
--    Postgres 16 does not allow identity columns on partitioned tables (added in 17), so
--    id comes from a plain sequence.
CREATE SEQUENCE diag_logs_id_seq;
--> statement-breakpoint
CREATE TABLE diag_logs (
  id bigint NOT NULL DEFAULT nextval('diag_logs_id_seq'),
  received_at timestamptz NOT NULL DEFAULT now(),
  device_at timestamptz,
  clock_offset_ms int,
  account_id uuid NOT NULL,
  plant_id uuid,
  user_id uuid,
  device_id uuid,
  device_seq bigint,
  src text NOT NULL,
  lvl text NOT NULL,
  evt text NOT NULL,
  trace_id uuid,
  session_id uuid,
  op_id uuid,
  entity text,
  entity_ids uuid[] NOT NULL DEFAULT '{}',
  app_version text,
  data jsonb NOT NULL DEFAULT '{}'
) PARTITION BY RANGE (received_at);
--> statement-breakpoint
ALTER SEQUENCE diag_logs_id_seq OWNED BY diag_logs.id;
--> statement-breakpoint
CREATE INDEX diag_logs_account_time ON diag_logs (account_id, received_at DESC);
--> statement-breakpoint
CREATE INDEX diag_logs_device_time ON diag_logs (account_id, device_id, received_at DESC);
--> statement-breakpoint
CREATE INDEX diag_logs_trace ON diag_logs (trace_id);
--> statement-breakpoint
CREATE INDEX diag_logs_entities ON diag_logs USING gin (entity_ids);
--> statement-breakpoint
CREATE UNIQUE INDEX diag_error_summary_key ON diag_error_summary
  (day, account_id, coalesce(device_id, '00000000-0000-0000-0000-000000000000'::uuid), src, evt, coalesce(reject_code, ''));
--> statement-breakpoint

-- Creates the UNLOGGED day partitions (IST day boundaries) for yesterday through
-- today + p_days_ahead. Idempotent; also rebuilds them after a crash or a restore.
-- Called by the migration and by the worker's diag-retention job.
CREATE FUNCTION diag_ensure_partitions(p_days_ahead int DEFAULT 2) RETURNS int
  LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = public, pg_temp
  AS $$
DECLARE
  today date := (now() AT TIME ZONE 'Asia/Kolkata')::date;
  d date;
  part text;
  created int := 0;
BEGIN
  FOR d IN SELECT generate_series(today - 1, today + p_days_ahead, interval '1 day')::date LOOP
    part := 'diag_logs_' || to_char(d, 'YYYYMMDD');
    IF to_regclass(part) IS NULL THEN
      EXECUTE format(
        'CREATE UNLOGGED TABLE %I PARTITION OF diag_logs FOR VALUES FROM (%L) TO (%L)',
        part, d::text || ' 00:00+05:30', (d + 1)::text || ' 00:00+05:30'
      );
      created := created + 1;
    END IF;
  END LOOP;
  RETURN created;
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION diag_ensure_partitions(int) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION diag_ensure_partitions(int) TO app_user;
--> statement-breakpoint
SELECT diag_ensure_partitions(2);
--> statement-breakpoint

-- 7. diag_writer (API log ingest) and support_reader (bundle builder) only (Tech Doc §26.4).
--    app_user has no access to diag_logs at all.
GRANT INSERT ON diag_logs TO diag_writer;
--> statement-breakpoint
GRANT USAGE ON SEQUENCE diag_logs_id_seq TO diag_writer;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON diag_device_state TO diag_writer;
--> statement-breakpoint
GRANT INSERT ON support_case_logs TO diag_writer;
--> statement-breakpoint
GRANT USAGE ON SEQUENCE support_case_logs_id_seq TO diag_writer;
--> statement-breakpoint
-- Ingest drops lines whose entity_ids intersect tombstones (Tech Doc §26.5).
GRANT SELECT ON tombstones TO diag_writer;
--> statement-breakpoint
GRANT SELECT ON diag_logs, support_case_logs, support_cases TO support_reader;
