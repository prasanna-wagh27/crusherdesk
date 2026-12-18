import { schema } from "@crusherdesk/db";
import { and, eq, isNull } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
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
} from "./support.ts";

let h: Harness;
let tenant: Tenant;
let owner: Client;

beforeAll(async () => {
  h = await startHarness();
  tenant = await createTenant(h, "Rate backfill", "+919800093300", "RB");
  owner = await client(h, tenant.ownerPhone);
});
afterAll(async () => h?.close());

const sale = (party: string, material: string, over: Json = {}) => ({
  plant_id: tenant.plantId,
  vehicle_reg: "8766",
  party_id: party,
  pay_mode: "credit",
  items: [{ material_id: material, qty_milli: 3000, unit: "brass" }],
  ...over,
});

async function newTrip(party: string, material: string, over: Json = {}): Promise<string> {
  const res = await call(h, owner, "POST", "/v1/trips", sale(party, material, over));
  expect(res.statusCode).toBe(201);
  return res.json().trip.id;
}

const customerRate = (party: string, material: string, ratePaise: number) =>
  op("rates", {
    material_id: material,
    party_id: party,
    rate_paise: ratePaise,
    effective_from: "2099-01-01",
  });

async function state(tripId: string) {
  return as(h, tenant, async (tx) => {
    const [trip] = await tx.select().from(schema.trips).where(eq(schema.trips.id, tripId));
    const items = await tx
      .select()
      .from(schema.tripItems)
      .where(and(eq(schema.tripItems.tripId, tripId), isNull(schema.tripItems.deletedAt)));
    const postings = await tx
      .select()
      .from(schema.partyPostings)
      .where(and(eq(schema.partyPostings.sourceId, tripId), isNull(schema.partyPostings.deletedAt)));
    const audit = await tx
      .select()
      .from(schema.auditLog)
      .where(and(eq(schema.auditLog.entityId, tripId), eq(schema.auditLog.action, "trip.edited")));
    return { trip: trip!, items, debit: postings.reduce((n, p) => n + p.debitPaise, 0), audit };
  });
}

describe("a customer's first rate prices their earlier ₹0 loads", () => {
  it("re-prices open ₹0 trips, with totals, ledger and audit, and leaves the rest alone", async () => {
    const material = await seedMaterial(h, tenant, "Backfill grit", {
      sellUnit: "brass",
      defaultRatePaise: 0,
    });
    const customer = await seedParty(h, tenant, "First Rate Builders");
    const neighbour = await seedParty(h, tenant, "Other Customer");

    const open = await newTrip(customer, material);
    const printed = await newTrip(customer, material);
    expect((await call(h, owner, "POST", `/v1/trips/${printed}/mark-printed`)).statusCode).toBe(200);
    const cancelled = await newTrip(customer, material);
    expect(
      (await call(h, owner, "POST", `/v1/trips/${cancelled}/cancel`, { reason: "Wrong" })).statusCode,
    ).toBe(200);
    const other = await newTrip(neighbour, material);
    expect((await state(open)).trip.totalPaise).toBe(0);

    // Saved today on the phone (effective later than the trips): the earlier loads still take it.
    const rate = customerRate(customer, material, 50_000);
    expect((await push(h, owner, [rate]))[0]).toMatchObject({ status: "applied" });

    for (const id of [open, printed]) {
      const { trip, items, debit, audit } = await state(id);
      expect(items[0]).toMatchObject({ ratePaise: 50_000, rateId: rate.entity_id, grossPaise: 150_000 });
      expect(trip.totalPaise).toBe(150_000); // 3 brass × ₹500
      expect(debit).toBe(trip.totalPaise);
      expect(audit.at(-1)?.flags).toContain("rate_filled");
    }
    // A printed slip showed ₹0: the change lands in Needs Attention as an edit after print.
    expect((await state(printed)).audit.at(-1)?.flags).toContain("edited_after_print");
    expect((await state(cancelled)).items[0]).toMatchObject({ ratePaise: 0, rateId: null });
    expect((await state(other)).items[0]).toMatchObject({ ratePaise: 0, rateId: null });

    // Editing that rate later never re-prices loads that already carry it.
    const edit = customerRate(customer, material, 60_000);
    await push(h, owner, [{ ...edit, entity_id: rate.entity_id, base_version: 1 }]);
    expect((await state(open)).items[0]).toMatchObject({ ratePaise: 50_000 });
  });

  it("does nothing when a rate already existed, or the material has a default rate", async () => {
    const material = await seedMaterial(h, tenant, "Priced grit", { sellUnit: "brass", defaultRatePaise: 0 });
    const customer = await seedParty(h, tenant, "Already Rated");
    await push(h, owner, [
      op("rates", {
        material_id: material,
        party_id: customer,
        rate_paise: 40_000,
        effective_from: "2026-01-01",
      }),
    ]);
    // A deliberate ₹0 load typed over the existing rate.
    const free = await newTrip(customer, material, {
      items: [{ material_id: material, qty_milli: 1000, unit: "brass", rate_paise: 0 }],
    });
    await push(h, owner, [customerRate(customer, material, 45_000)]);
    expect((await state(free)).items[0]).toMatchObject({ ratePaise: 0 });

    const defaulted = await seedMaterial(h, tenant, "Default grit", {
      sellUnit: "brass",
      defaultRatePaise: 30_000,
    });
    const buyer = await seedParty(h, tenant, "Default Buyer");
    const typedZero = await newTrip(buyer, defaulted, {
      items: [{ material_id: defaulted, qty_milli: 1000, unit: "brass", rate_paise: 0 }],
    });
    await push(h, owner, [customerRate(buyer, defaulted, 45_000)]);
    expect((await state(typedZero)).items[0]).toMatchObject({ ratePaise: 0 });
  });
});
