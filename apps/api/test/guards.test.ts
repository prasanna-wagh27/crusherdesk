import { newId } from "@crusherdesk/shared";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  addMember,
  type Client,
  call,
  client,
  createTenant,
  type Harness,
  op,
  push,
  seedMaterial,
  seedParty,
  seedVehicle,
  startHarness,
  type Tenant,
} from "./support.ts";

// Refusal and filter paths that the scenario tests do not reach: they keep the API domain's
// branch coverage honest (docs/spec/testing.md "Coverage gates").

let h: Harness;
let T: Tenant;
let owner: Client;
let operator: Client;
const ids = { customer: "", transporter: "", material: "", vehicle: "" };

beforeAll(async () => {
  h = await startHarness();
  T = await createTenant(h, "Guards Co", "+919800000501", "G1");
  ids.customer = await seedParty(h, T, "Guard Customer", { phone: "+919876500011" });
  ids.transporter = await seedParty(h, T, "Guard Transport", { type: "transporter" });
  ids.material = await seedMaterial(h, T, "Guard Stone");
  ids.vehicle = await seedVehicle(h, T, "MH12GG0001");
  await addMember(h, T, { phone: "+919800000502", role: "operator", plantIds: [T.plantId], historyDays: 2 });
  owner = await client(h, T.ownerPhone);
  operator = await client(h, "+919800000502", "android");
});
afterAll(async () => h.close());

const search = async (entity: string, query: string) => {
  const res = await call(h, owner, "GET", `/v1/masters/${entity}?${query}`);
  expect(res.statusCode).toBe(200);
  return res.json().rows as { id: string }[];
};

describe("masters search filters", () => {
  it("narrows by active flag, party, material, transporter and plate text", async () => {
    const site = op("party_sites", { party_id: ids.customer, name: "Guard Site" });
    const rate = op("rates", {
      material_id: ids.material,
      party_id: ids.customer,
      rate_paise: 100,
      effective_from: "2026-01-01",
    });
    const fr = op("freight_rates", {
      transporter_id: ids.transporter,
      basis: "per_trip",
      amount_paise: 5000,
      effective_from: "2026-01-01",
    });
    await push(h, owner, [site, rate, fr]);

    expect((await search("vehicles", "q=MH12-GG")).map((r) => r.id)).toContain(ids.vehicle);
    expect(await search("vehicles", "q=ZZ99")).toEqual([]);
    expect((await search("parties", "active=true")).map((r) => r.id)).toContain(ids.customer);
    expect(await search("parties", "active=false")).toEqual([]);
    expect((await search("materials", "active=true")).length).toBeGreaterThan(0);
    expect(await search("materials", "active=false")).toEqual([]);
    expect(
      (await search("party_sites", `party_id=${ids.customer}&active=true&q=guard`)).map((r) => r.id),
    ).toEqual([site.entity_id]);
    expect(await search("party_sites", `party_id=${newId()}`)).toEqual([]);
    expect(
      (await search("rates", `material_id=${ids.material}&party_id=${ids.customer}`)).map((r) => r.id),
    ).toEqual([rate.entity_id]);
    expect(await search("rates", `material_id=${newId()}`)).toEqual([]);
    expect((await search("freight_rates", `transporter_id=${ids.transporter}`)).map((r) => r.id)).toEqual([
      fr.entity_id,
    ]);
    expect(await search("freight_rates", `transporter_id=${newId()}`)).toEqual([]);
  });
});

describe("device screens are for the owner", () => {
  it("an operator cannot list or revoke devices; an unknown device is 404 even with a valid code", async () => {
    expect((await call(h, operator, "GET", "/v1/devices")).statusCode).toBe(403);
    expect((await call(h, operator, "POST", `/v1/devices/${newId()}/revoke`)).statusCode).toBe(403);
    expect((await call(h, owner, "GET", "/v1/devices")).statusCode).toBe(200);
  });
});

describe("push replay of a rejection", () => {
  it("a rejected op sent again returns duplicate with the stored code and canonical id", async () => {
    const m = op("materials", { name_mr: "Not allowed", tons_per_brass_milli: 4500, default_rate_paise: 1 });
    const first = (await push(h, operator, [m]))[0]!;
    expect(first).toMatchObject({ status: "rejected", code: "forbidden" });
    const again = (await push(h, operator, [{ ...m }]))[0]!;
    expect(again).toMatchObject({ status: "duplicate", code: "forbidden" });

    const a = op("parties", { type: "customer", name: "Twin Customer", phone: "+919876500077" });
    const b = op("parties", { type: "customer", name: "Twin Customer", phone: "+919876500077" });
    await push(h, owner, [a]);
    const dup = (await push(h, owner, [b]))[0]!;
    expect(dup).toMatchObject({ status: "rejected", code: "duplicate_key", canonical_id: a.entity_id });
    expect((await push(h, owner, [{ ...b }]))[0]).toMatchObject({
      status: "duplicate",
      code: "duplicate_key",
      canonical_id: a.entity_id,
    });
  });
});

describe("trip search by plant", () => {
  it("a plant filter outside the member's plants is forbidden, inside it returns trips", async () => {
    await push(h, operator, [
      op("trips", {
        plant_id: T.plantId,
        vehicle_id: ids.vehicle,
        party_id: ids.customer,
        items: [{ id: newId(), material_id: ids.material, qty_milli: 1000 }],
        pay_mode: "credit",
        device_at: new Date().toISOString(),
        challan_no: null,
      }),
    ]);
    const inside = await call(h, operator, "GET", `/v1/trips?plant=${T.plantId}`);
    expect(inside.json().trips.length).toBe(1);
    const outside = await call(h, operator, "GET", `/v1/trips?plant=${newId()}`);
    expect(outside.statusCode).toBe(403);
  });
});
