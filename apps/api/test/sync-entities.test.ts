import { schema } from "@crusherdesk/db";
import { businessDateIST, newId } from "@crusherdesk/shared";
import { and, eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  addMember,
  addPlant,
  as,
  type Client,
  call,
  client,
  createTenant,
  type Harness,
  type Json,
  MONEY_KEYS,
  noonIST,
  op,
  push,
  seedMaterial,
  seedParty,
  seedVehicle,
  startHarness,
  type Tenant,
} from "./support.ts";

// Slice 3 push entities: masters, expenses, cash transfers, boulder, stock adjustments, royalty.
// Scenario numbers are Tech Doc §21 (calc-posting.md).

let h: Harness;
let T: Tenant;
let owner: Client; // web
let op1: Client; // phones
let op2: Client;
let opHM: Client; // Hide Money phone
const plants = { main: "", bulk: "", trip: "", stock: "" };
const ids = { customer: "", supplier: "", transporter: "", yield: "", plain: "", vTons: "", vNoTons: "" };

beforeAll(async () => {
  h = await startHarness();
  T = await createTenant(h, "Entities Co", "+919800000301", "E1");
  plants.main = T.plantId;
  plants.bulk = await addPlant(h, T, "E2", { royaltyMode: "bulk" });
  plants.trip = await addPlant(h, T, "E3", { royaltyMode: "per_trip", lowRoyaltyAlertMilli: 70_000 });
  plants.stock = await addPlant(h, T, "E4");
  const all = [plants.main, plants.bulk, plants.trip, plants.stock];
  await addMember(h, T, { phone: "+919800000302", role: "operator", plantIds: all, historyDays: 2 });
  await addMember(h, T, { phone: "+919800000303", role: "operator", plantIds: all, historyDays: 2 });
  await addMember(h, T, {
    phone: "+919800000304",
    role: "operator",
    plantIds: all,
    historyDays: 2,
    hideMoney: true,
  });
  ids.customer = await seedParty(h, T, "Entity Customer");
  ids.supplier = await seedParty(h, T, "Contractor Supplier", { type: "supplier" });
  ids.transporter = await seedParty(h, T, "Entity Transport", { type: "transporter" });
  ids.yield = await seedMaterial(h, T, "20mm Yield", { yieldBp: 8500 });
  ids.plain = await seedMaterial(h, T, "Dust No Yield");
  ids.vTons = await seedVehicle(h, T, "MH12TT0001", { boulderTonsPerTripMilli: 12_000 });
  ids.vNoTons = await seedVehicle(h, T, "MH12TT0002");
  owner = await client(h, T.ownerPhone);
  op1 = await client(h, "+919800000302", "android");
  op2 = await client(h, "+919800000303", "android");
  opHM = await client(h, "+919800000304", "android");
});
afterAll(async () => h.close());

const now = () => new Date().toISOString();
/** Postings are retired (deleted_at), never removed: only live ones count. */
const livePostings = (table: string) => (table.endsWith("_postings") ? " and deleted_at is null" : "");
const sum = (table: string, col: string, where: string) =>
  as(h, T, async (tx) => {
    const r = await tx.execute<{ n: string }>(
      sql.raw(`select coalesce(sum(${col}), 0) as n from ${table} where (${where})${livePostings(table)}`),
    );
    return Number(r.rows[0]!.n);
  });
const count = (table: string, where: string) =>
  as(h, T, async (tx) => {
    const r = await tx.execute<{ n: string }>(
      sql.raw(`select count(*) as n from ${table} where (${where})${livePostings(table)}`),
    );
    return Number(r.rows[0]!.n);
  });
const flagsOf = (entity: string, id: string) =>
  as(h, T, async (tx) =>
    (
      await tx
        .select()
        .from(schema.auditLog)
        .where(and(eq(schema.auditLog.entity, entity), eq(schema.auditLog.entityId, id)))
    ).flatMap((a) => a.flags ?? []),
  );
const first = async (c: Client, o: object) => (await push(h, c, [o]))[0]!;
const upsertOf = (o: { entity: string; entity_id: string; payload: Json }, v: number, payload: Json) => ({
  ...o,
  op_id: newId(),
  action: "upsert",
  base_version: v,
  payload: { ...o.payload, ...payload },
});

describe("masters over sync: materials, sites, rates, freight rates", () => {
  const material = (over: Json = {}) =>
    op("materials", {
      name_mr: "१० मिमी खडी",
      tons_per_brass_milli: 4500,
      default_rate_paise: 300_000,
      hsn: "2517",
      gst_bp: 500,
      ...over,
    });

  it("an owner creates and edits a material; the edit bumps the version and is audited", async () => {
    const m = material();
    const created = await first(owner, m);
    expect(created).toMatchObject({ status: "applied", version: 1 });
    const edited = await first(owner, upsertOf(m, 1, { tons_per_brass_milli: 4200 }));
    expect(edited).toMatchObject({ status: "applied", version: 2 });
    const [row] = await as(h, T, (tx) =>
      tx.select().from(schema.materials).where(eq(schema.materials.id, m.entity_id)),
    );
    expect(row).toMatchObject({
      nameMr: "१० मिमी खडी",
      tonsPerBrassMilli: 4200,
      sellUnit: "brass",
      gstBp: 500,
    });
    expect(await count("audit_log", `entity_id = '${m.entity_id}'`)).toBe(2);
  });

  it("a new material keeps tons per brass and HSN blank; clearing them on edit saves them as empty", async () => {
    const m = op("materials", { name_mr: "Blank Stone" });
    expect(await first(owner, m)).toMatchObject({ status: "applied", version: 1 });
    const read = async () =>
      (
        await as(h, T, (tx) => tx.select().from(schema.materials).where(eq(schema.materials.id, m.entity_id)))
      )[0]!;
    expect(await read()).toMatchObject({ tonsPerBrassMilli: null, hsn: null, defaultRatePaise: 0 });
    expect(await first(owner, upsertOf(m, 1, { tons_per_brass_milli: 4200, hsn: "2517" }))).toMatchObject({
      status: "applied",
    });
    expect(await read()).toMatchObject({ tonsPerBrassMilli: 4200, hsn: "2517" });
    expect(await first(owner, upsertOf(m, 2, { tons_per_brass_milli: null, hsn: null }))).toMatchObject({
      status: "applied",
    });
    expect(await read()).toMatchObject({ tonsPerBrassMilli: null, hsn: null });
  });

  it("operators can set and revise only today's plant customer price without changing defaults", async () => {
    const payload = {
      plant_id: plants.main,
      material_id: ids.plain,
      party_id: ids.customer,
      rate_paise: 120000,
      effective_from: businessDateIST(new Date()),
      type: "ex_plant",
    };
    const rate = op("rates", payload);
    expect(await first(opHM, op("rates", payload))).toMatchObject({ code: "forbidden" });
    const saved = await first(op1, rate);
    expect(saved.status).toBe("applied");
    const revise = (over: Json) =>
      op(
        "rates",
        { ...payload, rate_paise: 130000, ...over },
        { entity_id: rate.entity_id, base_version: saved.version },
      );
    for (const over of [
      { plant_id: null },
      { party_id: null },
      { plant_id: plants.bulk },
      { effective_from: "2020-01-01" },
      { freight_rate_paise: 1 },
    ])
      expect(await first(op1, revise(over))).toMatchObject({ code: "forbidden" });
    expect(await first(op1, op("rates", payload))).toMatchObject({ code: "forbidden" });
    expect(await first(op1, revise({}))).toMatchObject({ status: "applied" });
    expect(await first(op1, revise({}))).toMatchObject({ code: "forbidden" });
    expect(await sum("rates", "rate_paise", `id = '${rate.entity_id}'`)).toBe(130000);
  });

  it("operators cannot add an all-plant material or set its owner fields, Hide Money members cannot touch materials, neither touches default rate cards; bad payloads are validation errors", async () => {
    expect(await first(op1, material())).toMatchObject({ status: "rejected", code: "forbidden" });
    expect(await first(opHM, material())).toMatchObject({ status: "rejected", code: "forbidden" });
    expect(await first(owner, material({ tons_per_brass_milli: -1 }))).toMatchObject({
      status: "rejected",
      code: "validation",
    });
    expect(await first(owner, material({ yield_bp: 12_000 }))).toMatchObject({
      status: "rejected",
      code: "validation",
    });
    const rate = op("rates", { material_id: ids.plain, rate_paise: 1, effective_from: "2026-01-01" });
    expect(await first(op1, rate)).toMatchObject({ code: "forbidden" });
    expect(await first(opHM, rate)).toMatchObject({ code: "forbidden" });
  });

  it("operators add and edit a material of their plant: name, unit and price only", async () => {
    const mine = op("materials", {
      plant_id: plants.main,
      name_mr: "ऑपरेटर खडी",
      sell_unit: "ton",
      default_rate_paise: 250_000,
    });
    const added = await first(op1, mine);
    expect(added).toMatchObject({ status: "applied" });
    const edit = (payload: Json, version = added.version as number) =>
      op("materials", payload, { entity_id: mine.entity_id, base_version: version });
    const renamed = await first(
      op1,
      edit({
        name_mr: "ऑपरेटर खडी 20mm",
        name_en: "Operator 20mm",
        sell_unit: "brass",
        default_rate_paise: 260_000,
      }),
    );
    expect(renamed).toMatchObject({ status: "applied" });
    const [row] = await as(h, T, (tx) =>
      tx.select().from(schema.materials).where(eq(schema.materials.id, mine.entity_id)),
    );
    expect(row).toMatchObject({
      plantId: plants.main,
      nameMr: "ऑपरेटर खडी 20mm",
      nameEn: "Operator 20mm",
      sellUnit: "brass",
      defaultRatePaise: 260_000,
      gstBp: 500,
      openingStockMilli: 0,
      active: true,
      hsn: null,
    });

    // The phone sends only what changed: a name-only edit keeps the stored unit and price.
    const nameOnly = await first(op1, edit({ name_mr: "ऑपरेटर खडी 20mm" }, renamed.version as number));
    expect(nameOnly).toMatchObject({ status: "applied" });
    expect(
      await sum("materials", "default_rate_paise", `id = '${mine.entity_id}' and sell_unit = 'brass'`),
    ).toBe(260_000);

    const elsewhere = await addPlant(h, T, "E9");
    const allPlants = await seedMaterial(h, T, "All-plant Stone");
    const refused = [
      op("materials", { name_mr: "सर्व प्लांट", default_rate_paise: 1 }), // all plants
      op("materials", { plant_id: null, name_mr: "सर्व प्लांट" }),
      op("materials", { plant_id: elsewhere, name_mr: "दुसरा प्लांट" }), // not their plant
      op("materials", { plant_id: plants.main, name_mr: "HSN", hsn: "2517" }),
      op("materials", { plant_id: plants.main, name_mr: "Stock", opening_stock_milli: 5_000 }),
      op("materials", { plant_id: plants.main, name_mr: "Off", active: false }),
      edit({ name_mr: "GST", gst_bp: 1800 }, renamed.version as number),
      edit({ name_mr: "Moved", plant_id: plants.bulk }, renamed.version as number),
      op("materials", { name_mr: "All-plant HSN", hsn: "2517" }, { entity_id: allPlants, base_version: 1 }),
    ];
    for (const o of refused)
      expect(await first(op1, o)).toMatchObject({ status: "rejected", code: "forbidden" });
    expect(
      await first(opHM, op("materials", { plant_id: plants.main, name_mr: "Hidden", default_rate_paise: 1 })),
    ).toMatchObject({ code: "forbidden" });
    expect(await count("materials", `id = '${allPlants}' and name_mr = 'All-plant Stone'`)).toBe(1);
    expect(await sum("materials", "gst_bp", `id = '${mine.entity_id}'`)).toBe(500);

    // An all-plant material: name, unit and price, like their own (the plant stays all-plant).
    const shared = op(
      "materials",
      { name_mr: "सर्व प्लांट खडी", sell_unit: "ton", default_rate_paise: 90_000 },
      { entity_id: allPlants, base_version: 1 },
    );
    expect(await first(op1, shared)).toMatchObject({ status: "applied" });
    expect(
      await count(
        "materials",
        `id = '${allPlants}' and plant_id is null and name_mr = 'सर्व प्लांट खडी' and sell_unit = 'ton' and default_rate_paise = 90000`,
      ),
    ).toBe(1);
  });

  it("operators edit any vehicle's number, ownership, capacity and tare; Hide Money operators too", async () => {
    const reg = (n: string) => `MH12VE${n}`;
    const id = await seedVehicle(h, T, reg("0001"));
    const edit = (version: number) =>
      op(
        "vehicles",
        { reg_no: reg("0009"), owner_type: "hired", capacity_brass_milli: 4_500, tare_kg: 7_200 },
        { entity_id: id, base_version: version },
      );
    expect(await first(op1, edit(1))).toMatchObject({ status: "applied" });
    expect(
      await count(
        "vehicles",
        `id = '${id}' and reg_no = '${reg("0009")}' and owner_type = 'hired' and capacity_brass_milli = 4500 and tare_kg = 7200`,
      ),
    ).toBe(1);
    expect(await first(opHM, edit(2))).toMatchObject({ status: "applied" });
  });

  it("operators correct any customer's name, phone and village; GSTIN, credit and type stay with the owner", async () => {
    const c = op("parties", {
      type: "customer",
      name: "Kale",
      phone: "+919811100001",
      gstin: "27AAAAA0000A1Z5",
      credit_limit_paise: 5_000_000,
      credit_days: 15,
    });
    const created = await first(owner, c);
    const supplier = await seedParty(h, T, "Contact Supplier", { type: "supplier" });
    expect(created).toMatchObject({ status: "applied" });
    let version = created.version as number;
    const contact = (payload: Json) =>
      op("parties", { type: "customer", ...payload }, { entity_id: c.entity_id, base_version: version });
    const fixed = await first(
      op1,
      contact({ name: "Kale Patil", phone: "+919811100002", address: "Wagholi" }),
    );
    expect(fixed).toMatchObject({ status: "applied" });
    version = fixed.version as number;
    const hidden = await first(
      opHM,
      contact({ name: "Kale Patil", phone: "+919811100002", address: "Wagholi Gaon" }),
    );
    expect(hidden).toMatchObject({ status: "applied" });
    version = hidden.version as number;
    for (const over of [
      { name: "x", gstin: "27BBBBB0000B1Z5" },
      { name: "x", state_code: "27" },
      { name: "x", gst_enabled: true },
      { name: "x", credit_limit_paise: 1 },
      { name: "x", credit_days: 0 },
      { name: "x", credit_policy: "off" },
      { name: "x", active: false },
      { name: "x", type: "supplier" },
    ])
      expect(await first(op1, contact(over))).toMatchObject({ status: "rejected", code: "forbidden" });
    expect(
      await first(
        op1,
        op("parties", { type: "supplier", name: "Renamed" }, { entity_id: supplier, base_version: 1 }),
      ),
    ).toMatchObject({ code: "forbidden" });
    // A name-only edit keeps the stored phone and village.
    const named = await first(op1, contact({ name: "Kale Patil" }));
    expect(named).toMatchObject({ status: "applied" });
    version = named.version as number;
    // Another customer's number is refused as a clean rejection, never a server error.
    await seedParty(h, T, "Other Kale", { phone: "+919811100009" });
    expect(await first(op1, contact({ name: "Kale Patil", phone: "+919811100009" }))).toMatchObject({
      status: "rejected",
    });
    const [row] = await as(h, T, (tx) =>
      tx.select().from(schema.parties).where(eq(schema.parties.id, c.entity_id)),
    );
    expect(row).toMatchObject({
      type: "customer",
      name: "Kale Patil",
      phone: "+919811100002",
      address: "Wagholi Gaon",
      gstin: "27AAAAA0000A1Z5",
      creditLimitPaise: 5_000_000,
      creditDays: 15,
      active: true,
    });
  });

  it("a site belongs to a customer; any trip creator may add one; the next trip carries its name", async () => {
    const site = op("party_sites", { party_id: ids.customer, name: "Baner Site", distance_km_x10: 125 });
    expect(await first(op1, site)).toMatchObject({ status: "applied" });
    expect(
      await first(op1, op("party_sites", { party_id: ids.supplier, name: "Not a customer" })),
    ).toMatchObject({ code: "not_found" });
    expect(await first(op1, op("party_sites", { party_id: newId(), name: "Nobody" }))).toMatchObject({
      code: "not_found",
    });
    const t = op("trips", {
      plant_id: plants.main,
      vehicle_id: ids.vTons,
      party_id: ids.customer,
      site_id: site.entity_id,
      items: [{ id: newId(), material_id: ids.plain, qty_milli: 1000 }],
      pay_mode: "credit",
      device_at: now(),
      challan_no: null,
    });
    expect(await first(op1, t)).toMatchObject({ status: "applied" });
    const [trip] = await as(h, T, (tx) =>
      tx.select().from(schema.trips).where(eq(schema.trips.id, t.entity_id)),
    );
    expect(trip!.siteName).toBe("Baner Site");
  });

  it("a pushed rate prices the next trip; a back-dated one does not reprice older trips (48)", async () => {
    const m = op("materials", {
      name_mr: "Rate Test Stone",
      tons_per_brass_milli: 4500,
      default_rate_paise: 300_000,
    });
    await first(owner, m);
    const rate = op("rates", {
      material_id: m.entity_id,
      party_id: ids.customer,
      type: "ex_plant",
      rate_paise: 250_000,
      effective_from: noonIST(10).slice(0, 10),
    });
    expect(await first(owner, rate)).toMatchObject({ status: "applied" });
    const trip = (at: string) =>
      op("trips", {
        plant_id: plants.main,
        vehicle_id: ids.vTons,
        party_id: ids.customer,
        items: [{ id: newId(), material_id: m.entity_id, qty_milli: 2000 }],
        pay_mode: "credit",
        device_at: at,
        challan_no: null,
      });
    const oldTrip = trip(noonIST(12));
    const newTrip = trip(now());
    await push(h, op1, [oldTrip, newTrip]);
    const rows = await as(h, T, (tx) =>
      tx.select().from(schema.trips).where(sql`id in (${oldTrip.entity_id}, ${newTrip.entity_id})`),
    );
    const total = (id: string) => rows.find((r) => r.id === id)!.totalPaise;
    expect(total(oldTrip.entity_id)).toBe(600_000); // default ₹3,000 × 2 brass: the rate did not exist yet
    expect(total(newTrip.entity_id)).toBe(500_000); // customer rate ₹2,500 × 2 brass
    const [item] = await as(h, T, (tx) =>
      tx.select().from(schema.tripItems).where(eq(schema.tripItems.tripId, newTrip.entity_id)),
    );
    expect(item!.rateId).toBe(rate.entity_id);
  });

  it("rates point only at this account's masters; a site must belong to the rate's customer", async () => {
    const B = await createTenant(h, "Foreign Co", "+919800000391", "F1");
    const foreignMaterial = await seedMaterial(h, B, "Foreign Stone");
    const rate = (over: Json) =>
      op("rates", { material_id: ids.plain, rate_paise: 100_000, effective_from: "2026-01-01", ...over });
    expect(await first(owner, rate({ material_id: foreignMaterial }))).toMatchObject({
      status: "rejected",
      code: "not_found",
    });
    const site = op("party_sites", { party_id: ids.customer, name: "Other Site" });
    await first(op1, site);
    const other = await seedParty(h, T, "Someone Else");
    expect(await first(owner, rate({ party_id: other, site_id: site.entity_id }))).toMatchObject({
      code: "not_found",
    });
    expect(await first(owner, rate({ site_id: site.entity_id }))).toMatchObject({ code: "validation" }); // site needs its customer
    expect(await first(owner, rate({ party_id: ids.customer, site_id: site.entity_id }))).toMatchObject({
      status: "applied",
    });
  });

  it("freight rates: per_unit needs a unit, the payee must be a transporter; delete and restore follow the owner", async () => {
    const fr = (over: Json) =>
      op("freight_rates", {
        transporter_id: ids.transporter,
        basis: "per_trip",
        amount_paise: 150_000,
        effective_from: "2026-01-01",
        ...over,
      });
    expect(await first(owner, fr({ basis: "per_unit" }))).toMatchObject({ code: "validation" });
    expect(await first(owner, fr({ transporter_id: ids.customer }))).toMatchObject({ code: "not_found" });
    const ok = fr({ basis: "per_unit", unit: "brass" });
    expect(await first(owner, ok)).toMatchObject({ status: "applied" });
    const del = { ...ok, op_id: newId(), action: "delete", payload: {} };
    expect(await first(owner, del)).toMatchObject({ status: "applied" });
    expect(await first(op1, { ...del, op_id: newId() })).toMatchObject({ code: "forbidden" });
    expect(await count("freight_rates", `id = '${ok.entity_id}' and deleted_at is not null`)).toBe(1);
    expect(await first(owner, { ...del, op_id: newId(), action: "restore" })).toMatchObject({
      status: "applied",
    });
    expect(await count("freight_rates", `id = '${ok.entity_id}' and deleted_at is null`)).toBe(1);
  });
});

describe("expenses and cash transfers", () => {
  const expense = (over: Json = {}) =>
    op("expenses", {
      plant_id: plants.main,
      category: "diesel",
      method: "cash",
      amount_paise: 120_000,
      device_at: now(),
      ...over,
    });
  const cash = (id: string) => sum("cash_postings", "amount_paise", `source_id = '${id}'`);

  it("a cash expense leaves the drawer; edit re-derives; only the creator or owner edits; delete and restore follow", async () => {
    const e = expense();
    const created = await first(op1, e);
    expect(created.status).toBe("applied");
    expect(await cash(e.entity_id)).toBe(-120_000);

    const edited = await first(op1, upsertOf(e, created.version, { amount_paise: 90_000 }));
    expect(edited.status).toBe("applied");
    expect(await cash(e.entity_id)).toBe(-90_000);
    expect(await first(op2, upsertOf(e, edited.version, { amount_paise: 1 }))).toMatchObject({
      status: "rejected",
      code: "forbidden",
    });
    expect(await first(owner, upsertOf(e, edited.version, { method: "upi" }))).toMatchObject({
      status: "applied",
    });
    expect(await cash(e.entity_id)).toBe(0); // switched to UPI: nothing in the drawer

    await first(owner, upsertOf(e, edited.version + 1, { method: "cash", amount_paise: 90_000 }));
    const del = { ...e, op_id: newId(), action: "delete", payload: {} };
    expect(await first(owner, del)).toMatchObject({ status: "applied" });
    expect(await cash(e.entity_id)).toBe(0);
    await first(owner, { ...del, op_id: newId(), action: "restore" });
    expect(await cash(e.entity_id)).toBe(-90_000);
  });

  it("Hide Money devices type their own expenses; a foreign vehicle id is refused", async () => {
    expect(await first(opHM, expense({ amount_paise: 25_000 }))).toMatchObject({ status: "applied" });
    expect(await first(op1, expense({ vehicle_id: newId() }))).toMatchObject({ code: "not_found" });
    expect(await first(op1, expense({ vehicle_id: ids.vTons }))).toMatchObject({ status: "applied" });
    expect(await first(op1, expense({ amount_paise: 0 }))).toMatchObject({ code: "validation" });
    expect(await first(op1, expense({ plant_id: newId() }))).toMatchObject({ code: "forbidden" });
  });

  it("handover and deposit take cash out, float in adds; Hide Money devices send no transfers", async () => {
    const t = (kind: string, amount: number) =>
      op("cash_transfers", {
        plant_id: plants.main,
        kind,
        amount_paise: amount,
        device_at: now(),
        ...(kind === "handover" ? { to_user_id: T.ownerUserId } : {}),
      });
    const [h1, d1, f1] = [t("handover", 500_000), t("deposit", 300_000), t("float_in", 100_000)];
    await first(op1, h1);
    await first(owner, d1);
    await first(owner, f1);
    expect([await cash(h1.entity_id), await cash(d1.entity_id), await cash(f1.entity_id)]).toEqual([
      -500_000, -300_000, 100_000,
    ]);
    expect(await first(op1, t("deposit", 1))).toMatchObject({ code: "forbidden" });
    expect(await first(opHM, t("handover", 1))).toMatchObject({ code: "forbidden" });
    expect(
      await first(
        owner,
        op("cash_transfers", {
          plant_id: plants.main,
          kind: "handover",
          amount_paise: 1,
          to_user_id: newId(),
          device_at: now(),
        }),
      ),
    ).toMatchObject({ code: "not_found" });
  });
});

describe("44–46: boulder intake and stock", () => {
  const boulder = (over: Json = {}) =>
    op("boulder_entries", {
      plant_id: plants.stock,
      supplier_id: ids.supplier,
      vehicle_id: ids.vTons,
      billing: "per_trip",
      rate_paise: 400_000,
      device_at: now(),
      ...over,
    });
  const produced = (entryId: string, material?: string) =>
    sum(
      "stock_postings",
      "delta_brass_milli",
      `source_type = 'produced_est' and source_id = '${entryId}'${material ? ` and material_id = '${material}'` : ""}`,
    );

  it("44: 15 identical contractor trips are one bulk entry: 15 rows, one batch_id, supplier credited each", async () => {
    const batch = newId();
    const ops = Array.from({ length: 15 }, () => boulder({ batch_id: batch }));
    const results = await push(h, op1, ops);
    expect(results.every((r) => r.status === "applied")).toBe(true);
    expect(await count("boulder_entries", `batch_id = '${batch}'`)).toBe(15);
    expect(
      await sum("party_postings", "credit_paise", `source_type = 'boulder' and party_id = '${ids.supplier}'`),
    ).toBeGreaterThanOrEqual(15 * 400_000);
    // vehicle's usual 12 t per trip × 85% yield ÷ 4.5 t per brass = 2.267 brass each, only for the material with a yield
    const total = await sum(
      "stock_postings",
      "delta_brass_milli",
      `source_type = 'produced_est' and source_id in (select id from boulder_entries where batch_id = '${batch}')`,
    );
    expect(total).toBe(15 * 2267);
    expect(await produced(ops[0]!.entity_id, ids.plain)).toBe(0);
  });

  it("45: per-trip load of a vehicle with no tons-per-trip is saved, owes the trip rate, skips the estimate and warns", async () => {
    const e = boulder({ vehicle_id: ids.vNoTons });
    expect(await first(op1, e)).toMatchObject({ status: "applied" });
    const [row] = await as(h, T, (tx) =>
      tx.select().from(schema.boulderEntries).where(eq(schema.boulderEntries.id, e.entity_id)),
    );
    expect(row).toMatchObject({ tonsMilli: null, amountPaise: 400_000, vehicleReg: "MH12TT0002" });
    expect(await produced(e.entity_id)).toBe(0);
    expect(await flagsOf("boulder_entries", e.entity_id)).toContain("tons_unknown");
    // weighed tons win over the vehicle's usual figure, per-ton billing prices them: 20.5 t × ₹850
    const w = boulder({
      vehicle_id: ids.vNoTons,
      billing: "per_ton",
      tons_milli: 20_500,
      rate_paise: 85_000,
    });
    await first(op1, w);
    expect(await sum("boulder_entries", "amount_paise", `id = '${w.entity_id}'`)).toBe(1_742_500);
    expect(await produced(w.entity_id, ids.yield)).toBe(Math.round((20_500 * 8500 * 1000) / (10_000 * 4500)));
    // per-ton with unknown tons cannot be priced
    const u = boulder({ vehicle_id: ids.vNoTons, billing: "per_ton" });
    await first(op1, u);
    expect(await sum("boulder_entries", "amount_paise", `id = '${u.entity_id}'`)).toBe(0);
  });

  it("own quarry owes nobody; a Hide Money device sends no rate and the entry owes nothing; delete and restore re-derive", async () => {
    const own = boulder({ supplier_id: null });
    await first(op1, own);
    expect(await count("party_postings", `source_type = 'boulder' and source_id = '${own.entity_id}'`)).toBe(
      0,
    );
    expect(await produced(own.entity_id)).toBe(2267);

    const priced = boulder();
    expect(await first(opHM, priced)).toMatchObject({ status: "rejected", code: "forbidden" });
    const qtyOnly = op("boulder_entries", {
      plant_id: plants.stock,
      vehicle_id: ids.vTons,
      billing: "per_trip",
      supplier_id: ids.supplier,
      device_at: now(),
    });
    expect(await first(opHM, qtyOnly)).toMatchObject({ status: "applied" });
    expect(
      await count("party_postings", `source_type = 'boulder' and source_id = '${qtyOnly.entity_id}'`),
    ).toBe(0);

    const del = { ...own, op_id: newId(), action: "delete", payload: {} };
    await first(owner, del);
    expect(await produced(own.entity_id)).toBe(0);
    await first(owner, { ...del, op_id: newId(), action: "restore" });
    expect(await produced(own.entity_id)).toBe(2267);
  });

  it("46: a material with no yield moves only by adjustments and sales; adjustments are owner/partner", async () => {
    const stock = () =>
      sum(
        "stock_postings",
        "delta_brass_milli",
        `plant_id = '${plants.stock}' and material_id = '${ids.plain}'`,
      );
    expect(await stock()).toBe(0); // boulder entries above produced nothing for it
    const adj = op("stock_adjustments", {
      plant_id: plants.stock,
      material_id: ids.plain,
      delta_brass_milli: 20_000,
      reason: "opening count",
      device_at: now(),
    });
    expect(await first(owner, adj)).toMatchObject({ status: "applied" });
    expect(await first(op1, { ...adj, op_id: newId(), entity_id: newId() })).toMatchObject({
      code: "forbidden",
    });
    expect(
      await first(
        owner,
        op("stock_adjustments", {
          plant_id: plants.stock,
          material_id: newId(),
          delta_brass_milli: 1,
          reason: "x",
          device_at: now(),
        }),
      ),
    ).toMatchObject({ code: "not_found" });
    expect(
      await first(
        owner,
        op("stock_adjustments", {
          plant_id: plants.stock,
          material_id: ids.plain,
          delta_brass_milli: 0,
          reason: "x",
          device_at: now(),
        }),
      ),
    ).toMatchObject({ code: "validation" });
    const sale = op("trips", {
      plant_id: plants.stock,
      vehicle_id: ids.vTons,
      party_id: ids.customer,
      items: [{ id: newId(), material_id: ids.plain, qty_milli: 3000 }],
      pay_mode: "credit",
      device_at: now(),
      challan_no: null,
    });
    await first(op1, sale);
    expect(await stock()).toBe(17_000);
    const neg = op("stock_adjustments", {
      plant_id: plants.stock,
      material_id: ids.plain,
      delta_brass_milli: -2000,
      reason: "spillage",
      device_at: now(),
    });
    await first(owner, neg);
    expect(await stock()).toBe(15_000);
  });
});

describe("40–43: royalty register", () => {
  const purchase = (plant: string, brass: number, over: Json = {}) =>
    op("royalty_purchases", {
      plant_id: plant,
      brass_milli: brass,
      amount_paise: brass * 60,
      reference: "RC-1",
      device_at: now(),
      ...over,
    });
  const pass = (no: string, brass: number, over: Json = {}) =>
    op("royalty_passes", {
      plant_id: plants.trip,
      pass_no: no,
      brass_milli: brass,
      capture_method: "typed",
      ...over,
    });
  const tripWith = (passId: string | null, qty = 3000, over: Json = {}) =>
    op("trips", {
      plant_id: plants.trip,
      vehicle_id: ids.vTons,
      party_id: ids.customer,
      items: [{ id: newId(), material_id: ids.plain, qty_milli: qty }],
      pay_mode: "credit",
      device_at: now(),
      challan_no: null,
      royalty_pass_id: passId,
      ...over,
    });

  it("purchases are for money roles (owner, partner, accountant), never operators or Hide Money", async () => {
    expect(await first(owner, purchase(plants.trip, 100_000))).toMatchObject({ status: "applied" });
    expect(await first(op1, purchase(plants.trip, 1))).toMatchObject({ code: "forbidden" });
    expect(await first(opHM, purchase(plants.trip, 1))).toMatchObject({ code: "forbidden" });
    expect(await first(owner, purchase(plants.trip, 1, { material_id: newId() }))).toMatchObject({
      code: "not_found",
    });
  });

  it("41: the same pass scanned on two phones: second is duplicate_key with the first's id; the using trip is found online", async () => {
    const a = pass("TP-1001", 5000);
    const b = pass("TP-1001", 5000);
    const t1 = tripWith(a.entity_id);
    const t2 = tripWith(b.entity_id);
    expect(await push(h, op1, [a, t1])).toMatchObject([{ status: "applied" }, { status: "applied" }]);
    const second = await push(h, op2, [b, t2]);
    expect(second[0]).toMatchObject({ status: "rejected", code: "duplicate_key", canonical_id: a.entity_id });
    // the second trip was re-pointed at the canonical pass, which trip one already uses
    expect(second[1]).toMatchObject({ status: "rejected", code: "duplicate_key" });
    const using = await call(h, owner, "GET", `/v1/trips?royalty_pass_id=${a.entity_id}`);
    expect(using.json().trips.map((t: Json) => t.id)).toEqual([t1.entity_id]);
  });

  it("42: a pass with less brass than the trip carries is saved and flagged", async () => {
    const short = pass("TP-1002", 2000);
    const enough = pass("TP-1003", 3000);
    const ts = tripWith(short.entity_id, 3000);
    const te = tripWith(enough.entity_id, 3000);
    await push(h, op1, [short, enough, ts, te]);
    expect(await flagsOf("trips", ts.entity_id)).toContain("pass_short");
    expect(await flagsOf("trips", te.entity_id)).not.toContain("pass_short");
    expect(await count("trips", `id = '${ts.entity_id}'`)).toBe(1);
  });

  it("40 / 43 (data level): bulk plants have no passes to chase; the balance is purchases − passes against the alert threshold", async () => {
    await first(owner, purchase(plants.bulk, 50_000));
    await first(owner, purchase(plants.bulk, 10_000));
    await push(h, op1, [tripWith(null, 1000, { plant_id: plants.bulk }), tripWith(null, 1000)]);

    const noPass = (mode: string) =>
      count(
        "trips t join plant_settings s on s.plant_id = t.plant_id",
        `s.royalty_mode = '${mode}' and t.royalty_pass_id is null and t.deleted_at is null and t.status not in ('cancelled','rejected')`,
      );
    expect(await noPass("bulk")).toBeGreaterThan(0); // trips exist there …
    // … but "Trips Without Pass" is a per_trip-plant figure, and the bulk plant's balance is purchases only
    expect(await noPass("per_trip")).toBeGreaterThan(0);
    const balance = async (plant: string) =>
      (await sum("royalty_purchases", "brass_milli", `plant_id = '${plant}' and deleted_at is null`)) -
      (await sum("royalty_passes", "brass_milli", `plant_id = '${plant}' and deleted_at is null`));
    expect(await balance(plants.bulk)).toBe(60_000);
    // per_trip plant: 100 brass bought, passes 5 + 2 + 3 brass logged above → 90 brass, over the 70 threshold … until more passes land
    expect(await balance(plants.trip)).toBe(100_000 - (5000 + 2000 + 3000));
    await first(op1, pass("TP-1004", 25_000));
    const low = await balance(plants.trip);
    const [settings] = await as(h, T, (tx) =>
      tx.select().from(schema.plantSettings).where(eq(schema.plantSettings.plantId, plants.trip)),
    );
    const threshold = settings!.lowRoyaltyAlertMilli!;
    expect(low).toBeLessThan(threshold);
  });
});

describe("pull carries the new entities, redacted for Hide Money", () => {
  it("money roles get rates and amounts; a Hide Money phone gets neither, and only its own expenses", async () => {
    const pull = async (c: Client) =>
      (await call(h, c, "GET", "/v1/sync/pull?cursor=0&limit=1000")).json().rows as Record<string, Json[]>;
    const ownerRows = await pull(op2);
    expect(ownerRows.rates!.length).toBeGreaterThan(0);
    expect(ownerRows.boulder_entries!.some((b) => b.amountPaise > 0)).toBe(true);
    expect(ownerRows.expenses!.length).toBeGreaterThanOrEqual(3); // every typist's expenses in its plants
    const hm = await pull(opHM);
    expect(hm.rates).toBeUndefined();
    expect(hm.freight_rates).toBeUndefined();
    expect(hm.cash_transfers).toBeUndefined();
    expect(hm.royalty_purchases).toBeUndefined();
    const leaked = MONEY_KEYS.filter((k) =>
      JSON.stringify([hm.boulder_entries, hm.materials]).includes(`"${k}"`),
    );
    expect(leaked).toEqual([]);
    expect(hm.expenses).toHaveLength(1); // only the one it typed itself
  });
});
