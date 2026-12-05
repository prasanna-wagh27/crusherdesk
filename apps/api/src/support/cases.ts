import { type Db, schema, withTenantWrite } from "@crusherdesk/db";
import { AppError } from "@crusherdesk/shared";
import { and, eq, sql } from "drizzle-orm";
import { z } from "zod";
import type { Member } from "../member.ts";

// "Report a problem" (समस्या कळवा) intake, logging-security.md §26.6. The user's words and a screen
// id are kept; the device's last 24 h of technical lines arrive through POST /v1/diag/batch?case=.

/**
 * CD-0001 … CD-9999, then CD-10000 and up: padded to at least four digits, never cut. (lpad alone
 * truncates: lpad('10000', 4, '0') is '1000', which would collide with case 1000.)
 */
const CASE_NO_SQL = sql.raw(
  "(select 'CD-' || case when n < 10000 then lpad(n::text, 4, '0') else n::text end from (select nextval('support_case_no_seq') as n) s)",
);

export const CaseBody = z.object({
  /** Made on the device, so a report written offline and sent twice is still one case (D8). */
  id: z.uuid(),
  category: z.enum(["print", "totals", "missing", "stuck", "other"]),
  note: z.string().trim().max(200).optional(),
  happened_at: z.iso.datetime({ offset: true }).optional(),
  screen: z
    .string()
    .regex(/^[A-Za-z0-9_.:/-]{1,64}$/)
    .optional(),
  entity: z
    .string()
    .regex(/^[a-z_]{1,40}$/)
    .optional(),
  entity_id: z.uuid().optional(),
  plant_id: z.uuid().optional(),
  severity: z.enum(["low", "normal", "blocking"]).default("normal"),
});

/**
 * POST /v1/support/cases → the receipt (तक्रार क्रमांक CD-0123). The row is created for the caller's
 * own account and device; then the server freezes the device's diagnostic lines from 24 h before
 * the problem into support_case_logs. Sending the same case id again returns the same case.
 */
export async function openCase(db: Db, member: Member, b: z.infer<typeof CaseBody>) {
  if (b.plant_id && !member.plantIds.includes(b.plant_id)) throw new AppError("forbidden");
  return withTenantWrite(db, member.accountId, async (tx) => {
    const sc = schema.supportCases;
    const caseNo = await tx.execute<{ no: string }>(sql`select ${CASE_NO_SQL} as no`);
    await tx
      .insert(sc)
      .values({
        id: b.id,
        caseNo: caseNo.rows[0]!.no,
        accountId: member.accountId,
        plantId: b.plant_id ?? null,
        openedBy: member.userId,
        deviceId: member.deviceId,
        category: b.category,
        note: b.note ?? null,
        happenedAt: b.happened_at ? new Date(b.happened_at) : null,
        screen: b.screen ?? null,
        entity: b.entity ?? null,
        entityId: b.entity_id ?? null,
        severity: b.severity,
        touchedEntityIds: b.entity_id ? [b.entity_id] : [],
      })
      .onConflictDoNothing();
    const [row] = await tx
      .select()
      .from(sc)
      .where(and(eq(sc.accountId, member.accountId), eq(sc.id, b.id)));
    // the id exists but belongs to someone else (RLS hides it): never reveal it
    if (!row) throw new AppError("duplicate_key", { fields: ["body/id"] });
    const copied = await tx.execute<{ n: number }>(
      sql`select copy_case_logs(${member.accountId}::uuid, ${b.id}::uuid) as n`,
    );
    return {
      id: row.id,
      case_no: row.caseNo,
      status: row.status,
      receipt_key: "support.receipt",
      copied_lines: Number(copied.rows[0]?.n ?? 0),
    };
  });
}
