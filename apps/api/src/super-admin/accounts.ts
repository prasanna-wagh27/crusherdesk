import { type Db, schema, type Tx, withTenant } from "@crusherdesk/db";
import {
  AppError,
  CommercialPlan,
  CompanyCode,
  ConsoleAccountStatus,
  companyCodeCandidates,
  Language,
  newId,
  ONBOARDING_STAGES,
  type OnboardingStage,
  type PlanCode,
} from "@crusherdesk/shared";
import { and, asc, eq, isNull, sql } from "drizzle-orm";
import { z } from "zod";
import { PHONE_E164_IN } from "../auth.ts";
import type { AdminCtx } from "./tx.ts";
import { superAdminTx } from "./tx.ts";

/** Plant limits and the Phase 1 plan code (which existing limits read) per commercial plan. */
const PLAN_DEFAULTS: Record<CommercialPlan, { plan: PlanCode; maxPlants: number }> = {
  starter: { plan: "single_plant", maxPlants: 1 },
  growth: { plan: "multi_plant", maxPlants: 3 },
  multi_plant: { plan: "multi_plant", maxPlants: 3 },
};

const date = z.iso.date();

export const CreateCompanyBody = z
  .object({
    name: z.string().trim().min(1).max(120),
    company_code: CompanyCode.optional(),
    contact_phone: z.string().regex(PHONE_E164_IN),
    contact_email: z.email().max(200).optional(),
    city: z.string().trim().max(80).optional(),
    dealer_id: z.uuid().nullish(),
    plan_code: CommercialPlan,
    status: z.enum(["trial", "active"]).default("trial"),
    trial_ends_at: date.nullish(),
    renews_on: date.nullish(),
    max_plants: z.number().int().min(1).max(20).optional(),
    max_devices: z.number().int().min(1).max(500).nullish(),
    default_language: Language.default("mr"),
    internal_notes: z.string().max(2000).nullish(),
  })
  .strict();

export const UpdateSubscriptionBody = z
  .object({
    company_code: CompanyCode,
    status: ConsoleAccountStatus,
    plan_code: CommercialPlan,
    trial_ends_at: date.nullable(),
    renews_on: date.nullable(),
    max_plants: z.number().int().min(1).max(20),
    max_devices: z.number().int().min(1).max(500).nullable(),
    dealer_id: z.uuid().nullable(),
    internal_notes: z.string().max(2000).nullable(),
    reason_note: z.string().trim().max(500).optional(),
  })
  .partial()
  .strict()
  .refine((b) => Object.keys(b).some((k) => k !== "reason_note"), { message: "empty" });

export const DirectoryQuery = z.object({
  q: z.string().trim().max(80).optional(),
  status: z.enum(["trial", "active", "grace", "read_only", "suspended", "closed"]).optional(),
  dealer_id: z.uuid().optional(),
});

const isUniqueViolation = (err: unknown, constraint: string) => {
  const e = (err as { cause?: unknown }).cause ?? err;
  const pg = e as { code?: string; constraint?: string };
  return pg.code === "23505" && pg.constraint === constraint;
};

const codeTaken = () => new AppError("duplicate_key", { fields: ["body/company_code"] });

async function isCodeTaken(db: Db | Tx, code: string): Promise<boolean> {
  const r = await db.execute<{ taken: boolean }>(sql`select company_code_taken(${code}) as taken`);
  return r.rows[0]?.taken === true;
}

/** Suggests the first free company code for a business name (Step 1 helper). */
export async function suggestCompanyCode(db: Db, name: string): Promise<string> {
  for (const c of companyCodeCandidates(name)) if (!(await isCodeTaken(db, c))) return c;
  throw new AppError("duplicate_key", { fields: ["company_code"] });
}

/**
 * Runs `insert(code)` with the given code, or a suggested one. A suggested code can be taken by
 * a company created at the same moment; then the next free one is tried (five attempts).
 * A code the admin typed is never swapped: its conflict is `duplicate_key`.
 */
export async function withCompanyCode<T>(
  db: Db,
  name: string,
  explicit: string | undefined,
  insert: (code: string) => Promise<T>,
): Promise<T> {
  let code = explicit ?? (await suggestCompanyCode(db, name));
  for (let attempt = 1; ; attempt++) {
    try {
      return await insert(code);
    } catch (err) {
      if (!isUniqueViolation(err, "accounts_company_code")) throw err;
      if (explicit || attempt >= 5) throw codeTaken();
      code = await suggestCompanyCode(db, name);
    }
  }
}

/** Moves onboarding forward only: a later step never pulls a company back to an earlier stage. */
export async function advanceStage(tx: Tx, accountId: string, to: OnboardingStage): Promise<OnboardingStage> {
  const [a] = await tx
    .select({ stage: schema.accounts.onboardingStage })
    .from(schema.accounts)
    .where(eq(schema.accounts.id, accountId));
  const current = a!.stage as OnboardingStage;
  if (ONBOARDING_STAGES.indexOf(to) <= ONBOARDING_STAGES.indexOf(current)) return current;
  await tx.update(schema.accounts).set({ onboardingStage: to }).where(eq(schema.accounts.id, accountId));
  return to;
}

type AccountRow = typeof schema.accounts.$inferSelect;

const presentAccount = (a: AccountRow) => ({
  id: a.id,
  name: a.name,
  company_code: a.companyCode,
  status: a.status,
  onboarding_stage: a.onboardingStage,
  plan_code: a.planCode,
  max_plants: a.maxPlants,
  max_devices: a.maxDevices,
  trial_ends_at: a.trialEndsAt,
  renews_on: a.renewsOn,
  dealer_id: a.dealerId,
  contact_phone: a.contactPhone,
  contact_email: a.contactEmail,
  city: a.city,
  default_language: a.defaultLanguage,
  internal_notes: a.internalNotes,
  owner_user_id: a.ownerUserId,
  created_at: a.createdAt.toISOString(),
});

/** Step 1: the company, its code, plan, limits and dealer. Onboarding starts at company_created. */
export async function createCompany(db: Db, ctx: AdminCtx, b: z.infer<typeof CreateCompanyBody>) {
  if (b.company_code && (await isCodeTaken(db, b.company_code))) throw codeTaken();
  const defaults = PLAN_DEFAULTS[b.plan_code];
  return withCompanyCode(db, b.name, b.company_code, (companyCode) => {
    const id = newId();
    return superAdminTx(
      db,
      ctx,
      id,
      { action: "account.create", targetCompanyCode: companyCode, metadata: { plan_code: b.plan_code } },
      async (tx, audit) => {
        if (b.dealer_id) await assertDealer(tx, b.dealer_id);
        const [a] = await tx
          .insert(schema.accounts)
          .values({
            id,
            name: b.name,
            companyCode,
            plan: defaults.plan,
            planCode: b.plan_code,
            maxPlants: b.max_plants ?? defaults.maxPlants,
            maxDevices: b.max_devices ?? null,
            status: b.status,
            trialEndsAt: b.trial_ends_at ?? null,
            renewsOn: b.renews_on ?? null,
            dealerId: b.dealer_id ?? null,
            defaultLanguage: b.default_language,
            contactPhone: b.contact_phone,
            contactEmail: b.contact_email ?? null,
            city: b.city ?? null,
            internalNotes: b.internal_notes ?? null,
            onboardingStage: "company_created",
          })
          .returning();
        audit.tenant({ entity: "accounts", entityId: id, action: "create" });
        return presentAccount(a!);
      },
    );
  });
}

async function assertDealer(tx: Tx, dealerId: string) {
  const [d] = await tx
    .select({ id: schema.dealers.id })
    .from(schema.dealers)
    .where(eq(schema.dealers.id, dealerId));
  if (!d) throw new AppError("validation", { fields: ["body/dealer_id"] });
}

/** Directory across all companies (definer function: directory columns only). */
export async function listCompanies(db: Db, q: z.infer<typeof DirectoryQuery>) {
  const r = await db.execute<{
    id: string;
    name: string;
    company_code: string;
    status: string;
    onboarding_stage: string;
    plan_code: string;
    dealer_id: string | null;
    renews_on: string | null;
    trial_ends_at: string | null;
    contact_phone: string | null;
    owner_phone: string | null;
    city: string | null;
    created_at: string | Date;
  }>(
    sql`select * from sa_account_directory(${q.q || null}, ${q.status ?? null}, ${q.dealer_id ?? null}::uuid)`,
  );
  return {
    accounts: r.rows.map((row) => ({
      ...row,
      created_at: new Date(row.created_at).toISOString(),
    })),
  };
}

async function loadAccount(tx: Tx, id: string): Promise<AccountRow> {
  const [a] = await tx.select().from(schema.accounts).where(eq(schema.accounts.id, id));
  if (!a) throw new AppError("not_found", { entity: "account" });
  return a;
}

async function hasTransactions(tx: Tx, accountId: string): Promise<boolean> {
  const r = await tx.execute<{ any: boolean }>(
    sql`select exists (select 1 from trips where account_id = ${accountId})
          or exists (select 1 from invoices where account_id = ${accountId}) as any`,
  );
  return r.rows[0]?.any === true;
}

/** Company detail for the workspace header and the resumable onboarding wizard. */
export async function getCompany(db: Db, id: string) {
  return withTenant(db, id, async (tx) => {
    const a = await loadAccount(tx, id);
    const plants = await tx
      .select({
        id: schema.plants.id,
        name: schema.plants.name,
        code: schema.plants.code,
        gstin: schema.plants.gstin,
        address: schema.plants.address,
        gst_enabled: schema.plantSettings.gstEnabled,
        challan_lang: schema.plantSettings.challanLang,
      })
      .from(schema.plants)
      .leftJoin(schema.plantSettings, eq(schema.plantSettings.plantId, schema.plants.id))
      .where(and(eq(schema.plants.accountId, id), isNull(schema.plants.deletedAt)))
      .orderBy(asc(schema.plants.code));
    const members = await tx
      .select({
        user_id: schema.users.id,
        name: schema.users.name,
        phone: schema.users.phone,
        role: schema.memberships.role,
        plant_ids: schema.memberships.plantIds,
        hide_money: schema.memberships.hideMoney,
        active: schema.memberships.active,
        must_change_password: schema.users.mustChangePassword,
      })
      .from(schema.memberships)
      .innerJoin(schema.users, eq(schema.users.id, schema.memberships.userId))
      .where(eq(schema.memberships.accountId, id))
      .orderBy(asc(schema.memberships.createdAt));
    return {
      account: presentAccount(a),
      plants,
      members,
      has_transactions: await hasTransactions(tx, id),
    };
  });
}

/**
 * Plan, status, limits, dealer and notes. Suspending needs a fresh TOTP code (`stepUp`), and the
 * company code is frozen (`locked`, 409) once the company has any trip or invoice.
 */
export async function updateSubscription(
  db: Db,
  ctx: AdminCtx,
  id: string,
  b: z.infer<typeof UpdateSubscriptionBody>,
  stepUp: () => Promise<void>,
) {
  if (b.status === "suspended") await stepUp();
  try {
    return await superAdminTx(db, ctx, id, { action: "account.subscription" }, async (tx, audit) => {
      const before = await loadAccount(tx, id);
      if (b.company_code !== undefined && b.company_code !== before.companyCode) {
        if (await hasTransactions(tx, id)) throw new AppError("locked", { reason: "company_code_locked" });
        if (await isCodeTaken(tx, b.company_code)) throw codeTaken();
      }
      if (b.dealer_id) await assertDealer(tx, b.dealer_id);
      const plan = b.plan_code ? PLAN_DEFAULTS[b.plan_code].plan : undefined;
      const [after] = await tx
        .update(schema.accounts)
        .set({
          ...(b.company_code !== undefined && { companyCode: b.company_code }),
          ...(b.status !== undefined && { status: b.status }),
          ...(b.plan_code !== undefined && { planCode: b.plan_code, plan }),
          ...(b.trial_ends_at !== undefined && { trialEndsAt: b.trial_ends_at }),
          ...(b.renews_on !== undefined && { renewsOn: b.renews_on }),
          ...(b.max_plants !== undefined && { maxPlants: b.max_plants }),
          ...(b.max_devices !== undefined && { maxDevices: b.max_devices }),
          ...(b.dealer_id !== undefined && { dealerId: b.dealer_id }),
          ...(b.internal_notes !== undefined && { internalNotes: b.internal_notes }),
        })
        .where(eq(schema.accounts.id, id))
        .returning();
      // Codes and flags only (no notes text) in both trails.
      const changed = Object.keys(b).filter((k) => k !== "reason_note" && k !== "internal_notes");
      const snapshot = (a: AccountRow) => ({
        company_code: a.companyCode,
        status: a.status,
        plan_code: a.planCode,
        max_plants: a.maxPlants,
        max_devices: a.maxDevices,
      });
      audit.set({
        targetCompanyCode: after!.companyCode,
        reasonCode: b.status === "suspended" ? "suspend" : null,
        reasonNote: b.reason_note ?? null,
        metadata: { changed, from_status: before.status, to_status: after!.status },
      });
      audit.tenant({
        entity: "accounts",
        entityId: id,
        action: "update",
        old: snapshot(before),
        new: snapshot(after!),
      });
      return presentAccount(after!);
    });
  } catch (err) {
    if (isUniqueViolation(err, "accounts_company_code")) throw codeTaken();
    throw err;
  }
}

// --- dealers ---

export const CreateDealerBody = z
  .object({
    name: z.string().trim().min(1).max(120),
    region: z.string().trim().max(80).optional(),
    phone: z.string().regex(PHONE_E164_IN).optional(),
    commission_notes: z.string().max(1000).optional(),
  })
  .strict();

type DealerRow = typeof schema.dealers.$inferSelect;
const presentDealer = (d: DealerRow) => ({
  id: d.id,
  name: d.name,
  region: d.region,
  phone: d.phone,
  commission_notes: d.commissionNotes,
  is_active: d.isActive,
  created_at: d.createdAt.toISOString(),
});

export async function listDealers(db: Db) {
  const [rows, referrals] = await Promise.all([
    db.select().from(schema.dealers).orderBy(asc(schema.dealers.name)),
    db.execute<{ dealer_id: string; company_code: string; status: string }>(
      sql`select dealer_id, company_code, status from sa_dealer_referrals()`,
    ),
  ]);
  return {
    dealers: rows.map((d) => {
      const mine = referrals.rows.filter((r) => r.dealer_id === d.id);
      const count = (status: string) => mine.filter((r) => r.status === status).length;
      return {
        ...presentDealer(d),
        referred: {
          total: mine.length,
          active: count("active"),
          trial: count("trial"),
          suspended: count("suspended"),
        },
        company_codes: mine.map((r) => r.company_code),
      };
    }),
  };
}

export async function createDealer(db: Db, ctx: AdminCtx, b: z.infer<typeof CreateDealerBody>) {
  return superAdminTx(db, ctx, null, { action: "dealer.create" }, async (tx, audit) => {
    const [d] = await tx
      .insert(schema.dealers)
      .values({
        id: newId(),
        name: b.name,
        region: b.region ?? null,
        phone: b.phone ?? null,
        commissionNotes: b.commission_notes ?? null,
      })
      .returning();
    audit.set({ metadata: { dealer_id: d!.id } });
    return presentDealer(d!);
  });
}
