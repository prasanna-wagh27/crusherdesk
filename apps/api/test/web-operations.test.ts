import { schema, withTenant } from "@crusherdesk/db";
import { addDays, businessDateIST, newId } from "@crusherdesk/shared";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  addMember,
  addPlant,
  type Client,
  call,
  client,
  createTenant,
  type Harness,
  op,
  push,
  startHarness,
  type Tenant,
  updateSettings,
} from "./support.ts";

let h: Harness;
let tenant: Tenant;
let other: Tenant;
let owner: Client;
let limited: Client;
let limitedUser: string;
let bulk: string;
let restricted: string;
const party = newId();
const material = newId();
const site = newId();
const passId = newId();
const bulkPassId = newId();
const otherPassId = newId();
const today = businessDateIST(new Date());

beforeAll(async () => {
  h = await startHarness();
  tenant = await createTenant(h, "Web dispatch", "+919769000001", "WD");
  other = await createTenant(h, "Another account", "+919769000002", "OT");
  bulk = await addPlant(h, tenant, "BK", { royaltyMode: "bulk" });
  restricted = await addPlant(h, tenant, "RS", { royaltyMode: "per_trip" });
  await updateSettings(h, tenant, tenant.plantId, {
    royaltyMode: "per_trip",
    challanLang: "hi",
    copies: 2,
    gstEnabled: true,
  });
  limitedUser = await addMember(h, tenant, {
    phone: "+919769000003",
    role: "partner",
    plantIds: [tenant.plantId],
    historyDays: 7,
    hideMoney: true,
    permissions: { "trip.edit.any": false },
  });
  owner = await client(h, tenant.ownerPhone);
  limited = await client(h, "+919769000003");
  await withTenant(h.dbh.db, tenant.accountId, async (tx) => {
    const accountId = tenant.accountId;
    await tx.insert(schema.parties).values({ id: party, accountId, name: "Customer", type: "customer" });
    await tx.insert(schema.partySites).values({ id: site, accountId, partyId: party, name: "Site" });
    await tx.insert(schema.materials).values({
      id: material,
      accountId,
      nameMr: "खडी",
      nameEn: "Aggregate",
      defaultRatePaise: 20_000,
      tonsPerBrassMilli: 3500,
    });
    await tx.insert(schema.royaltyPasses).values([
      {
        id: passId,
        accountId,
        plantId: tenant.plantId,
        passNo: "W-100",
        brassMilli: 1000,
        captureMethod: "typed",
      },
      {
        id: bulkPassId,
        accountId,
        plantId: bulk,
        passNo: "W-BULK",
        brassMilli: 5000,
        captureMethod: "typed",
      },
    ]);
    const base = { accountId, materialId: material };
    await tx.insert(schema.rates).values([
      { ...base, id: newId(), ratePaise: 10_000, effectiveFrom: today },
      { ...base, id: newId(), ratePaise: 20_000, partyId: party, effectiveFrom: today },
      {
        ...base,
        id: newId(),
        ratePaise: 30_000,
        partyId: party,
        siteId: site,
        effectiveFrom: addDays(today, -1),
      },
      {
        ...base,
        id: newId(),
        ratePaise: 40_000,
        partyId: party,
        siteId: site,
        plantId: tenant.plantId,
        effectiveFrom: addDays(today, -1),
      },
      {
        ...base,
        id: newId(),
        ratePaise: 50_000,
        partyId: party,
        siteId: site,
        plantId: tenant.plantId,
        effectiveFrom: addDays(today, 1),
      },
      {
        ...base,
        id: newId(),
        ratePaise: 60_000,
        partyId: party,
        siteId: site,
        plantId: restricted,
        effectiveFrom: today,
      },
    ]);
  });
  await withTenant(h.dbh.db, other.accountId, (tx) =>
    tx.insert(schema.royaltyPasses).values({
      id: otherPassId,
      accountId: other.accountId,
      plantId: other.plantId,
      passNo: "OUTSIDE",
      brassMilli: 9000,
      captureMethod: "typed",
    }),
  );
});

afterAll(async () => {
  await h?.close();
});

const trip = (over: Record<string, unknown> = {}) => ({
  plant_id: tenant.plantId,
  vehicle_reg: "MH12AB0101",
  party_id: party,
  items: [{ material_id: material, qty_milli: 3000 }],
  pay_mode: "credit",
  ...over,
});

describe("web dispatch contracts", () => {
  it("returns only the signed-in user's active membership and accessible plant settings", async () => {
    const anonymous = await h.app.inject({ method: "GET", url: "/v1/me" });
    expect(anonymous.statusCode).toBe(401);
    const result = await call(h, limited, "GET", "/v1/me");
    expect(result.statusCode, result.body).toBe(200);
    expect(result.headers["cache-control"]).toBe("private, no-store");
    expect(result.json()).toMatchObject({
      user: { id: limitedUser, name: "partner" },
      membership: {
        role: "partner",
        hideMoney: true,
        historyDays: 7,
        plantIds: [tenant.plantId],
        permissions: { "trip.edit.any": false },
      },
      plants: [
        {
          id: tenant.plantId,
          settings: { challanLang: "hi", copies: 2, royaltyMode: "per_trip", gstEnabled: true },
        },
      ],
    });
    expect(result.json().plants).toHaveLength(1);
    expect(result.json().user).not.toHaveProperty("authUserId");
    expect(
      (
        await h.app.inject({
          method: "GET",
          url: "/v1/me",
          headers: { authorization: limited.headers.authorization },
        })
      ).statusCode,
    ).toBe(200);
    const foreign = await call(h, limited, "GET", "/v1/me", undefined, { "x-device-id": owner.deviceId });
    expect(foreign.json()).toMatchObject({ code: "unauthorized", details: { reason: "unknown_device" } });
  });

  it("validates optional pass plant and availability, flags short passes and exposes only picker fields", async () => {
    const url = "/v1/trips";
    const none = await call(h, owner, "POST", url, trip());
    expect(none.statusCode, none.body).toBe(201);
    expect(none.json().trip.royaltyPassId).toBeNull();
    for (const id of [bulkPassId, otherPassId, newId()]) {
      const foreign = await call(h, owner, "POST", url, trip({ royalty_pass_id: id }));
      expect(foreign.statusCode, foreign.body).toBe(404);
    }
    const disabled = await call(h, owner, "POST", url, trip({ plant_id: bulk, royalty_pass_id: bulkPassId }));
    expect(disabled.statusCode, disabled.body).toBe(400);
    expect(disabled.json()).toMatchObject({ code: "validation", details: { keys: ["pass_not_enabled"] } });
    const valid = await call(h, limited, "POST", url, trip({ royalty_pass_id: passId }));
    expect(valid.statusCode, valid.body).toBe(201);
    expect(valid.json()).toMatchObject({
      trip: { royaltyPassId: passId },
      flags: expect.arrayContaining(["pass_short"]),
    });
    expect(valid.json().trip).not.toHaveProperty("totalPaise");
    const duplicate = await call(h, owner, "POST", url, trip({ royalty_pass_id: passId }));
    expect(duplicate.statusCode, duplicate.body).toBe(409);
    expect(duplicate.json()).toMatchObject({
      code: "duplicate_key",
      details: { challan_no: valid.json().trip.challanNo },
    });
    const passes = await call(h, limited, "GET", "/v1/masters/royalty_passes?q=W");
    expect(passes.json().rows).toEqual([{ id: passId, passNo: "W-100", brassMilli: 1000 }]);
    expect((await call(h, limited, "GET", `/v1/masters/royalty_passes?plant=${bulk}`)).statusCode).toBe(403);
  });

  it("keeps the online preview rate in sync with the dispatch price, with Hide Money denied", async () => {
    const url = `/v1/masters/rates?plant=${tenant.plantId}&party_id=${party}&site_id=${site}&material_id=${material}&as_of=${today}&with_defaults=true&limit=1`;
    const result = await call(h, owner, "GET", url);
    expect(result.json().rows).toMatchObject([{ ratePaise: 40_000 }]);
    const created = await call(h, owner, "POST", "/v1/trips", trip({ site_id: site }));
    expect(created.statusCode, created.body).toBe(201);
    expect(created.json().items[0].ratePaise).toBe(40_000);
    expect((await call(h, limited, "GET", url)).statusCode).toBe(403);
  });

  it("lists issued and cancelled invoices and keeps payment ledger rows scoped to the selected plant", async () => {
    const created = await call(h, owner, "POST", "/v1/trips", trip({ plant_id: bulk }));
    const row = created.json().trip;
    expect((await call(h, owner, "POST", `/v1/trips/${row.id}/mark-printed`)).statusCode).toBe(200);
    const issue = await call(h, owner, "POST", "/v1/invoices", {
      party_id: party,
      plant_id: bulk,
      trip_ids: [row.id],
      invoice_date: today,
      expected_total_paise: row.totalPaise,
    });
    expect(issue.statusCode, issue.body).toBe(201);
    const uri = `/v1/invoices?plant=${bulk}&party_id=${party}&limit=1`;
    expect((await call(h, owner, "GET", uri)).json().invoices).toMatchObject([
      { id: issue.json().id, status: "issued" },
    ]);
    expect((await call(h, limited, "GET", "/v1/invoices")).statusCode).toBe(403);
    expect(
      (await call(h, owner, "POST", `/v1/invoices/${issue.json().id}/cancel`, { reason: "Bill correction" }))
        .statusCode,
    ).toBe(200);
    expect((await call(h, owner, "GET", uri)).json().invoices).toMatchObject([
      { id: issue.json().id, status: "cancelled" },
    ]);

    const payment = op("payments", {
      plant_id: bulk,
      party_id: party,
      direction: "in",
      method: "cash",
      amount_paise: 100,
      device_at: new Date().toISOString(),
    });
    expect(await push(h, owner, [payment])).toMatchObject([{ status: "applied" }]);
    expect(await push(h, owner, [payment])).toMatchObject([{ status: "duplicate" }]);
    const ledger = `/v1/parties/${party}/ledger?plant=`;
    expect(
      (await call(h, owner, "GET", ledger + bulk))
        .json()
        .rows.filter((r: { source_type: string }) => r.source_type === "payment"),
    ).toMatchObject([{ source_id: payment.entity_id, credit_paise: 100 }]);
    expect((await call(h, owner, "GET", ledger + tenant.plantId)).json().rows).not.toEqual(
      expect.arrayContaining([expect.objectContaining({ source_id: payment.entity_id })]),
    );
    expect((await call(h, limited, "GET", ledger + bulk)).statusCode).toBe(403);
  });
});
