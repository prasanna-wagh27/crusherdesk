import { schema, withTenantWrite } from "@crusherdesk/db";
import { addDays, businessDateIST } from "@crusherdesk/shared";
import { and, inArray, isNull } from "drizzle-orm";
import fc from "fast-check";
import { afterAll, beforeAll, expect, it } from "vitest";
import { deriveExpensePostings, deriveTransferPostings } from "../src/sync/ops.ts";
import { derivePaymentPostings, deriveTripPostings } from "../src/trips/trip-core.ts";
import {
  as,
  type Client,
  client,
  createTenant,
  type Harness,
  noonIST,
  op,
  push,
  seedMaterial,
  seedParty,
  startHarness,
  type Tenant,
} from "./support.ts";

let h: Harness;
let tenant: Tenant;
let phone: Client;
let customer: string;
let material: string;
const ratePaise = 120_000;
const amount = fc.integer({ min: 1, max: 400_000 });
const method = fc.constantFrom("cash", "upi", "bank", "cheque");
const entries = <T>(arb: fc.Arbitrary<T>) => fc.array(arb, { minLength: 1, maxLength: 4 });
const generatedDay = fc.record({
  quantities: entries(fc.integer({ min: 1, max: 12 })),
  payments: entries(fc.record({ amount, method, direction: fc.constantFrom("in", "out") })),
  expenses: entries(fc.record({ amount, method })),
  transfers: entries(fc.record({ amount, kind: fc.constantFrom("handover", "deposit", "float_in") })),
});

beforeAll(async () => {
  h = await startHarness();
  tenant = await createTenant(h, "Postings Property", "+919800091210", "PP");
  phone = await client(h, tenant.ownerPhone, "android");
  customer = await seedParty(h, tenant, "Property Customer");
  material = await seedMaterial(h, tenant, "Property Material", {
    sellUnit: "brass",
    defaultRatePaise: ratePaise,
  });
});
afterAll(async () => h?.close());

const sum = (items: number[]) => items.reduce((total, value) => total + value, 0);

it("matches the ledger, cash drawer and stock for generated days and re-derives identical live rows twice", async () => {
  let ordinal = 0;
  await fc.assert(
    fc.asyncProperty(generatedDay, async (day) => {
      const daysAgo = ordinal++;
      const date = addDays(businessDateIST(new Date()), -daysAgo);
      const base = { plant_id: tenant.plantId, device_at: noonIST(daysAgo) };
      const sales = day.quantities.map((quantity) =>
        op("trips", {
          ...base,
          party_id: customer,
          vehicle_reg: "MH12AB9876",
          status: "printed",
          challan_no: null,
          items: [{ material_id: material, qty_milli: quantity * 1000, unit: "brass" }],
          pay_mode: "credit",
          paid_now_paise: 50,
        }),
      );
      const payments = day.payments.map((p) =>
        op("payments", {
          ...base,
          party_id: customer,
          amount_paise: p.amount,
          method: p.method,
          direction: p.direction,
        }),
      );
      const expenses = day.expenses.map((e) =>
        op("expenses", {
          ...base,
          category: "Diesel",
          amount_paise: e.amount,
          method: e.method,
        }),
      );
      const transfers = day.transfers.map((t) =>
        op("cash_transfers", {
          ...base,
          kind: t.kind,
          ...(t.kind === "handover" ? { to_user_id: tenant.ownerUserId } : {}),
          amount_paise: t.amount,
        }),
      );
      const operations = [...sales, ...payments, ...expenses, ...transfers];
      const answers = await push(h, phone, operations);
      expect(answers.map((result) => result.status)).toEqual(operations.map(() => "applied"));
      const ids = operations.map((operation) => operation.entity_id);
      const pp = schema.partyPostings;
      const cp = schema.cashPostings;
      const sp = schema.stockPostings;
      // Compare business columns only. Retirement deliberately produces new ids and sync stamps.
      const read = () =>
        as(h, tenant, async (tx) => ({
          ledger: await tx
            .select({
              source: pp.sourceId,
              type: pp.sourceType,
              party: pp.partyId,
              date: pp.businessDate,
              debit: pp.debitPaise,
              credit: pp.creditPaise,
            })
            .from(pp)
            .where(and(inArray(pp.sourceId, ids), isNull(pp.deletedAt)))
            .orderBy(pp.sourceId, pp.sourceType),
          cash: await tx
            .select({
              source: cp.sourceId,
              type: cp.sourceType,
              plant: cp.plantId,
              date: cp.businessDate,
              amount: cp.amountPaise,
            })
            .from(cp)
            .where(and(inArray(cp.sourceId, ids), isNull(cp.deletedAt)))
            .orderBy(cp.sourceId, cp.sourceType),
          stock: await tx
            .select({
              source: sp.sourceId,
              material: sp.materialId,
              plant: sp.plantId,
              date: sp.businessDate,
              qty: sp.deltaBrassMilli,
            })
            .from(sp)
            .where(and(inArray(sp.sourceId, ids), isNull(sp.deletedAt)))
            .orderBy(sp.sourceId),
        }));

      const initial = await read();
      const paid = (payment: (typeof day.payments)[number]) =>
        payment.amount * (payment.direction === "in" ? 1 : -1);
      const expectedCash =
        sum(day.payments.filter((p) => p.method === "cash").map(paid)) -
        sum(day.expenses.filter((e) => e.method === "cash").map((e) => e.amount)) +
        sum(day.transfers.map((t) => (t.kind === "float_in" ? t.amount : -t.amount)));
      const expectedLedger = sum(day.quantities) * ratePaise - sum(day.payments.map(paid));
      expect(sum(initial.ledger.map((p) => p.debit - p.credit))).toBe(expectedLedger);
      expect(sum(initial.cash.map((p) => p.amount))).toBe(expectedCash);
      expect(sum(initial.stock.map((p) => p.qty))).toBe(-1000 * sum(day.quantities));
      expect(initial.ledger).toHaveLength(sales.length + payments.length);
      expect(initial.cash).toHaveLength(
        transfers.length +
          day.payments.filter((p) => p.method === "cash").length +
          day.expenses.filter((e) => e.method === "cash").length,
      );
      expect(initial.stock).toHaveLength(sales.length);
      expect([...initial.ledger, ...initial.cash, ...initial.stock].every((row) => row.date === date)).toBe(
        true,
      );

      const rederive = () =>
        withTenantWrite(h.dbh.db, tenant.accountId, async (tx) => {
          const trips = await tx.select().from(schema.trips).where(inArray(schema.trips.id, ids));
          const items = await tx.select().from(schema.tripItems).where(inArray(schema.tripItems.tripId, ids));
          const paid = await tx.select().from(schema.payments).where(inArray(schema.payments.id, ids));
          const spent = await tx.select().from(schema.expenses).where(inArray(schema.expenses.id, ids));
          const moved = await tx
            .select()
            .from(schema.cashTransfers)
            .where(inArray(schema.cashTransfers.id, ids));
          for (const trip of trips)
            await deriveTripPostings(
              tx,
              trip,
              items.filter((item) => item.tripId === trip.id),
            );
          for (const p of paid) await derivePaymentPostings(tx, p);
          for (const e of spent) await deriveExpensePostings(tx, e);
          for (const t of moved) await deriveTransferPostings(tx, t);
        });
      await rederive();
      expect(await read()).toEqual(initial);
      await rederive();
      expect(await read()).toEqual(initial);
    }),
    { numRuns: 24 },
  );
}, 60_000);
