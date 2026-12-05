import { type Db, schema, withTenant } from "@crusherdesk/db";
import { AppError, HIDE_MONEY_EXCLUDED, PartyType } from "@crusherdesk/shared";
import { and, asc, desc, eq, getTableColumns, ilike, inArray, isNull, or, type SQL } from "drizzle-orm";
import type { PgTable } from "drizzle-orm/pg-core";
import { z } from "zod";
import type { Member } from "../member.ts";
import { type Row, redact } from "../sync/pull.ts";
import { plateLike } from "../trips/trip-core.ts";

// GET /v1/masters/:entity: online search when the device does not hold the master (or is the web
// app). Account-wide masters; plant rows limited to the member's plants; Hide Money redacted by
// the same serializer as pull. Rate cards are never served to Hide Money members (51).

export const MASTER_ENTITIES = [
  "vehicles",
  "parties",
  "materials",
  "party_sites",
  "rates",
  "freight_rates",
] as const;

export const MasterParams = z.object({ entity: z.enum(MASTER_ENTITIES) });
export const MasterQuery = z.object({
  q: z.string().trim().min(1).max(60).optional(),
  type: PartyType.optional(), // parties
  party_id: z.uuid().optional(), // party_sites, rates
  material_id: z.uuid().optional(), // rates
  transporter_id: z.uuid().optional(), // freight_rates
  active: z.enum(["true", "false"]).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(20),
});
export type MasterQuery = z.infer<typeof MasterQuery>;

const contains = (q: string) => `%${q.replace(/[\\%_]/g, "\\$&")}%`;

interface Plan {
  table: PgTable;
  where: (SQL | undefined)[];
  order: SQL[];
  /** Rows carry plant_id (null = all plants). */
  plantScoped?: boolean;
}

function plan(entity: (typeof MASTER_ENTITIES)[number], q: MasterQuery): Plan {
  const active = q.active === undefined ? undefined : q.active === "true";
  switch (entity) {
    case "vehicles":
      return {
        table: schema.vehicles,
        where: [q.q ? plateLike(schema.vehicles.regNo, q.q) : undefined],
        order: [asc(schema.vehicles.regNo)],
      };
    case "parties": {
      const p = schema.parties;
      const digits = q.q?.replace(/\D/g, "");
      return {
        table: p,
        where: [
          q.type ? eq(p.type, q.type) : undefined,
          active === undefined ? undefined : eq(p.active, active),
          q.q
            ? or(ilike(p.name, contains(q.q)), digits ? ilike(p.phone, contains(digits)) : undefined)
            : undefined,
        ],
        order: [asc(p.name)],
      };
    }
    case "materials": {
      const m = schema.materials;
      return {
        table: m,
        plantScoped: true,
        where: [
          active === undefined ? undefined : eq(m.active, active),
          q.q ? or(ilike(m.nameMr, contains(q.q)), ilike(m.nameEn, contains(q.q))) : undefined,
        ],
        order: [asc(m.nameMr)],
      };
    }
    case "party_sites": {
      const s = schema.partySites;
      return {
        table: s,
        where: [
          q.party_id ? eq(s.partyId, q.party_id) : undefined,
          active === undefined ? undefined : eq(s.active, active),
          q.q ? ilike(s.name, contains(q.q)) : undefined,
        ],
        order: [asc(s.name)],
      };
    }
    case "rates": {
      const r = schema.rates;
      return {
        table: r,
        plantScoped: true,
        where: [
          q.material_id ? eq(r.materialId, q.material_id) : undefined,
          q.party_id ? eq(r.partyId, q.party_id) : undefined,
        ],
        order: [desc(r.effectiveFrom)],
      };
    }
    case "freight_rates": {
      const f = schema.freightRates;
      return {
        table: f,
        where: [q.transporter_id ? eq(f.transporterId, q.transporter_id) : undefined],
        order: [desc(f.effectiveFrom)],
      };
    }
  }
}

export async function searchMasters(
  db: Db,
  member: Member,
  entity: (typeof MASTER_ENTITIES)[number],
  q: MasterQuery,
) {
  if (member.hideMoney && HIDE_MONEY_EXCLUDED.includes(entity))
    throw new AppError("forbidden", { reason: "hide_money" });
  const p = plan(entity, q);
  const c = getTableColumns(p.table) as Record<string, ReturnType<typeof getTableColumns>[string]>;
  return withTenant(db, member.accountId, async (tx) => {
    const rows = (await tx
      .select()
      .from(p.table)
      .where(
        and(
          eq(c.accountId!, member.accountId),
          isNull(c.deletedAt!),
          p.plantScoped ? or(isNull(c.plantId!), inArray(c.plantId!, member.plantIds)) : undefined,
          ...p.where,
        ),
      )
      .orderBy(...p.order)
      .limit(q.limit)) as Row[];
    return { rows: rows.map((r) => redact(entity, r, member)) };
  });
}
