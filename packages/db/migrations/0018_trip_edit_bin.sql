ALTER TABLE "trips" ADD COLUMN "note" text;--> statement-breakpoint
ALTER TABLE "trips" ADD COLUMN "bin_reason" text;--> statement-breakpoint
ALTER TABLE "trips" ADD COLUMN "bin_note" text;--> statement-breakpoint
CREATE INDEX "trips_binned" ON "trips" USING btree ("account_id","deleted_at" DESC NULLS LAST) WHERE deleted_at is not null;--> statement-breakpoint
-- Trip audit history is permanent (docs/spec/logging-security.md §19): trips leave the owner's purge,
-- which would delete their audit_log rows. The existing body is kept as purge_records_any, callable
-- only by this SECURITY DEFINER wrapper; every other purgeable record type purges as before.
ALTER FUNCTION purge_records(uuid, text, uuid[], uuid) RENAME TO purge_records_any;
--> statement-breakpoint
REVOKE ALL ON FUNCTION purge_records_any(uuid, text, uuid[], uuid) FROM PUBLIC, app_user;
--> statement-breakpoint
CREATE FUNCTION purge_records(p_account uuid, p_entity text, p_ids uuid[], p_actor uuid)
  RETURNS int
  LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = public, pg_temp
  AS $$
BEGIN
  IF p_entity = 'trips' THEN
    RAISE EXCEPTION 'validation' USING ERRCODE = 'CD002', DETAIL = 'entity_not_purgeable';
  END IF;
  RETURN purge_records_any(p_account, p_entity, p_ids, p_actor);
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION purge_records(uuid, text, uuid[], uuid) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION purge_records(uuid, text, uuid[], uuid) TO app_user;
