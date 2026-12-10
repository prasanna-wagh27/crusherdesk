CREATE TABLE "dealers" (
	"id" uuid PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"region" text,
	"phone" text,
	"commission_notes" text,
	"is_active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "super_admin_audit_log" (
	"id" uuid PRIMARY KEY NOT NULL,
	"super_admin_id" uuid,
	"action" text NOT NULL,
	"target_account_id" uuid,
	"target_company_code" text,
	"target_user_id" uuid,
	"reason_code" text,
	"reason_note" text,
	"metadata_json" jsonb,
	"ip_address" text,
	"user_agent" text,
	"trace_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "super_admins" (
	"id" uuid PRIMARY KEY NOT NULL,
	"email" text NOT NULL,
	"name" text NOT NULL,
	"password_hash" text NOT NULL,
	"role" text NOT NULL,
	"totp_secret_enc" text NOT NULL,
	"totp_enabled" boolean DEFAULT true NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	"last_login_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "super_admins_role_chk" CHECK (role in ('owner','onboarding','support','billing'))
);
--> statement-breakpoint
ALTER TABLE "accounts" ALTER COLUMN "owner_user_id" DROP NOT NULL;--> statement-breakpoint
-- Existing rows: a code from creation order (CD0001, CD0002, ...), already live, plan from plan.
ALTER TABLE "accounts" ADD COLUMN "company_code" varchar(6);--> statement-breakpoint
UPDATE "accounts" a SET "company_code" = 'CD' || lpad(n.rn::text, 4, '0')
  FROM (SELECT id, row_number() OVER (ORDER BY created_at, id) AS rn FROM "accounts") n
  WHERE a.id = n.id;--> statement-breakpoint
ALTER TABLE "accounts" ALTER COLUMN "company_code" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "accounts" ADD COLUMN "onboarding_stage" text DEFAULT 'live' NOT NULL;--> statement-breakpoint
ALTER TABLE "accounts" ALTER COLUMN "onboarding_stage" SET DEFAULT 'company_created';--> statement-breakpoint
ALTER TABLE "accounts" ADD COLUMN "plan_code" text DEFAULT 'starter' NOT NULL;--> statement-breakpoint
UPDATE "accounts" SET "plan_code" = 'multi_plant' WHERE "plan" = 'multi_plant';--> statement-breakpoint
ALTER TABLE "accounts" ADD COLUMN "trial_ends_at" date;--> statement-breakpoint
ALTER TABLE "accounts" ADD COLUMN "max_devices" smallint;--> statement-breakpoint
ALTER TABLE "accounts" ADD COLUMN "internal_notes" text;--> statement-breakpoint
ALTER TABLE "accounts" ADD COLUMN "contact_phone" text;--> statement-breakpoint
ALTER TABLE "accounts" ADD COLUMN "contact_email" text;--> statement-breakpoint
ALTER TABLE "accounts" ADD COLUMN "city" text;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "must_change_password" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "super_admin_audit_log" ADD CONSTRAINT "super_admin_audit_log_super_admin_id_super_admins_id_fk" FOREIGN KEY ("super_admin_id") REFERENCES "public"."super_admins"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "super_admin_audit_log_at" ON "super_admin_audit_log" USING btree ("created_at" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "super_admin_audit_log_account" ON "super_admin_audit_log" USING btree ("target_account_id","created_at" DESC NULLS LAST);--> statement-breakpoint
CREATE UNIQUE INDEX "super_admins_email" ON "super_admins" USING btree (lower("email"));--> statement-breakpoint
-- accounts.dealer_id had no table to point at: keep any ids already recorded as dealers.
INSERT INTO "dealers" ("id", "name") SELECT DISTINCT "dealer_id", 'Imported dealer' FROM "accounts" WHERE "dealer_id" IS NOT NULL;--> statement-breakpoint
ALTER TABLE "accounts" ADD CONSTRAINT "accounts_dealer_id_dealers_id_fk" FOREIGN KEY ("dealer_id") REFERENCES "public"."dealers"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "accounts_company_code" ON "accounts" USING btree (lower("company_code"));--> statement-breakpoint
ALTER TABLE "accounts" ADD CONSTRAINT "accounts_company_code_chk" CHECK (company_code ~ '^[A-Z0-9]{3,6}$' and company_code not in ('ADMIN','OUTGRD','SYS','TEST'));--> statement-breakpoint
ALTER TABLE "accounts" ADD CONSTRAINT "accounts_onboarding_stage_chk" CHECK (onboarding_stage in ('company_created','plants_added','team_created','masters_imported','live'));--> statement-breakpoint
ALTER TABLE "accounts" ADD CONSTRAINT "accounts_plan_code_chk" CHECK (plan_code in ('starter','growth','multi_plant'));--> statement-breakpoint
ALTER TABLE "accounts" ADD CONSTRAINT "accounts_status_chk" CHECK (status in ('trial','active','grace','read_only','suspended','closed'));--> statement-breakpoint

-- Hand-written: grants and definer functions (drizzle-kit cannot express them).
-- Super-admin tables are global (no account_id, so no RLS) and reached only via /v1/super-admin/*.
GRANT SELECT, INSERT, UPDATE ON dealers, super_admins TO app_user;
--> statement-breakpoint
-- The super-admin audit trail is append-only for the app role, like audit_log.
GRANT SELECT, INSERT ON super_admin_audit_log TO app_user;
--> statement-breakpoint
REVOKE UPDATE, DELETE, TRUNCATE ON super_admin_audit_log FROM app_user;
--> statement-breakpoint

-- Session → tenant lookup now also returns the company code (login disambiguation when one
-- phone belongs to several accounts) and the account status (suspended accounts are refused).
DROP FUNCTION member_accounts(text);
--> statement-breakpoint
CREATE FUNCTION member_accounts(p_auth_user_id text)
  RETURNS TABLE (account_id uuid, user_id uuid, active boolean, company_code text, account_status text)
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
  AS $$
    SELECT m.account_id, u.id, m.active, a.company_code::text, a.status
    FROM users u
    JOIN memberships m ON m.user_id = u.id
    JOIN accounts a ON a.id = m.account_id
    WHERE u.auth_user_id = p_auth_user_id
  $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION member_accounts(text) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION member_accounts(text) TO app_user;
--> statement-breakpoint

-- Company directory for the super-admin console. accounts is under RLS, so the cross-tenant
-- list comes from this definer function: directory columns only, no business data.
CREATE FUNCTION sa_account_directory(p_q text, p_status text, p_dealer uuid)
  RETURNS TABLE (
    id uuid, name text, company_code text, status text, onboarding_stage text, plan_code text,
    dealer_id uuid, renews_on date, trial_ends_at date, contact_phone text, owner_phone text,
    city text, created_at timestamptz
  )
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
  AS $$
    SELECT a.id, a.name, a.company_code::text, a.status, a.onboarding_stage, a.plan_code,
      a.dealer_id, a.renews_on, a.trial_ends_at, a.contact_phone, u.phone, a.city, a.created_at
    FROM accounts a LEFT JOIN users u ON u.id = a.owner_user_id
    WHERE (p_status IS NULL OR a.status = p_status)
      AND (p_dealer IS NULL OR a.dealer_id = p_dealer)
      AND (p_q IS NULL
        OR a.company_code ILIKE p_q || '%'
        OR a.name ILIKE '%' || p_q || '%'
        OR a.contact_phone LIKE '%' || p_q || '%'
        OR u.phone LIKE '%' || p_q || '%')
    ORDER BY a.created_at DESC
    LIMIT 500
  $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION sa_account_directory(text, text, uuid) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION sa_account_directory(text, text, uuid) TO app_user;
--> statement-breakpoint

-- Whether a company code is in use by any account (case-insensitive), for the suggest helper.
CREATE FUNCTION company_code_taken(p_code text) RETURNS boolean
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
  AS $$ SELECT EXISTS (SELECT 1 FROM accounts WHERE lower(company_code) = lower(p_code)) $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION company_code_taken(text) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION company_code_taken(text) TO app_user;
