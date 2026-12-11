CREATE TABLE "boulder_rates" (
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
	"supplier_id" uuid NOT NULL,
	"billing" text NOT NULL,
	"rate_paise" bigint NOT NULL,
	"transport_paise" bigint DEFAULT 0 NOT NULL,
	"effective_from" date NOT NULL,
	CONSTRAINT "boulder_rates_rate_chk" CHECK (rate_paise >= 0 and transport_paise >= 0),
	CONSTRAINT "boulder_rates_billing_chk" CHECK (billing in ('per_ton', 'per_trip'))
);
--> statement-breakpoint
DROP INDEX "challan_series_kind";--> statement-breakpoint
ALTER TABLE "payments" ADD COLUMN "boulder_entry_id" uuid;--> statement-breakpoint
ALTER TABLE "boulder_entries" ADD COLUMN "transporter_id" uuid;--> statement-breakpoint
ALTER TABLE "boulder_entries" ADD COLUMN "transport_paise" bigint DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "boulder_entries" ADD COLUMN "gross_kg" integer;--> statement-breakpoint
ALTER TABLE "boulder_entries" ADD COLUMN "tare_kg" integer;--> statement-breakpoint
ALTER TABLE "boulder_entries" ADD COLUMN "net_kg" integer;--> statement-breakpoint
ALTER TABLE "boulder_entries" ADD COLUMN "rate_id" uuid;--> statement-breakpoint
ALTER TABLE "boulder_entries" ADD COLUMN "pricing_source" text DEFAULT 'device' NOT NULL;--> statement-breakpoint
ALTER TABLE "boulder_entries" ADD COLUMN "paid_now_paise" bigint DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "boulder_entries" ADD COLUMN "entry_no" text;--> statement-breakpoint
ALTER TABLE "boulder_entries" ADD COLUMN "series_id" uuid;--> statement-breakpoint
ALTER TABLE "boulder_entries" ADD COLUMN "device_id" uuid;--> statement-breakpoint
ALTER TABLE "boulder_entries" ADD COLUMN "clock_drift" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "boulder_entries" ADD COLUMN "status" text DEFAULT 'active' NOT NULL;--> statement-breakpoint
ALTER TABLE "boulder_entries" ADD COLUMN "cancelled_reason" text;--> statement-breakpoint
ALTER TABLE "boulder_entries" ADD COLUMN "cancelled_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "plant_settings" ADD COLUMN "boulder_slip_print" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "challan_series" ADD COLUMN "kind" text DEFAULT 'dispatch' NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "boulder_rates_key" ON "boulder_rates" USING btree ("account_id",coalesce("plant_id", '00000000-0000-0000-0000-000000000000'::uuid),"supplier_id","billing","effective_from") WHERE deleted_at is null;--> statement-breakpoint
CREATE INDEX "boulder_rates_seq" ON "boulder_rates" USING btree ("account_id","server_seq");--> statement-breakpoint
CREATE INDEX "payments_boulder_entry" ON "payments" USING btree ("boulder_entry_id") WHERE boulder_entry_id is not null;--> statement-breakpoint
CREATE UNIQUE INDEX "boulder_entry_no" ON "boulder_entries" USING btree ("account_id","entry_no") WHERE entry_no is not null;--> statement-breakpoint
CREATE UNIQUE INDEX "challan_series_kind" ON "challan_series" USING btree ("plant_id","kind","gst","royalty") WHERE deleted_at is null;--> statement-breakpoint
ALTER TABLE "boulder_entries" ADD CONSTRAINT "boulder_weights_chk" CHECK (((gross_kg is null) = (tare_kg is null)) and (gross_kg is null or (tare_kg >= 0 and gross_kg > tare_kg and net_kg = gross_kg - tare_kg)));--> statement-breakpoint
ALTER TABLE "boulder_entries" ADD CONSTRAINT "boulder_amounts_chk" CHECK (paid_now_paise >= 0 and transport_paise >= 0);--> statement-breakpoint
ALTER TABLE "boulder_entries" ADD CONSTRAINT "boulder_paid_now_chk" CHECK (paid_now_paise = 0 or supplier_id is not null);--> statement-breakpoint

-- Hand-written: boulder_rates is a new synced tenant table, so it gets what 0001 gave the earlier
-- ones: the server_seq trigger (it also serializes writers per account), RLS and the app grants.
CREATE TRIGGER stamp_row BEFORE INSERT OR UPDATE ON boulder_rates
  FOR EACH ROW EXECUTE FUNCTION stamp_row('versioned');
--> statement-breakpoint
ALTER TABLE boulder_rates ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation ON boulder_rates
  USING (account_id = current_account_id()) WITH CHECK (account_id = current_account_id());
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON boulder_rates TO app_user;
