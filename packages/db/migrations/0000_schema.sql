CREATE TYPE "public"."freight_basis" AS ENUM('none', 'fixed', 'per_unit', 'per_ton_km');--> statement-breakpoint
CREATE TYPE "public"."freight_payee" AS ENUM('own', 'customer', 'transporter');--> statement-breakpoint
CREATE TYPE "public"."party_type" AS ENUM('customer', 'supplier', 'transporter');--> statement-breakpoint
CREATE TYPE "public"."pay_direction" AS ENUM('in', 'out');--> statement-breakpoint
CREATE TYPE "public"."pay_method" AS ENUM('cash', 'upi', 'cheque', 'bank');--> statement-breakpoint
CREATE TYPE "public"."pay_mode" AS ENUM('cash', 'upi', 'credit', 'partial');--> statement-breakpoint
CREATE TYPE "public"."plan_code" AS ENUM('single_plant', 'multi_plant');--> statement-breakpoint
CREATE TYPE "public"."rate_type" AS ENUM('ex_plant', 'material_plus_freight');--> statement-breakpoint
CREATE TYPE "public"."role_code" AS ENUM('owner', 'partner', 'operator', 'accountant');--> statement-breakpoint
CREATE TYPE "public"."trip_status" AS ENUM('entered', 'printed', 'signed', 'billed', 'cancelled', 'rejected');--> statement-breakpoint
CREATE TYPE "public"."unit_code" AS ENUM('brass', 'ton', 'cft');--> statement-breakpoint
CREATE TYPE "public"."vehicle_owner" AS ENUM('own', 'customer', 'hired');--> statement-breakpoint
CREATE TABLE "auth_account" (
	"id" text PRIMARY KEY NOT NULL,
	"account_id" text NOT NULL,
	"provider_id" text NOT NULL,
	"user_id" text NOT NULL,
	"access_token" text,
	"refresh_token" text,
	"id_token" text,
	"access_token_expires_at" timestamp with time zone,
	"refresh_token_expires_at" timestamp with time zone,
	"scope" text,
	"password" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "auth_session" (
	"id" text PRIMARY KEY NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"token" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone NOT NULL,
	"ip_address" text,
	"user_agent" text,
	"user_id" text NOT NULL,
	CONSTRAINT "auth_session_token_unique" UNIQUE("token")
);
--> statement-breakpoint
CREATE TABLE "auth_two_factor" (
	"id" text PRIMARY KEY NOT NULL,
	"secret" text NOT NULL,
	"backup_codes" text NOT NULL,
	"user_id" text NOT NULL,
	"verified" boolean DEFAULT true,
	"failed_verification_count" integer DEFAULT 0,
	"locked_until" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "auth_user" (
	"id" text PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"email" text NOT NULL,
	"email_verified" boolean DEFAULT false NOT NULL,
	"image" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"phone_number" text,
	"phone_number_verified" boolean,
	"two_factor_enabled" boolean DEFAULT false,
	CONSTRAINT "auth_user_email_unique" UNIQUE("email"),
	CONSTRAINT "auth_user_phoneNumber_unique" UNIQUE("phone_number")
);
--> statement-breakpoint
CREATE TABLE "auth_verification" (
	"id" text PRIMARY KEY NOT NULL,
	"identifier" text NOT NULL,
	"value" text NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "freight_rates" (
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
	"transporter_id" uuid NOT NULL,
	"basis" text NOT NULL,
	"unit" "unit_code",
	"amount_paise" bigint NOT NULL,
	"effective_from" date NOT NULL,
	CONSTRAINT "freight_rates_unit_chk" CHECK (basis <> 'per_unit' or unit is not null)
);
--> statement-breakpoint
CREATE TABLE "materials" (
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
	"name_mr" text NOT NULL,
	"name_en" text,
	"sell_unit" "unit_code" DEFAULT 'brass' NOT NULL,
	"tons_per_brass_milli" integer NOT NULL,
	"default_rate_paise" bigint NOT NULL,
	"hsn" text DEFAULT '2517' NOT NULL,
	"gst_bp" integer DEFAULT 500 NOT NULL,
	"royalty_rate_paise" bigint,
	"yield_bp" integer,
	"opening_stock_milli" bigint DEFAULT 0 NOT NULL,
	"low_stock_milli" bigint,
	"active" boolean DEFAULT true NOT NULL
);
--> statement-breakpoint
CREATE TABLE "parties" (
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
	"type" "party_type" NOT NULL,
	"name" text NOT NULL,
	"phone" text,
	"gstin" text,
	"address" text,
	"state_code" char(2),
	"gst_enabled" boolean DEFAULT false NOT NULL,
	"credit_limit_paise" bigint,
	"credit_days" smallint,
	"credit_policy" text DEFAULT 'warn' NOT NULL,
	"credit_state" text DEFAULT 'ok' NOT NULL,
	"active" boolean DEFAULT true NOT NULL
);
--> statement-breakpoint
CREATE TABLE "party_opening_dues" (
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
	"party_id" uuid NOT NULL,
	"plant_id" uuid,
	"due_date" date NOT NULL,
	"amount_paise" bigint NOT NULL,
	"note" text,
	CONSTRAINT "party_opening_dues_amount_chk" CHECK (amount_paise <> 0)
);
--> statement-breakpoint
CREATE TABLE "party_sites" (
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
	"party_id" uuid NOT NULL,
	"name" text NOT NULL,
	"contact_name" text,
	"contact_phone" text,
	"distance_km_x_10" integer,
	"active" boolean DEFAULT true NOT NULL
);
--> statement-breakpoint
CREATE TABLE "rates" (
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
	"material_id" uuid NOT NULL,
	"party_id" uuid,
	"site_id" uuid,
	"type" "rate_type" DEFAULT 'ex_plant' NOT NULL,
	"rate_paise" bigint NOT NULL,
	"freight_rate_paise" bigint,
	"effective_from" date NOT NULL
);
--> statement-breakpoint
CREATE TABLE "vehicles" (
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
	"reg_no" text NOT NULL,
	"owner_type" "vehicle_owner" NOT NULL,
	"owner_party_id" uuid,
	"capacity_brass_milli" bigint,
	"capacity_ton_milli" bigint,
	"tare_kg" integer,
	"boulder_tons_per_trip_milli" bigint,
	"puc_until" date,
	"tax_until" date,
	"insurance_until" date,
	"fitness_until" date,
	"gps_until" date
);
--> statement-breakpoint
CREATE TABLE "cash_postings" (
	"id" uuid PRIMARY KEY NOT NULL,
	"account_id" uuid NOT NULL,
	"plant_id" uuid NOT NULL,
	"source_type" text NOT NULL,
	"source_id" uuid NOT NULL,
	"business_date" date NOT NULL,
	"amount_paise" bigint NOT NULL,
	"server_seq" bigint DEFAULT 0 NOT NULL
);
--> statement-breakpoint
CREATE TABLE "cash_transfers" (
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
	"kind" text NOT NULL,
	"amount_paise" bigint NOT NULL,
	"to_user_id" uuid,
	"business_date" date NOT NULL,
	"device_at" timestamp with time zone,
	"server_at" timestamp with time zone,
	"note" text,
	CONSTRAINT "cash_transfers_amount_chk" CHECK (amount_paise > 0)
);
--> statement-breakpoint
CREATE TABLE "day_closings" (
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
	"business_date" date NOT NULL,
	"expected_cash_paise" bigint NOT NULL,
	"counted_cash_paise" bigint NOT NULL,
	"difference_paise" bigint NOT NULL,
	"difference_reason" text,
	"closed_by" uuid NOT NULL,
	"closed_server_at" timestamp with time zone NOT NULL,
	"reopened_at" timestamp with time zone,
	"reopened_by" uuid,
	CONSTRAINT "day_closings_plant_date" UNIQUE("plant_id","business_date")
);
--> statement-breakpoint
CREATE TABLE "expenses" (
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
	"category" text NOT NULL,
	"method" "pay_method" NOT NULL,
	"amount_paise" bigint NOT NULL,
	"vehicle_id" uuid,
	"note" text,
	"bill_attachment_id" uuid,
	"business_date" date NOT NULL,
	"device_at" timestamp with time zone,
	"server_at" timestamp with time zone,
	CONSTRAINT "expenses_amount_chk" CHECK (amount_paise > 0)
);
--> statement-breakpoint
CREATE TABLE "invoice_lines" (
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
	"invoice_id" uuid NOT NULL,
	"trip_id" uuid NOT NULL,
	"trip_item_id" uuid,
	"line_kind" text DEFAULT 'material' NOT NULL,
	"description" text NOT NULL,
	"hsn" text,
	"qty_milli" bigint,
	"unit" "unit_code",
	"rate_paise" bigint,
	"taxable_paise" bigint NOT NULL,
	"gst_bp" integer NOT NULL,
	"cgst_paise" bigint NOT NULL,
	"sgst_paise" bigint NOT NULL,
	"igst_paise" bigint NOT NULL,
	CONSTRAINT "invoice_lines_kind_chk" CHECK ((line_kind = 'material') = (trip_item_id is not null))
);
--> statement-breakpoint
CREATE TABLE "invoice_series" (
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
	"fy" text NOT NULL,
	"kind" text NOT NULL,
	"prefix" text NOT NULL,
	"next_no" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "invoice_series_kind" UNIQUE("plant_id","fy","kind")
);
--> statement-breakpoint
CREATE TABLE "invoices" (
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
	"party_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"invoice_no" text,
	"invoice_date" date NOT NULL,
	"period_from" date,
	"period_to" date,
	"place_of_supply" char(2),
	"taxable_paise" bigint NOT NULL,
	"cgst_paise" bigint NOT NULL,
	"sgst_paise" bigint NOT NULL,
	"igst_paise" bigint NOT NULL,
	"total_paise" bigint NOT NULL,
	"status" text DEFAULT 'issued' NOT NULL,
	"cancelled_at" timestamp with time zone,
	"cancelled_reason" text,
	"pdf_attachment_id" uuid
);
--> statement-breakpoint
CREATE TABLE "party_postings" (
	"id" uuid PRIMARY KEY NOT NULL,
	"account_id" uuid NOT NULL,
	"plant_id" uuid,
	"party_id" uuid NOT NULL,
	"source_type" text NOT NULL,
	"source_id" uuid NOT NULL,
	"business_date" date NOT NULL,
	"debit_paise" bigint DEFAULT 0 NOT NULL,
	"credit_paise" bigint DEFAULT 0 NOT NULL,
	"server_seq" bigint DEFAULT 0 NOT NULL
);
--> statement-breakpoint
CREATE TABLE "payments" (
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
	"party_id" uuid NOT NULL,
	"direction" "pay_direction" NOT NULL,
	"method" "pay_method" NOT NULL,
	"amount_paise" bigint NOT NULL,
	"trip_id" uuid,
	"reference" text,
	"proof_attachment_id" uuid,
	"business_date" date NOT NULL,
	"device_at" timestamp with time zone,
	"server_at" timestamp with time zone,
	"note" text,
	CONSTRAINT "payments_amount_chk" CHECK (amount_paise > 0)
);
--> statement-breakpoint
CREATE TABLE "boulder_entries" (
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
	"supplier_id" uuid,
	"vehicle_id" uuid,
	"vehicle_reg" text NOT NULL,
	"billing" text NOT NULL,
	"batch_id" uuid,
	"tons_milli" bigint,
	"rate_paise" bigint DEFAULT 0 NOT NULL,
	"amount_paise" bigint DEFAULT 0 NOT NULL,
	"slip_no" text,
	"photo_attachment_id" uuid,
	"business_date" date NOT NULL,
	"device_at" timestamp with time zone,
	"server_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "production_entries" (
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
	"material_id" uuid NOT NULL,
	"shift" text,
	"qty_milli" bigint NOT NULL,
	"unit" "unit_code" NOT NULL,
	"business_date" date NOT NULL
);
--> statement-breakpoint
CREATE TABLE "royalty_passes" (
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
	"pass_no" text NOT NULL,
	"pass_type" text DEFAULT 'tp' NOT NULL,
	"party_id" uuid,
	"vehicle_reg" text,
	"brass_milli" bigint NOT NULL,
	"issued_at" timestamp with time zone,
	"capture_method" text NOT NULL,
	"raw_qr" text,
	"photo_attachment_id" uuid
);
--> statement-breakpoint
CREATE TABLE "royalty_purchases" (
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
	"material_id" uuid,
	"brass_milli" bigint NOT NULL,
	"amount_paise" bigint NOT NULL,
	"reference" text,
	"receipt_attachment_id" uuid,
	"business_date" date NOT NULL
);
--> statement-breakpoint
CREATE TABLE "stock_adjustments" (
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
	"material_id" uuid NOT NULL,
	"delta_brass_milli" bigint NOT NULL,
	"reason" text NOT NULL,
	"business_date" date NOT NULL
);
--> statement-breakpoint
CREATE TABLE "stock_postings" (
	"id" uuid PRIMARY KEY NOT NULL,
	"account_id" uuid NOT NULL,
	"plant_id" uuid NOT NULL,
	"material_id" uuid NOT NULL,
	"source_type" text NOT NULL,
	"source_id" uuid NOT NULL,
	"business_date" date NOT NULL,
	"delta_brass_milli" bigint NOT NULL,
	"server_seq" bigint DEFAULT 0 NOT NULL
);
--> statement-breakpoint
CREATE TABLE "attachments" (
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
	"owner_type" text NOT NULL,
	"owner_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"storage_key" text NOT NULL,
	"bytes" integer,
	"mime" text,
	"status" text DEFAULT 'pending' NOT NULL,
	"uploaded_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "audit_log" (
	"id" uuid PRIMARY KEY NOT NULL,
	"account_id" uuid NOT NULL,
	"entity" text NOT NULL,
	"entity_id" uuid NOT NULL,
	"action" text NOT NULL,
	"actor_user_id" uuid,
	"device_id" uuid,
	"trace_id" uuid,
	"at" timestamp with time zone DEFAULT now() NOT NULL,
	"old" jsonb,
	"new" jsonb,
	"flags" text[]
);
--> statement-breakpoint
CREATE TABLE "diag_device_state" (
	"device_id" uuid PRIMARY KEY NOT NULL,
	"account_id" uuid NOT NULL,
	"last_seq" bigint NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "diag_error_summary" (
	"day" date NOT NULL,
	"account_id" uuid NOT NULL,
	"device_id" uuid,
	"src" text NOT NULL,
	"evt" text NOT NULL,
	"reject_code" text,
	"line_count" integer NOT NULL,
	"first_at" timestamp with time zone,
	"last_at" timestamp with time zone,
	"sample_trace_id" uuid
);
--> statement-breakpoint
CREATE TABLE "entity_aliases" (
	"account_id" uuid NOT NULL,
	"entity" text NOT NULL,
	"from_id" uuid NOT NULL,
	"to_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "entity_aliases_account_id_entity_from_id_pk" PRIMARY KEY("account_id","entity","from_id")
);
--> statement-breakpoint
CREATE TABLE "export_jobs" (
	"id" uuid PRIMARY KEY NOT NULL,
	"account_id" uuid NOT NULL,
	"requested_by" uuid NOT NULL,
	"report" text NOT NULL,
	"params" jsonb NOT NULL,
	"status" text NOT NULL,
	"attachment_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "ocr_results" (
	"id" uuid PRIMARY KEY NOT NULL,
	"account_id" uuid NOT NULL,
	"attachment_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"status" text NOT NULL,
	"fields" jsonb,
	"model" text,
	"cost_micro_usd" integer,
	"latency_ms" integer,
	"server_seq" bigint DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "purge_events" (
	"id" uuid PRIMARY KEY NOT NULL,
	"account_id" uuid NOT NULL,
	"purged_by" uuid NOT NULL,
	"purged_at" timestamp with time zone DEFAULT now() NOT NULL,
	"record_count" integer NOT NULL,
	"entity_counts" jsonb NOT NULL
);
--> statement-breakpoint
CREATE TABLE "support_access_log" (
	"id" uuid PRIMARY KEY NOT NULL,
	"case_id" uuid NOT NULL,
	"actor" text NOT NULL,
	"action" text NOT NULL,
	"params" jsonb,
	"at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "support_case_logs" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "support_case_logs_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"case_id" uuid NOT NULL,
	"received_at" timestamp with time zone NOT NULL,
	"device_at" timestamp with time zone,
	"clock_offset_ms" integer,
	"account_id" uuid NOT NULL,
	"plant_id" uuid,
	"user_id" uuid,
	"device_id" uuid,
	"device_seq" bigint,
	"src" text NOT NULL,
	"lvl" text NOT NULL,
	"evt" text NOT NULL,
	"trace_id" uuid,
	"session_id" uuid,
	"op_id" uuid,
	"entity" text,
	"entity_ids" uuid[] DEFAULT '{}'::uuid[] NOT NULL,
	"app_version" text,
	"data" jsonb DEFAULT '{}'::jsonb NOT NULL
);
--> statement-breakpoint
CREATE TABLE "support_cases" (
	"id" uuid PRIMARY KEY NOT NULL,
	"case_no" text NOT NULL,
	"account_id" uuid NOT NULL,
	"plant_id" uuid,
	"opened_by" uuid,
	"device_id" uuid,
	"category" text,
	"note" text,
	"happened_at" timestamp with time zone,
	"screen" text,
	"entity" text,
	"entity_id" uuid,
	"severity" text DEFAULT 'normal' NOT NULL,
	"status" text DEFAULT 'open' NOT NULL,
	"findings" text,
	"data_consent" text DEFAULT 'none' NOT NULL,
	"data_consent_by" uuid,
	"data_consent_at" timestamp with time zone,
	"data_consent_via" text,
	"touched_entity_ids" uuid[] DEFAULT '{}'::uuid[] NOT NULL,
	"bundle_deleted_at" timestamp with time zone,
	"opened_at" timestamp with time zone DEFAULT now() NOT NULL,
	"closed_at" timestamp with time zone,
	"hold_until" timestamp with time zone,
	CONSTRAINT "support_cases_caseNo_unique" UNIQUE("case_no")
);
--> statement-breakpoint
CREATE TABLE "sync_ops" (
	"op_id" uuid PRIMARY KEY NOT NULL,
	"account_id" uuid NOT NULL,
	"device_id" uuid NOT NULL,
	"entity" text NOT NULL,
	"entity_id" uuid NOT NULL,
	"result" text NOT NULL,
	"reject_code" text,
	"trace_id" uuid,
	"canonical_id" uuid,
	"received_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "tombstones" (
	"account_id" uuid NOT NULL,
	"entity" text NOT NULL,
	"entity_id" uuid NOT NULL,
	"server_seq" bigint DEFAULT 0 NOT NULL,
	CONSTRAINT "tombstones_account_id_entity_entity_id_pk" PRIMARY KEY("account_id","entity","entity_id")
);
--> statement-breakpoint
CREATE TABLE "accounts" (
	"id" uuid PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"owner_user_id" uuid NOT NULL,
	"plan" "plan_code" NOT NULL,
	"max_plants" smallint NOT NULL,
	"renews_on" date,
	"status" text DEFAULT 'active' NOT NULL,
	"dealer_id" uuid,
	"default_language" text DEFAULT 'mr' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "devices" (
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
	"user_id" uuid NOT NULL,
	"code" char(3),
	"platform" text NOT NULL,
	"app_version" text,
	"last_sync_at" timestamp with time zone,
	"last_seen_at" timestamp with time zone,
	"revoked_at" timestamp with time zone,
	CONSTRAINT "devices_account_code" UNIQUE("account_id","code"),
	CONSTRAINT "devices_code_chk" CHECK (code is null or (code ~ '^[0-9A-Z]{3}$' and code not in ('WEB','SRV')))
);
--> statement-breakpoint
CREATE TABLE "memberships" (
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
	"user_id" uuid NOT NULL,
	"role" "role_code" NOT NULL,
	"plant_ids" uuid[] NOT NULL,
	"hide_money" boolean DEFAULT false NOT NULL,
	"history_days" smallint,
	"permissions" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	CONSTRAINT "memberships_account_user" UNIQUE("account_id","user_id")
);
--> statement-breakpoint
CREATE TABLE "plant_settings" (
	"plant_id" uuid PRIMARY KEY NOT NULL,
	"account_id" uuid NOT NULL,
	"default_unit" text DEFAULT 'brass' NOT NULL,
	"gst_enabled" boolean DEFAULT false NOT NULL,
	"default_gst_bp" integer DEFAULT 500 NOT NULL,
	"royalty_mode" text DEFAULT 'off' NOT NULL,
	"royalty_as_bill_line" boolean DEFAULT false NOT NULL,
	"photo_required" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"signed_slip_tracking" boolean DEFAULT false NOT NULL,
	"rejected_load_tracking" boolean DEFAULT false NOT NULL,
	"boulder_intake" boolean DEFAULT false NOT NULL,
	"oversell" text DEFAULT 'warn' NOT NULL,
	"day_close_roles" "role_code"[] DEFAULT '{owner,partner,accountant}'::role_code[] NOT NULL,
	"challan_lang" text DEFAULT 'mr' NOT NULL,
	"paper" text DEFAULT '80mm' NOT NULL,
	"copies" smallint DEFAULT 1 NOT NULL,
	"print_amounts" boolean DEFAULT false NOT NULL,
	"low_royalty_alert_milli" bigint,
	"version" integer DEFAULT 1 NOT NULL,
	"server_seq" bigint DEFAULT 0 NOT NULL,
	"updated_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "plants" (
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
	"name" text NOT NULL,
	"code" text NOT NULL,
	"address" text,
	"gstin" text,
	"state_code" char(2) DEFAULT '27' NOT NULL,
	"mode" text DEFAULT 'weighbridge' NOT NULL,
	CONSTRAINT "plants_code_chk" CHECK (code ~ '^[A-Z0-9]{1,3}$')
);
--> statement-breakpoint
CREATE TABLE "users" (
	"id" uuid PRIMARY KEY NOT NULL,
	"auth_user_id" text NOT NULL,
	"name" text NOT NULL,
	"phone" text,
	"email" text,
	"language" text DEFAULT 'mr' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "users_authUserId_unique" UNIQUE("auth_user_id")
);
--> statement-breakpoint
CREATE TABLE "challan_series" (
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
	"gst" boolean NOT NULL,
	"royalty" boolean NOT NULL,
	"prefix" text NOT NULL
);
--> statement-breakpoint
CREATE TABLE "device_number_blocks" (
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
	"series_id" uuid NOT NULL,
	"device_id" uuid NOT NULL,
	"start_no" integer NOT NULL,
	"end_no" integer NOT NULL,
	"next_no" integer NOT NULL,
	"exhausted_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "server_challan_counters" (
	"series_id" uuid NOT NULL,
	"code" char(3) NOT NULL,
	"account_id" uuid NOT NULL,
	"next_no" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "server_challan_counters_series_id_code_pk" PRIMARY KEY("series_id","code")
);
--> statement-breakpoint
CREATE TABLE "trip_items" (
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
	"trip_id" uuid NOT NULL,
	"material_id" uuid NOT NULL,
	"material_name" text NOT NULL,
	"hsn" text NOT NULL,
	"qty_milli" bigint NOT NULL,
	"unit" "unit_code" NOT NULL,
	"qty_brass_milli" bigint NOT NULL,
	"qty_ton_milli" bigint NOT NULL,
	"tons_per_brass_milli" integer NOT NULL,
	"rate_id" uuid,
	"rate_type" "rate_type" NOT NULL,
	"rate_paise" bigint NOT NULL,
	"gross_paise" bigint NOT NULL,
	"discount_paise" bigint DEFAULT 0 NOT NULL,
	"taxable_paise" bigint NOT NULL,
	"gst_bp" integer DEFAULT 0 NOT NULL,
	"cgst_paise" bigint DEFAULT 0 NOT NULL,
	"sgst_paise" bigint DEFAULT 0 NOT NULL,
	"igst_paise" bigint DEFAULT 0 NOT NULL,
	"total_paise" bigint NOT NULL
);
--> statement-breakpoint
CREATE TABLE "trips" (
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
	"device_id" uuid NOT NULL,
	"series_id" uuid NOT NULL,
	"challan_no" text,
	"business_date" date NOT NULL,
	"device_at" timestamp with time zone NOT NULL,
	"server_at" timestamp with time zone,
	"clock_drift" boolean DEFAULT false NOT NULL,
	"status" "trip_status" DEFAULT 'entered' NOT NULL,
	"vehicle_id" uuid,
	"vehicle_reg" text NOT NULL,
	"party_id" uuid NOT NULL,
	"party_name" text NOT NULL,
	"site_id" uuid,
	"site_name" text,
	"gross_kg" integer,
	"tare_kg" integer,
	"net_kg" integer,
	"weight_source" text,
	"freight_basis" "freight_basis" DEFAULT 'none' NOT NULL,
	"freight_payee" "freight_payee",
	"transporter_id" uuid,
	"freight_unit" "unit_code",
	"freight_km_x_10" integer,
	"freight_rate_paise" bigint,
	"freight_amount_paise" bigint DEFAULT 0 NOT NULL,
	"freight_billed" boolean DEFAULT false NOT NULL,
	"freight_gst_bp" integer DEFAULT 0 NOT NULL,
	"freight_cgst_paise" bigint DEFAULT 0 NOT NULL,
	"freight_sgst_paise" bigint DEFAULT 0 NOT NULL,
	"freight_igst_paise" bigint DEFAULT 0 NOT NULL,
	"royalty_line_paise" bigint DEFAULT 0 NOT NULL,
	"discount_paise" bigint DEFAULT 0 NOT NULL,
	"taxable_paise" bigint NOT NULL,
	"cgst_paise" bigint DEFAULT 0 NOT NULL,
	"sgst_paise" bigint DEFAULT 0 NOT NULL,
	"igst_paise" bigint DEFAULT 0 NOT NULL,
	"total_paise" bigint NOT NULL,
	"pricing_source" text DEFAULT 'device' NOT NULL,
	"pay_mode" "pay_mode" NOT NULL,
	"paid_now_paise" bigint DEFAULT 0 NOT NULL,
	"royalty_pass_id" uuid,
	"signed_at" timestamp with time zone,
	"signed_by" uuid,
	"signed_photo_id" uuid,
	"rejected_reason" text,
	"diverted_party_id" uuid,
	"diverted_site_id" uuid,
	"diverted_trip_id" uuid,
	"cancelled_reason" text,
	"cancelled_at" timestamp with time zone,
	"invoice_id" uuid,
	"reprint_count" smallint DEFAULT 0 NOT NULL
);
--> statement-breakpoint
ALTER TABLE "auth_account" ADD CONSTRAINT "auth_account_user_id_auth_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."auth_user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "auth_session" ADD CONSTRAINT "auth_session_user_id_auth_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."auth_user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "auth_two_factor" ADD CONSTRAINT "auth_two_factor_user_id_auth_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."auth_user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "freight_rates" ADD CONSTRAINT "freight_rates_transporter_id_parties_id_fk" FOREIGN KEY ("transporter_id") REFERENCES "public"."parties"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "party_opening_dues" ADD CONSTRAINT "party_opening_dues_party_id_parties_id_fk" FOREIGN KEY ("party_id") REFERENCES "public"."parties"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "party_sites" ADD CONSTRAINT "party_sites_party_id_parties_id_fk" FOREIGN KEY ("party_id") REFERENCES "public"."parties"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rates" ADD CONSTRAINT "rates_material_id_materials_id_fk" FOREIGN KEY ("material_id") REFERENCES "public"."materials"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rates" ADD CONSTRAINT "rates_party_id_parties_id_fk" FOREIGN KEY ("party_id") REFERENCES "public"."parties"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rates" ADD CONSTRAINT "rates_site_id_party_sites_id_fk" FOREIGN KEY ("site_id") REFERENCES "public"."party_sites"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vehicles" ADD CONSTRAINT "vehicles_owner_party_id_parties_id_fk" FOREIGN KEY ("owner_party_id") REFERENCES "public"."parties"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "invoice_lines" ADD CONSTRAINT "invoice_lines_invoice_id_invoices_id_fk" FOREIGN KEY ("invoice_id") REFERENCES "public"."invoices"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "support_case_logs" ADD CONSTRAINT "support_case_logs_case_id_support_cases_id_fk" FOREIGN KEY ("case_id") REFERENCES "public"."support_cases"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "devices" ADD CONSTRAINT "devices_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "memberships" ADD CONSTRAINT "memberships_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "plant_settings" ADD CONSTRAINT "plant_settings_plant_id_plants_id_fk" FOREIGN KEY ("plant_id") REFERENCES "public"."plants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "challan_series" ADD CONSTRAINT "challan_series_plant_id_plants_id_fk" FOREIGN KEY ("plant_id") REFERENCES "public"."plants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "device_number_blocks" ADD CONSTRAINT "device_number_blocks_series_id_challan_series_id_fk" FOREIGN KEY ("series_id") REFERENCES "public"."challan_series"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "device_number_blocks" ADD CONSTRAINT "device_number_blocks_device_id_devices_id_fk" FOREIGN KEY ("device_id") REFERENCES "public"."devices"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "server_challan_counters" ADD CONSTRAINT "server_challan_counters_series_id_challan_series_id_fk" FOREIGN KEY ("series_id") REFERENCES "public"."challan_series"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "trip_items" ADD CONSTRAINT "trip_items_trip_id_trips_id_fk" FOREIGN KEY ("trip_id") REFERENCES "public"."trips"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "auth_account_user" ON "auth_account" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "auth_session_user" ON "auth_session" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "auth_two_factor_secret" ON "auth_two_factor" USING btree ("secret");--> statement-breakpoint
CREATE INDEX "auth_two_factor_user" ON "auth_two_factor" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "auth_verification_identifier" ON "auth_verification" USING btree ("identifier");--> statement-breakpoint
CREATE INDEX "freight_rates_seq" ON "freight_rates" USING btree ("account_id","server_seq");--> statement-breakpoint
CREATE INDEX "materials_seq" ON "materials" USING btree ("account_id","server_seq");--> statement-breakpoint
CREATE INDEX "parties_type_name" ON "parties" USING btree ("account_id","type","name");--> statement-breakpoint
CREATE UNIQUE INDEX "parties_phone" ON "parties" USING btree ("account_id","type","phone") WHERE phone is not null and deleted_at is null;--> statement-breakpoint
CREATE INDEX "parties_seq" ON "parties" USING btree ("account_id","server_seq");--> statement-breakpoint
CREATE INDEX "party_opening_dues_party" ON "party_opening_dues" USING btree ("party_id");--> statement-breakpoint
CREATE INDEX "party_opening_dues_seq" ON "party_opening_dues" USING btree ("account_id","server_seq");--> statement-breakpoint
CREATE INDEX "party_sites_party" ON "party_sites" USING btree ("party_id");--> statement-breakpoint
CREATE INDEX "party_sites_seq" ON "party_sites" USING btree ("account_id","server_seq");--> statement-breakpoint
CREATE INDEX "rates_lookup" ON "rates" USING btree ("account_id","material_id","party_id","site_id","effective_from" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "rates_seq" ON "rates" USING btree ("account_id","server_seq");--> statement-breakpoint
CREATE UNIQUE INDEX "vehicles_reg" ON "vehicles" USING btree ("account_id","reg_no") WHERE deleted_at is null;--> statement-breakpoint
CREATE INDEX "vehicles_seq" ON "vehicles" USING btree ("account_id","server_seq");--> statement-breakpoint
CREATE INDEX "cash_postings_plant_date" ON "cash_postings" USING btree ("account_id","plant_id","business_date");--> statement-breakpoint
CREATE INDEX "cash_postings_source" ON "cash_postings" USING btree ("source_type","source_id");--> statement-breakpoint
CREATE INDEX "cash_postings_seq" ON "cash_postings" USING btree ("account_id","server_seq");--> statement-breakpoint
CREATE INDEX "cash_transfers_plant_date" ON "cash_transfers" USING btree ("account_id","plant_id","business_date");--> statement-breakpoint
CREATE INDEX "cash_transfers_seq" ON "cash_transfers" USING btree ("account_id","server_seq");--> statement-breakpoint
CREATE INDEX "day_closings_seq" ON "day_closings" USING btree ("account_id","server_seq");--> statement-breakpoint
CREATE INDEX "expenses_plant_date" ON "expenses" USING btree ("account_id","plant_id","business_date");--> statement-breakpoint
CREATE INDEX "expenses_seq" ON "expenses" USING btree ("account_id","server_seq");--> statement-breakpoint
CREATE INDEX "invoice_lines_invoice" ON "invoice_lines" USING btree ("invoice_id");--> statement-breakpoint
CREATE UNIQUE INDEX "il_item" ON "invoice_lines" USING btree ("trip_item_id") WHERE line_kind = 'material' and deleted_at is null;--> statement-breakpoint
CREATE UNIQUE INDEX "il_freight" ON "invoice_lines" USING btree ("trip_id") WHERE line_kind = 'freight' and deleted_at is null;--> statement-breakpoint
CREATE UNIQUE INDEX "il_royalty" ON "invoice_lines" USING btree ("trip_id") WHERE line_kind = 'royalty' and deleted_at is null;--> statement-breakpoint
CREATE INDEX "invoice_lines_seq" ON "invoice_lines" USING btree ("account_id","server_seq");--> statement-breakpoint
CREATE INDEX "invoice_series_seq" ON "invoice_series" USING btree ("account_id","server_seq");--> statement-breakpoint
CREATE UNIQUE INDEX "invoices_no" ON "invoices" USING btree ("account_id","invoice_no");--> statement-breakpoint
CREATE INDEX "invoices_party_date" ON "invoices" USING btree ("account_id","party_id","invoice_date");--> statement-breakpoint
CREATE INDEX "invoices_seq" ON "invoices" USING btree ("account_id","server_seq");--> statement-breakpoint
CREATE INDEX "party_postings_party_date" ON "party_postings" USING btree ("account_id","party_id","business_date");--> statement-breakpoint
CREATE INDEX "party_postings_source" ON "party_postings" USING btree ("source_type","source_id");--> statement-breakpoint
CREATE INDEX "party_postings_seq" ON "party_postings" USING btree ("account_id","server_seq");--> statement-breakpoint
CREATE INDEX "payments_plant_date" ON "payments" USING btree ("account_id","plant_id","business_date");--> statement-breakpoint
CREATE INDEX "payments_trip" ON "payments" USING btree ("trip_id") WHERE trip_id is not null;--> statement-breakpoint
CREATE INDEX "payments_seq" ON "payments" USING btree ("account_id","server_seq");--> statement-breakpoint
CREATE INDEX "boulder_entries_plant_date" ON "boulder_entries" USING btree ("account_id","plant_id","business_date");--> statement-breakpoint
CREATE INDEX "boulder_entries_seq" ON "boulder_entries" USING btree ("account_id","server_seq");--> statement-breakpoint
CREATE INDEX "production_entries_seq" ON "production_entries" USING btree ("account_id","server_seq");--> statement-breakpoint
CREATE UNIQUE INDEX "royalty_pass_no" ON "royalty_passes" USING btree ("account_id","pass_no") WHERE deleted_at is null;--> statement-breakpoint
CREATE INDEX "royalty_passes_plant_issued" ON "royalty_passes" USING btree ("account_id","plant_id","issued_at");--> statement-breakpoint
CREATE INDEX "royalty_passes_seq" ON "royalty_passes" USING btree ("account_id","server_seq");--> statement-breakpoint
CREATE INDEX "royalty_purchases_plant_date" ON "royalty_purchases" USING btree ("account_id","plant_id","business_date");--> statement-breakpoint
CREATE INDEX "royalty_purchases_seq" ON "royalty_purchases" USING btree ("account_id","server_seq");--> statement-breakpoint
CREATE INDEX "stock_adjustments_seq" ON "stock_adjustments" USING btree ("account_id","server_seq");--> statement-breakpoint
CREATE INDEX "stock_postings_material_date" ON "stock_postings" USING btree ("account_id","plant_id","material_id","business_date");--> statement-breakpoint
CREATE INDEX "stock_postings_source" ON "stock_postings" USING btree ("source_type","source_id");--> statement-breakpoint
CREATE INDEX "stock_postings_seq" ON "stock_postings" USING btree ("account_id","server_seq");--> statement-breakpoint
CREATE INDEX "attachments_owner" ON "attachments" USING btree ("owner_type","owner_id");--> statement-breakpoint
CREATE INDEX "attachments_seq" ON "attachments" USING btree ("account_id","server_seq");--> statement-breakpoint
CREATE INDEX "audit_log_entity" ON "audit_log" USING btree ("account_id","entity","entity_id");--> statement-breakpoint
CREATE INDEX "audit_log_at" ON "audit_log" USING btree ("account_id","at" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "audit_log_trace" ON "audit_log" USING btree ("trace_id") WHERE trace_id is not null;--> statement-breakpoint
CREATE INDEX "ocr_results_seq" ON "ocr_results" USING btree ("account_id","server_seq");--> statement-breakpoint
CREATE UNIQUE INDEX "support_case_logs_dedupe" ON "support_case_logs" USING btree ("case_id","device_id","device_seq") WHERE device_seq is not null;--> statement-breakpoint
CREATE INDEX "support_case_logs_case_time" ON "support_case_logs" USING btree ("case_id","device_at");--> statement-breakpoint
CREATE INDEX "support_case_logs_entities" ON "support_case_logs" USING gin ("entity_ids");--> statement-breakpoint
CREATE INDEX "support_cases_touched" ON "support_cases" USING gin ("touched_entity_ids");--> statement-breakpoint
CREATE INDEX "sync_ops_trace" ON "sync_ops" USING btree ("trace_id") WHERE trace_id is not null;--> statement-breakpoint
CREATE INDEX "tombstones_seq" ON "tombstones" USING btree ("account_id","server_seq");--> statement-breakpoint
CREATE INDEX "devices_seq" ON "devices" USING btree ("account_id","server_seq");--> statement-breakpoint
CREATE INDEX "memberships_seq" ON "memberships" USING btree ("account_id","server_seq");--> statement-breakpoint
CREATE INDEX "plant_settings_seq" ON "plant_settings" USING btree ("account_id","server_seq");--> statement-breakpoint
CREATE UNIQUE INDEX "plants_code" ON "plants" USING btree ("account_id","code") WHERE deleted_at is null;--> statement-breakpoint
CREATE INDEX "plants_seq" ON "plants" USING btree ("account_id","server_seq");--> statement-breakpoint
CREATE UNIQUE INDEX "challan_series_kind" ON "challan_series" USING btree ("plant_id","gst","royalty") WHERE deleted_at is null;--> statement-breakpoint
CREATE INDEX "challan_series_seq" ON "challan_series" USING btree ("account_id","server_seq");--> statement-breakpoint
CREATE INDEX "device_number_blocks_series" ON "device_number_blocks" USING btree ("series_id","end_no" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "device_number_blocks_seq" ON "device_number_blocks" USING btree ("account_id","server_seq");--> statement-breakpoint
CREATE INDEX "trip_items_trip" ON "trip_items" USING btree ("trip_id");--> statement-breakpoint
CREATE INDEX "trip_items_seq" ON "trip_items" USING btree ("account_id","server_seq");--> statement-breakpoint
CREATE UNIQUE INDEX "trips_challan" ON "trips" USING btree ("account_id","challan_no");--> statement-breakpoint
CREATE UNIQUE INDEX "trips_pass" ON "trips" USING btree ("account_id","royalty_pass_id") WHERE royalty_pass_id is not null and deleted_at is null and status not in ('cancelled','rejected');--> statement-breakpoint
CREATE INDEX "trips_plant_date" ON "trips" USING btree ("account_id","plant_id","business_date");--> statement-breakpoint
CREATE INDEX "trips_party_date" ON "trips" USING btree ("account_id","party_id","business_date");--> statement-breakpoint
CREATE INDEX "trips_seq" ON "trips" USING btree ("account_id","server_seq");--> statement-breakpoint
CREATE INDEX "trips_open_status" ON "trips" USING btree ("account_id","status") WHERE status in ('printed','entered');