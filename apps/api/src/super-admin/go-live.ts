import { type Db, schema, type Tx, withTenant } from "@crusherdesk/db";
import { AppError, CompanyCode } from "@crusherdesk/shared";
import { and, count, eq, isNotNull, isNull, ne, or } from "drizzle-orm";
import type { ImportEntity } from "../import/entities.ts";
import { commitImport, dryRun } from "../import/service.ts";
import type { Jobs } from "../jobs.ts";
import { advanceStage } from "./accounts.ts";
import type { AdminCtx } from "./tx.ts";
import { type Reason, type WorkspaceAccount, workspaceWrite } from "./workspace.ts";

// Onboarding steps 4 and 6 (docs/spec/admin-panel.md §3): masters import and go-live.

export interface ReadinessCheck {
  key: "company_code" | "plant" | "company_admin" | "material" | "customer" | "device";
  ok: boolean;
  /** A device is shown in the checklist but never blocks go-live (the cabin phone may arrive later). */
  required: boolean;
  count?: number;
}

export async function readinessChecks(tx: Tx, account: WorkspaceAccount): Promise<ReadinessCheck[]> {
  const id = account.id;
  const [plants] = await tx
    .select({ n: count() })
    .from(schema.plants)
    .innerJoin(schema.plantSettings, eq(schema.plantSettings.plantId, schema.plants.id))
    .where(
      and(
        eq(schema.plants.accountId, id),
        isNull(schema.plants.deletedAt),
        or(
          eq(schema.plantSettings.gstEnabled, false),
          and(
            isNotNull(schema.plants.gstin),
            ne(schema.plants.gstin, ""),
            isNotNull(schema.plants.address),
            ne(schema.plants.address, ""),
          ),
        ),
      ),
    );
  const [owners] = await tx
    .select({ n: count() })
    .from(schema.memberships)
    .where(
      and(
        eq(schema.memberships.accountId, id),
        eq(schema.memberships.role, "owner"),
        eq(schema.memberships.active, true),
      ),
    );
  const [materials] = await tx
    .select({ n: count() })
    .from(schema.materials)
    .where(and(eq(schema.materials.accountId, id), isNull(schema.materials.deletedAt)));
  const [customers] = await tx
    .select({ n: count() })
    .from(schema.parties)
    .where(
      and(
        eq(schema.parties.accountId, id),
        eq(schema.parties.type, "customer"),
        isNull(schema.parties.deletedAt),
      ),
    );
  const [devices] = await tx
    .select({ n: count() })
    .from(schema.devices)
    .where(
      and(
        eq(schema.devices.accountId, id),
        isNotNull(schema.devices.code),
        isNull(schema.devices.revokedAt),
        isNull(schema.devices.deletedAt),
      ),
    );
  const n = (r: { n: number } | undefined) => Number(r?.n ?? 0);
  return [
    { key: "company_code", ok: CompanyCode.safeParse(account.code).success, required: true },
    { key: "plant", ok: n(plants) > 0, required: true, count: n(plants) },
    { key: "company_admin", ok: n(owners) > 0, required: true, count: n(owners) },
    { key: "material", ok: n(materials) > 0, required: true, count: n(materials) },
    { key: "customer", ok: n(customers) > 0, required: true, count: n(customers) },
    { key: "device", ok: n(devices) > 0, required: false, count: n(devices) },
  ];
}

export async function readiness(db: Db, account: WorkspaceAccount) {
  const checks = await withTenant(db, account.id, (tx) => readinessChecks(tx, account));
  return { ready: checks.every((c) => c.ok || !c.required), checks, onboarding_stage: account.stage };
}

/** Step 6: every required check must pass, then the company is live. Resumable and idempotent. */
export async function markLive(
  deps: { db: Db; jobs: Jobs },
  ctx: AdminCtx,
  account: WorkspaceAccount,
  reason: Reason,
) {
  return workspaceWrite(deps, ctx, account, reason, "mark_live", async (w) => {
    const checks = await readinessChecks(w.tx, account);
    const failing = checks.filter((c) => c.required && !c.ok).map((c) => c.key);
    if (failing.length > 0) throw new AppError("locked", { reason: "not_ready", failing });
    const stage = await advanceStage(w.tx, account.id, "live");
    w.audit.set({ metadata: { checks: checks.map((c) => `${c.key}:${c.ok ? 1 : 0}`) } });
    w.audit.tenant({ entity: "accounts", entityId: account.id, action: "go_live" });
    return { onboarding_stage: stage, checks };
  });
}

/** Step 4 dry run: the workbook is validated row by row and stored for commit (nothing is applied). */
export async function importDryRun(
  deps: { db: Db; jobs: Jobs },
  ctx: AdminCtx,
  account: WorkspaceAccount,
  reason: Reason,
  entity: ImportEntity,
  file: Uint8Array,
) {
  return workspaceWrite(
    deps,
    ctx,
    account,
    reason,
    "import.dry_run",
    (w) => dryRun(w.db, w.member, entity, file, ctx.traceId),
    { entity },
  );
}

/** Step 4 commit: all-or-nothing through the device handlers; the stage moves to masters_imported. */
export async function importCommit(
  deps: { db: Db; jobs: Jobs },
  ctx: AdminCtx,
  account: WorkspaceAccount,
  reason: Reason,
  importId: string,
) {
  return workspaceWrite(deps, ctx, account, reason, "import.commit", async (w) => {
    const res = await commitImport(w.db, w.member, importId, ctx.traceId);
    const stage = await advanceStage(w.tx, account.id, "masters_imported");
    w.audit.set({ metadata: { import_id: importId } });
    return { ...res, onboarding_stage: stage };
  });
}

export type ImportCommitResult = Awaited<ReturnType<typeof importCommit>>;
