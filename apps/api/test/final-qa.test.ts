import { schema } from "@crusherdesk/db";
import { businessDateIST, formatChallanNo, newId } from "@crusherdesk/shared";
import { and, eq, isNull } from "drizzle-orm";
import { afterAll, beforeAll, expect, it } from "vitest";
import {
  addMember,
  as,
  type Client,
  call,
  client,
  createTenant,
  type Harness,
  type Json,
  op,
  push,
  seedMaterial,
  seedParty,
  startHarness,
  type Tenant,
  updateSettings,
} from "./support.ts";

let h: Harness;
let tenant: Tenant;
let web: Client;
let phone: Client;
let buyer: string;
let first: string;
let second: string;

beforeAll(async () => {
  h = await startHarness();
  tenant = await createTenant(h, "Final trip QA", "+919800091200", "QA");
  const operator = "+919800091201";
  await addMember(h, tenant, { phone: operator, role: "operator", plantIds: [tenant.plantId] });
  web = await client(h, tenant.ownerPhone);
  phone = await client(h, operator, "android");
  buyer = await seedParty(h, tenant, "Routine Buyer");
  first = await seedMaterial(h, tenant, "20 mm", { sellUnit: "brass", defaultRatePaise: 120_000 });
  second = await seedMaterial(h, tenant, "Dust", { sellUnit: "brass", defaultRatePaise: 80_000 });
});
afterAll(async () => h?.close());

const body = (partyId: string, over: Json = {}) => ({
  plant_id: tenant.plantId,
  vehicle_reg: "MH12AB5678",
  party_id: partyId,
  pay_mode: "credit",
  items: [{ material_id: first, qty_milli: 2000, unit: "brass" }],
  ...over,
});

async function openingStock(materialId: string, brassMilli: number) {
  await as(h, tenant, (tx) =>
    tx.insert(schema.stockPostings).values({
      id: newId(),
      accountId: tenant.accountId,
      plantId: tenant.plantId,
      materialId,
      sourceType: "opening",
      sourceId: materialId,
      businessDate: businessDateIST(new Date()),
      deltaBrassMilli: brassMilli,
    }),
  );
}

async function expectAttention(id: string, code: string, category: string) {
  const response = await call(h, web, "GET", `/v1/attention?date=${businessDateIST(new Date())}`);
  expect(response.statusCode).toBe(200);
  expect(response.json().items).toContainEqual(expect.objectContaining({ entity_id: id, code, category }));
}

async function pushPrinted(party: string, material: string, numberOffset: number) {
  const b = schema.deviceNumberBlocks;
  const s = schema.challanSeries;
  const block = await as(h, tenant, async (tx) => {
    const [row] = await tx
      .select({ start: b.startNo, prefix: s.prefix })
      .from(b)
      .innerJoin(s, eq(s.id, b.seriesId))
      .where(and(eq(b.deviceId, phone.deviceId), eq(s.plantId, tenant.plantId), eq(s.gst, false)));
    return row!;
  });
  const challanNo = formatChallanNo(block.prefix, phone.code!, block.start + numberOffset);
  const operation = op(
    "trips",
    body(party, {
      items: [{ id: newId(), material_id: material, qty_milli: 2000, unit: "brass" }],
      status: "printed",
      device_at: new Date().toISOString(),
      challan_no: challanNo,
    }),
  );
  const [result] = await push(h, phone, [operation]);
  expect(result).toMatchObject({ status: "applied" });
  const trip = await as(h, tenant, async (tx) => {
    const [row] = await tx.select().from(schema.trips).where(eq(schema.trips.id, operation.entity_id));
    return row;
  });
  expect(trip).toMatchObject({ status: "printed", challanNo });
  return operation.entity_id;
}

it("QA 4 saves two materials with one challan, one total, and separate stock deductions", async () => {
  const result = await call(
    h,
    web,
    "POST",
    "/v1/trips",
    body(buyer, {
      items: [
        { material_id: first, qty_milli: 2000, unit: "brass" },
        { material_id: second, qty_milli: 3500, unit: "brass" },
      ],
    }),
  );
  expect(result.statusCode).toBe(201);
  const { trip, items } = result.json();
  expect(trip).toMatchObject({ challanNo: expect.stringMatching(/-WEB-\d{6}$/), totalPaise: 520_000 });
  expect(items).toHaveLength(2);
  expect(items).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ tripId: trip.id, materialId: first, totalPaise: 240_000 }),
      expect.objectContaining({ tripId: trip.id, materialId: second, totalPaise: 280_000 }),
    ]),
  );
  const rows = await as(h, tenant, async (tx) => ({
    ledger: await tx
      .select({ debit: schema.partyPostings.debitPaise })
      .from(schema.partyPostings)
      .where(and(eq(schema.partyPostings.sourceId, trip.id), isNull(schema.partyPostings.deletedAt))),
    stock: await tx
      .select({ material: schema.stockPostings.materialId, delta: schema.stockPostings.deltaBrassMilli })
      .from(schema.stockPostings)
      .where(and(eq(schema.stockPostings.sourceId, trip.id), isNull(schema.stockPostings.deletedAt))),
  }));
  expect(rows.ledger).toEqual([{ debit: trip.totalPaise }]);
  expect(rows.stock).toHaveLength(2);
  expect(rows.stock).toEqual(
    expect.arrayContaining([
      { material: first, delta: -2000 },
      { material: second, delta: -3500 },
    ]),
  );
});

it("QA 8 returns and audits the Warn flag while saving the trip without an override", async () => {
  const limited = await seedParty(h, tenant, "Warn customer", {
    creditPolicy: "warn",
    creditLimitPaise: 10_000,
  });
  const response = await call(h, web, "POST", "/v1/trips", body(limited));
  expect(response.statusCode).toBe(201);
  const { trip, flags } = response.json();
  expect(flags).toContain("credit_override");
  const audit = await as(h, tenant, (tx) =>
    tx
      .select({ flags: schema.auditLog.flags })
      .from(schema.auditLog)
      .where(and(eq(schema.auditLog.entityId, trip.id), eq(schema.auditLog.action, "create"))),
  );
  expect(audit).toEqual([{ flags: expect.arrayContaining(["credit_override"]) }]);
  await expectAttention(trip.id, "credit_override", "override");
});

it("QA 10 keeps a printed offline trip when credit went over the limit and flags Needs Attention", async () => {
  const limited = await seedParty(h, tenant, "Block customer", {
    creditPolicy: "block",
    creditLimitPaise: 300_000,
  });
  const earlier = await call(h, web, "POST", "/v1/trips", body(limited));
  expect(earlier.statusCode).toBe(201);
  const id = await pushPrinted(limited, first, 0);
  await expectAttention(id, "credit_breach_offline", "offline_breach");
});

it("QA 11 blocks an online oversell and flags a printed offline oversell in Needs Attention", async () => {
  const scarce = await seedMaterial(h, tenant, "Offline-only stock", { sellUnit: "brass" });
  await openingStock(scarce, 500); // half a brass on hand: stock is kept for this material
  await updateSettings(h, tenant, tenant.plantId, { oversell: "block" });
  const refused = await call(
    h,
    web,
    "POST",
    "/v1/trips",
    body(buyer, {
      items: [{ material_id: scarce, qty_milli: 2000, unit: "brass" }],
    }),
  );
  expect(refused.json()).toMatchObject({ code: "oversell_block" });
  const id = await pushPrinted(buyer, scarce, 1);
  await expectAttention(id, "oversell_offline", "offline_breach");
});

it("QA 11 skips the stock check for a material whose stock is not kept, even under Block", async () => {
  const untracked = await seedMaterial(h, tenant, "No stock kept", { sellUnit: "brass" });
  const sale = body(buyer, { items: [{ material_id: untracked, qty_milli: 2000, unit: "brass" }] });
  await updateSettings(h, tenant, tenant.plantId, { oversell: "block" });
  const online = await call(h, web, "POST", "/v1/trips", sale);
  expect(online.statusCode).toBe(201);
  expect(online.json().flags).not.toContain("oversell_warning");
  const id = await pushPrinted(buyer, untracked, 2);
  const response = await call(h, web, "GET", `/v1/attention?date=${businessDateIST(new Date())}`);
  expect(response.json().items).not.toContainEqual(
    expect.objectContaining({ entity_id: id, code: "oversell_offline" }),
  );

  // Once an opening count is entered, the same sale is checked again.
  await openingStock(untracked, 1000);
  expect((await call(h, web, "POST", "/v1/trips", sale)).json()).toMatchObject({ code: "oversell_block" });
});
