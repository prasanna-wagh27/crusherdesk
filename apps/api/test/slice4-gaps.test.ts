import { schema } from "@crusherdesk/db";
import { newId } from "@crusherdesk/shared";
import { and, eq, isNull } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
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
  seedParty,
  startHarness,
  type Tenant,
} from "./support.ts";

// Slice 4: Slice 3 gaps (opening stock posting, vehicle owner check), plan limit (54) and the
// tenancy 404s on the new endpoints.

let h: Harness;
let T: Tenant;
let B: Tenant;
let S: Tenant; // single-plant plan
let owner: Client;
let ownerApp: Client;
let single: Client;
let operator: Client;
let foreignParty: string;

beforeAll(async () => {
  h = await startHarness();
  T = await createTenant(h, "Gap Co", "+919800000701", "H1");
  B = await createTenant(h, "Gap Other Co", "+919800000799", "H9");
  S = await createTenant(h, "Single Co", "+919800000711", "H2", "single_plant");
  foreignParty = await seedParty(h, B, "Foreign Owner");
  await addMember(h, T, { phone: "+919800000702", role: "operator", plantIds: [T.plantId], historyDays: 2 });
  owner = await client(h, T.ownerPhone);
  ownerApp = await client(h, T.ownerPhone, "android");
  single = await client(h, S.ownerPhone);
  operator = await client(h, "+919800000702");
});
afterAll(async () => h.close());

const stockOf = async (materialId: string) =>
  as(h, T, (tx) =>
    tx
      .select()
      .from(schema.stockPostings)
      .where(
        and(
          eq(schema.stockPostings.sourceId, materialId),
          eq(schema.stockPostings.sourceType, "opening"),
          isNull(schema.stockPostings.deletedAt),
        ),
      ),
  );
const material = (over: Json = {}, opOver: Json = {}) =>
  op(
    "materials",
    {
      name_mr: "Gap Stone",
      tons_per_brass_milli: 4500,
      default_rate_paise: 280_000,
      plant_id: T.plantId,
      ...over,
    },
    opOver,
  );

describe("opening stock posting follows the material", () => {
  it("is derived on create, re-derived on edit, removed on delete and back on restore", async () => {
    const m = material({ opening_stock_milli: 30_000 });
    const [created] = await push(h, owner, [m]);
    expect(created).toMatchObject({ status: "applied" });
    expect(await stockOf(m.entity_id)).toMatchObject([
      { sourceType: "opening", deltaBrassMilli: 30_000, plantId: T.plantId },
    ]);

    const edit = material({ opening_stock_milli: 45_000 }, { entity_id: m.entity_id, base_version: 1 });
    expect((await push(h, owner, [edit]))[0]).toMatchObject({ status: "applied" });
    expect(await stockOf(m.entity_id)).toMatchObject([{ deltaBrassMilli: 45_000 }]);

    const zero = material({ opening_stock_milli: 0 }, { entity_id: m.entity_id, base_version: 2 });
    await push(h, owner, [zero]);
    expect(await stockOf(m.entity_id)).toEqual([]);

    await push(h, owner, [
      material({ opening_stock_milli: 10_000 }, { entity_id: m.entity_id, base_version: 3 }),
    ]);
    expect(await stockOf(m.entity_id)).toMatchObject([{ deltaBrassMilli: 10_000 }]);

    await push(h, owner, [op("materials", {}, { entity_id: m.entity_id, action: "delete" })]);
    expect(await stockOf(m.entity_id)).toEqual([]);
    const restored = await call(h, owner, "POST", "/v1/recycle-bin/restore", { ids: [m.entity_id] });
    expect(restored.statusCode).toBe(200);
    expect(await stockOf(m.entity_id)).toMatchObject([{ deltaBrassMilli: 10_000 }]);
  });

  it("a material without opening stock has no posting", async () => {
    const m = material();
    await push(h, owner, [m]);
    expect(await stockOf(m.entity_id)).toEqual([]);
  });
});

describe("vehicle owner party belongs to the account", () => {
  const vehicle = (owner_party_id: string | null) =>
    op("vehicles", {
      reg_no: `MH12${Math.floor(Math.random() * 9000 + 1000)}`,
      owner_type: "hired",
      owner_party_id,
    });

  it("another account's party is refused; an own party and none are accepted", async () => {
    expect((await push(h, owner, [vehicle(foreignParty)]))[0]).toMatchObject({
      status: "rejected",
      code: "not_found",
    });
    expect((await push(h, owner, [vehicle(newId())]))[0]).toMatchObject({
      status: "rejected",
      code: "not_found",
    });
    const own = await seedParty(h, T, "Own Transporter");
    expect((await push(h, owner, [vehicle(own)]))[0]).toMatchObject({ status: "applied" });
    expect((await push(h, owner, [vehicle(null)]))[0]).toMatchObject({ status: "applied" });
  });
});

describe("54: plan limit", () => {
  it("a single-plant account cannot add a second plant: plan_limit with the upgrade hint; a multi-plant one can", async () => {
    const res = await call(h, single, "POST", "/v1/plants", { name: "Second", code: "S2" });
    expect(res.statusCode).toBe(403);
    expect(res.json()).toMatchObject({ code: "plan_limit", details: { max_plants: 1, upgrade: true } });
    const live = await as(h, S, (tx) => tx.select().from(schema.plants));
    expect(live).toHaveLength(1);

    const ok = await call(h, owner, "POST", "/v1/plants", { name: "Second", code: "H3" });
    expect(ok.statusCode).toBe(201);
    expect(ok.json()).toMatchObject({ code: "H3", mode: "weighbridge" });
    const mine = await call(h, owner, "GET", "/v1/dashboard");
    expect(mine.json().plant_ids).toContain(ok.json().id);
    expect((await call(h, owner, "POST", "/v1/plants", { name: "Dup", code: "H3" })).statusCode).toBe(409);
    expect((await call(h, owner, "POST", "/v1/plants", { name: "Bad", code: "no way" })).statusCode).toBe(
      400,
    );
    expect((await call(h, operator, "POST", "/v1/plants", { name: "Nope", code: "H4" })).statusCode).toBe(
      403,
    );
  });
});

describe("tenancy: another account's ids are 404 on the new endpoints", () => {
  it("bin restore, invoice cancel and export reads", async () => {
    const other = await client(h, B.ownerPhone);
    const otherApp = await client(h, B.ownerPhone, "android");
    const m = op("materials", { name_mr: "Theirs", tons_per_brass_milli: 4500, default_rate_paise: 1 });
    await push(h, other, [m]);
    await push(h, other, [op("materials", {}, { entity_id: m.entity_id, action: "delete" })]);
    expect((await call(h, owner, "POST", "/v1/recycle-bin/restore", { ids: [m.entity_id] })).statusCode).toBe(
      404,
    );
    expect((await call(h, owner, "POST", `/v1/invoices/${newId()}/cancel`, { reason: "x" })).statusCode).toBe(
      404,
    );
    const exp = await call(h, other, "POST", "/v1/exports", {
      report: "ca_export",
      from: "2026-04-01",
      to: "2026-04-30",
    });
    expect((await call(h, owner, "GET", `/v1/exports/${exp.json().job_id}`)).statusCode).toBe(404);
    expect(otherApp.deviceId).not.toBe(ownerApp.deviceId);
    // the other account's bin lists only its own record
    const bin = (await call(h, owner, "GET", "/v1/recycle-bin")).json().items;
    expect(bin.some((i: Json) => i.id === m.entity_id)).toBe(false);
  });
});
