CREATE OR REPLACE FUNCTION diag_ensure_partitions(p_days_ahead int DEFAULT 2) RETURNS int
  LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = public, pg_temp
  AS $$
DECLARE
  today date := (now() AT TIME ZONE 'Asia/Kolkata')::date;
  d date;
  part text;
  created int := 0;
BEGIN
  -- API recovery and worker maintenance share the same partition creation lock.
  PERFORM pg_advisory_xact_lock(1163063859, 1);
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
