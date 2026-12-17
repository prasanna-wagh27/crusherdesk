import { schema } from "@crusherdesk/db";
import { newId } from "@crusherdesk/shared";
import { and, eq, sql } from "drizzle-orm";
import { strToU8, zipSync } from "fflate";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildXlsx, type XlsxSheet } from "../../worker/src/jobs/xlsx.ts";
import {
  addMember,
  as,
  type Client,
  call,
  client,
  createTenant,
  type Harness,
  type Json,
  seedParty,
  startHarness,
  type Tenant,
} from "./support.ts";

// Slice 5: Excel master import (scenario 49: dry run lists row errors; commit is all-or-nothing per file).

let h: Harness;
let T: Tenant;
let B: Tenant;
let owner: Client;
let partner: Client;
let acct: Client;
let operator: Client;
let otherOwner: Client;
const XLSX = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

beforeAll(async () => {
  h = await startHarness();
  T = await createTenant(h, "Import Co", "+919800003001", "I1");
  B = await createTenant(h, "Other Import Co", "+919800003099", "I9");
  await addMember(h, T, {
    phone: "+919800003002",
    role: "partner",
    plantIds: [T.plantId],
    permissions: { settings: true },
  });
  await addMember(h, T, { phone: "+919800003003", role: "accountant", plantIds: [T.plantId] });
  await addMember(h, T, { phone: "+919800003004", role: "operator", plantIds: [T.plantId] });
  owner = await client(h, T.ownerPhone);
  partner = await client(h, "+919800003002");
  acct = await client(h, "+919800003003");
  operator = await client(h, "+919800003004", "android");
  otherOwner = await client(h, B.ownerPhone);
});
afterAll(() => h.close());

const book = (header: string[], rows: (string | number | null)[][]): Buffer =>
  Buffer.from(buildXlsx([{ name: "Sheet1", header, rows } satisfies XlsxSheet]));

const upload = (c: Client, entity: string, body: Buffer, type = XLSX) =>
  h.app.inject({
    method: "POST",
    url: `/v1/import/${entity}`,
    headers: { ...c.headers, "content-type": type },
    payload: body,
  });
const commit = (c: Client, id: string) => call(h, c, "POST", `/v1/import/${id}/commit`);
const parties = () => as(h, T, (tx) => tx.select().from(schema.parties));

const CUSTOMER_HEADER = [
  "Name",
  "Phone",
  "GSTIN",
  "Credit Limit",
  "Credit Days",
  "GST Enabled",
  "Credit Policy",
];

describe("49: customers with bad rows", () => {
  const bad = [
    ["Patil Builders", "98765 43210", "27ABCDE1234F1Z5", 500_000, 30, "yes", "block"],
    ["Joshi Infra", 9876543211, null, "2,50,000.50", null, "no", "warn"],
    [null, "9876543212", null, null, null, null, null], // no name
    ["Kale & Sons", "12345", null, null, null, null, null], // bad phone
    ["Bad Policy", "9876543213", null, null, null, null, "sometimes"],
    ["Twin", "9876543210", null, null, null, null, null], // same phone as row 2, in the file
    ["Bad Limit", "9876543214", null, 12.345, null, null, null],
  ];

  it("the dry run lists every row error (row, column, code only) and writes nothing", async () => {
    const res = await upload(owner, "customers", book(CUSTOMER_HEADER, bad));
    expect(res.statusCode).toBe(201);
    const j = res.json();
    expect(j).toMatchObject({
      entity: "customers",
      status: "dry_run",
      total_rows: 7,
      valid_rows: 0,
      can_commit: false,
    });
    expect(j.errors).toEqual(
      expect.arrayContaining([
        { row: 4, column: "name", code: "required" },
        { row: 5, column: "phone", code: "bad_phone" },
        { row: 6, column: "credit_policy", code: "not_allowed" },
        { row: 7, column: "phone", code: "duplicate_in_file" },
        { row: 8, column: "credit_limit", code: "too_many_decimals" },
      ]),
    );
    expect(j.error_count).toBe(j.errors.length);
    expect(JSON.stringify(j)).not.toContain("Patil"); // values are never echoed back
    expect(await parties()).toHaveLength(0);

    // commit is refused while errors remain; still nothing imported
    const refused = await commit(owner, j.id);
    expect(refused.statusCode).toBe(400);
    expect(refused.json()).toMatchObject({ code: "validation", details: { keys: ["fix_errors_first"] } });
    expect(await parties()).toHaveLength(0);
  });

  it("with the file fixed, commit imports every row, once", async () => {
    const good = [bad[0]!, bad[1]!, ["Kale & Sons", "9876543215", null, null, null, null, null]];
    const dry = (await upload(owner, "customers", book(CUSTOMER_HEADER, good))).json();
    expect(dry).toMatchObject({ total_rows: 3, valid_rows: 3, error_count: 0, can_commit: true });

    const done = await commit(owner, dry.id);
    expect(done.statusCode).toBe(200);
    expect(done.json()).toEqual({ id: dry.id, entity: "customers", status: "committed", created: 3 });

    const rows = await parties();
    expect(rows.map((p) => p.name).sort()).toEqual(["Joshi Infra", "Kale & Sons", "Patil Builders"]);
    const patil = rows.find((p) => p.name === "Patil Builders")!;
    expect(patil).toMatchObject({
      type: "customer",
      phone: "+919876543210",
      gstin: "27ABCDE1234F1Z5",
      stateCode: "27", // from the GSTIN
      creditLimitPaise: 50_000_000, // ₹5,00,000 in paise
      creditDays: 30,
      gstEnabled: true,
      creditPolicy: "block",
    });
    expect(rows.find((p) => p.name === "Joshi Infra")?.creditLimitPaise).toBe(25_000_050);

    // an audit row per record, and the job keeps no rows (names, phones) after commit
    const creates = await as(h, T, (tx) =>
      tx
        .select()
        .from(schema.auditLog)
        .where(and(eq(schema.auditLog.entity, "parties"), eq(schema.auditLog.action, "create"))),
    );
    expect(creates).toHaveLength(3);
    const [job] = await as(h, T, (tx) =>
      tx.select().from(schema.importJobs).where(eq(schema.importJobs.id, dry.id)),
    );
    expect(job).toMatchObject({ status: "committed", result: { created: 3 }, rows: [] });

    expect((await commit(owner, dry.id)).statusCode).toBe(409);
    expect((await commit(owner, dry.id)).json().details.reason).toBe("already_committed");
  });

  it("a second import of the same customers is flagged as existing, row by row", async () => {
    const res = await upload(
      owner,
      "customers",
      book(CUSTOMER_HEADER, [
        ["Patil Builders", "9876543210", null, null, null, null, null],
        ["Brand New", null, null, null, null, null, null],
        ["Brand New", null, null, null, null, null, null],
      ]),
    );
    expect(res.json().errors).toEqual([
      { row: 2, column: "phone", code: "duplicate_existing" },
      { row: 4, column: "name", code: "duplicate_in_file" },
    ]);
  });

  it("is all-or-nothing at commit too: a clash that appears after the dry run rolls the whole file back", async () => {
    const before = (await parties()).length;
    const rows = [
      ["First Race", "9876540001", null, null, null, null, null],
      ["Second Race", "9876540002", null, null, null, null, null],
      ["Third Race", "9876540003", null, null, null, null, null],
    ];
    const dry = (await upload(owner, "customers", book(CUSTOMER_HEADER, rows))).json();
    expect(dry.can_commit).toBe(true);
    // somebody adds one of the phones before the owner commits
    await seedParty(h, T, "Sneaky", { phone: "+919876540003" });

    const res = await commit(owner, dry.id);
    expect(res.statusCode).toBe(409);
    expect(res.json()).toMatchObject({ code: "duplicate_key", details: { row: 4 } });
    expect((await parties()).length).toBe(before + 1); // only the sneaky one
    const [job] = await as(h, T, (tx) =>
      tx.select().from(schema.importJobs).where(eq(schema.importJobs.id, dry.id)),
    );
    expect(job?.status).toBe("dry_run"); // can be fixed and tried again
  });

  it("two commits at once import the file once", async () => {
    const dry = (
      await upload(
        owner,
        "customers",
        book(CUSTOMER_HEADER, [["Once Only", "9876540010", null, null, null, null, null]]),
      )
    ).json();
    const [a, b] = await Promise.all([commit(owner, dry.id), commit(owner, dry.id)]);
    expect([a.statusCode, b.statusCode].sort()).toEqual([200, 409]);
    expect((await parties()).filter((p) => p.name === "Once Only")).toHaveLength(1);
  });
});

describe("file-level problems", () => {
  it("reports missing and unknown columns on row 1, empty sheets, and oversized files", async () => {
    const noName = (
      await upload(owner, "customers", book(["Phone", "Colour"], [["9876541111", "red"]]))
    ).json();
    expect(noName.errors).toEqual(
      expect.arrayContaining([
        { row: 1, column: "name", code: "missing_column" },
        { row: 1, column: "colour", code: "unknown_column" },
      ]),
    );
    expect((await upload(owner, "customers", book(["Name"], []))).json().errors).toEqual([
      { row: 1, column: "", code: "no_rows" },
    ]);

    const many = Array.from({ length: 5001 }, (_, i) => [`Customer ${i}`]);
    expect((await upload(owner, "customers", book(["Name"], many))).json().errors).toEqual([
      { row: 1, column: "", code: "too_many_rows" },
    ]);
  });

  it("refuses bodies that are not an .xlsx, other content types, and unknown entities", async () => {
    const junk = await upload(
      owner,
      "customers",
      Buffer.from("name,phone\nA,1\n"),
      "application/octet-stream",
    );
    expect(junk.statusCode).toBe(400);
    expect(junk.json().details.keys).toEqual(["not_xlsx"]);
    // A text cell with an out-of-range character entity is a bad file, not a server error.
    const bad = zipSync({
      "xl/workbook.xml": strToU8("<workbook/>"),
      "xl/worksheets/sheet1.xml": strToU8(
        '<worksheet><sheetData><row r="1"><c r="A1" t="inlineStr"><is><t>&#x110000;</t></is></c></row></sheetData></worksheet>',
      ),
    });
    const refused = await upload(owner, "customers", Buffer.from(bad));
    expect(refused.statusCode).toBe(400);
    expect(refused.json().details.keys).toEqual(["not_xlsx"]);
    expect((await upload(owner, "customers", Buffer.from("a,b"), "text/csv")).statusCode).toBe(415);
    expect((await upload(owner, "colours", book(["Name"], [["x"]]))).statusCode).toBe(400);
  });

  it("is the owner's alone; another account's job is 404; a day-old dry run must be read again", async () => {
    const file = book(["Name"], [["Owner Only"]]);
    for (const c of [partner, acct, operator])
      expect((await upload(c, "customers", file)).statusCode).toBe(403);
    const dry = (await upload(owner, "customers", file)).json();
    for (const c of [partner, acct, operator]) expect((await commit(c, dry.id)).statusCode).toBe(403);
    expect((await commit(otherOwner, dry.id)).statusCode).toBe(404);
    expect((await commit(owner, newId())).statusCode).toBe(404);

    await as(h, T, (tx) =>
      tx.execute(sql`update import_jobs set created_at = now() - interval '25 hours' where id = ${dry.id}`),
    );
    const stale = await commit(owner, dry.id);
    expect(stale.statusCode).toBe(409);
    expect(stale.json().code).toBe("stale_preview");
  });
});

describe("the other sheets", () => {
  let patil = "";
  let stone = "";

  it("sites refer to customers by name; unknown or ambiguous names are row errors", async () => {
    patil = (await parties()).find((p) => p.name === "Patil Builders")!.id;
    await seedParty(h, T, "Twin Name");
    await seedParty(h, T, "Twin Name", { phone: "+919800009999" });
    const header = ["Customer", "Site Name", "Contact Name", "Contact Phone", "Distance KM"];
    const bad = (
      await upload(
        owner,
        "sites",
        book(header, [
          ["Nobody", "A"],
          ["Twin Name", "B"],
          ["patil builders", null],
        ]),
      )
    ).json();
    expect(bad.errors).toEqual([
      { row: 2, column: "customer", code: "unknown_reference" },
      { row: 3, column: "customer", code: "ambiguous_reference" },
      { row: 4, column: "site_name", code: "required" },
    ]);

    const dry = (
      await upload(
        owner,
        "sites",
        book(header, [
          ["patil builders", "Baner Site", "Suresh", "9876542222", 12.5],
          ["Patil Builders", "Wakad Site", null, null, null],
        ]),
      )
    ).json();
    expect(dry.can_commit).toBe(true);
    expect((await commit(owner, dry.id)).json().created).toBe(2);
    const sites = await as(h, T, (tx) => tx.select().from(schema.partySites));
    expect(sites.find((s) => s.name === "Baner Site")).toMatchObject({
      partyId: patil,
      contactName: "Suresh",
      contactPhone: "+919876542222",
      distanceKmX10: 125,
    });
    // same site again is a duplicate
    const again = (await upload(owner, "sites", book(header, [["Patil Builders", "baner site"]]))).json();
    expect(again.errors).toEqual([{ row: 2, column: "site_name", code: "duplicate_existing" }]);
  });

  it("imports a material with just a name", async () => {
    const dry = (await upload(owner, "materials", book(["Name MR"], [["Plain stone"]]))).json();
    expect(dry.can_commit).toBe(true);
    expect((await commit(owner, dry.id)).json().created).toBe(1);
    const mats = await as(h, T, (tx) => tx.select().from(schema.materials));
    expect(mats.find((m) => m.nameMr === "Plain stone")).toMatchObject({
      sellUnit: "brass",
      defaultRatePaise: 0,
      tonsPerBrassMilli: null,
      hsn: null,
    });
  });

  it("materials carry tons per brass, rates and GST as integers; opening stock posts to the stock ledger", async () => {
    const header = [
      "Name MR",
      "Name EN",
      "Sell Unit",
      "Tons per Brass",
      "Default Rate",
      "GST Percent",
      "Royalty Rate",
      "Yield Percent",
      "Opening Stock",
      "HSN",
    ];
    const bad = (
      await upload(
        owner,
        "materials",
        book(header, [["खडी 20mm", "Stone 20", "brass", 0, 2800, 5, null, null, null, "25"]]),
      )
    ).json();
    expect(bad.errors).toEqual(
      expect.arrayContaining([
        { row: 2, column: "tons_per_brass", code: "out_of_range" },
        { row: 2, column: "hsn", code: "bad_hsn" },
      ]),
    );

    const dry = (
      await upload(
        owner,
        "materials",
        book(header, [
          ["खडी 20mm", "Stone 20", "brass", 4.5, 2800, 5, 600, 85.5, 12.5, "2517"],
          ["M-Sand", null, null, "4.2", "₹3,500", 12, 200, null, null, null],
        ]),
      )
    ).json();
    expect(dry.can_commit).toBe(true);
    expect((await commit(owner, dry.id)).json().created).toBe(2);
    const mats = await as(h, T, (tx) => tx.select().from(schema.materials));
    const k = mats.find((m) => m.nameMr === "खडी 20mm")!;
    stone = k.id;
    expect(k).toMatchObject({
      nameEn: "Stone 20",
      tonsPerBrassMilli: 4500,
      defaultRatePaise: 280_000,
      gstBp: 500,
      royaltyRatePaise: 60_000,
      yieldBp: 8550,
      openingStockMilli: 12_500,
      hsn: "2517",
    });
    expect(mats.find((m) => m.nameMr === "M-Sand")).toMatchObject({
      tonsPerBrassMilli: 4200,
      defaultRatePaise: 350_000,
      gstBp: 1200,
    });
    const stock = await as(h, T, (tx) =>
      tx.select().from(schema.stockPostings).where(eq(schema.stockPostings.sourceType, "opening")),
    );
    expect(stock.map((s) => s.deltaBrassMilli)).toEqual([12_500]);
    expect(
      (
        await upload(
          owner,
          "materials",
          book(header, [["खडी 20mm", null, null, 4.5, 1, null, null, null, null, null]]),
        )
      ).json().errors,
    ).toEqual([{ row: 2, column: "name_mr", code: "duplicate_existing" }]);
  });

  it("vehicles normalize the registration and read Excel serial dates", async () => {
    await seedVehicle("MH14XY9999");
    const header = ["Reg No", "Owner Type", "Capacity Brass", "Tare KG", "PUC Until", "Insurance Until"];
    const bad = (
      await upload(
        owner,
        "vehicles",
        book(header, [["mh 14 xy 9999"], ["MH12AB1234", "rented"], ["MH12", null], ["mh-12-ab-1234"]]),
      )
    ).json();
    expect(bad.errors).toEqual([
      { row: 2, column: "reg_no", code: "duplicate_existing" },
      { row: 3, column: "owner_type", code: "not_allowed" },
      { row: 4, column: "reg_no", code: "bad_reg_no" },
      { row: 5, column: "reg_no", code: "duplicate_in_file" },
    ]);

    const dry = (
      await upload(
        owner,
        "vehicles",
        book(header, [
          ["mh 12 ab 1234", "own", 3, 11_500, 46_361, "2027-03-31"],
          ["MH31 CD 5678", null, null, null, null, null],
        ]),
      )
    ).json();
    expect(dry.can_commit).toBe(true);
    expect((await commit(owner, dry.id)).json().created).toBe(2);
    const v = await as(h, T, (tx) =>
      tx.select().from(schema.vehicles).where(eq(schema.vehicles.regNo, "MH12AB1234")),
    );
    expect(v[0]).toMatchObject({
      ownerType: "own",
      capacityBrassMilli: 3000,
      tareKg: 11_500,
      pucUntil: "2026-12-05",
      insuranceUntil: "2027-03-31",
    });
    const hired = await as(h, T, (tx) =>
      tx.select().from(schema.vehicles).where(eq(schema.vehicles.regNo, "MH31CD5678")),
    );
    expect(hired[0]?.ownerType).toBe("hired");
  });

  async function seedVehicle(reg: string) {
    await as(h, T, (tx) =>
      tx
        .insert(schema.vehicles)
        .values({ id: newId(), accountId: T.accountId, regNo: reg, ownerType: "hired" }),
    );
  }

  it("rates refer to materials, customers and their sites by name", async () => {
    const header = [
      "Material",
      "Customer",
      "Site",
      "Rate",
      "Type",
      "Freight Rate",
      "Effective From",
      "Plant",
    ];
    const bad = (
      await upload(
        owner,
        "rates",
        book(header, [
          ["Nothing", null, null, 1, null, null, "2026-12-01", null],
          ["खडी 20mm", null, "Baner Site", 1, null, null, "2026-12-01", null],
          ["खडी 20mm", "Patil Builders", "Nowhere", 1, null, null, "2026-12-01", null],
          ["खडी 20mm", null, null, -5, null, null, "soon", "ZZ"],
        ]),
      )
    ).json();
    expect(bad.errors).toEqual([
      { row: 2, column: "material", code: "unknown_reference" },
      { row: 3, column: "site", code: "customer_required" },
      { row: 4, column: "site", code: "unknown_reference" },
      { row: 5, column: "rate", code: "out_of_range" },
      { row: 5, column: "effective_from", code: "bad_date" },
      { row: 5, column: "plant", code: "unknown_plant" },
    ]);

    const dry = (
      await upload(
        owner,
        "rates",
        book(header, [
          ["खडी 20mm", "Patil Builders", "Baner Site", 2950, "ex_plant", null, "2026-12-01", "I1"],
          ["Stone 20", null, null, 2800.5, "material_plus_freight", 300, 46_361, null],
        ]),
      )
    ).json();
    expect(dry.can_commit).toBe(true);
    expect((await commit(owner, dry.id)).json().created).toBe(2);
    const rates = await as(h, T, (tx) => tx.select().from(schema.rates));
    expect(rates.find((r) => r.partyId === patil)).toMatchObject({
      materialId: stone,
      ratePaise: 295_000,
      effectiveFrom: "2026-12-01",
      plantId: T.plantId,
    });
    expect(rates.find((r) => r.partyId === null)).toMatchObject({
      ratePaise: 280_050,
      freightRatePaise: 30_000,
      type: "material_plus_freight",
      effectiveFrom: "2026-12-05",
    });
  });

  it("boulder rates refer to suppliers by name; the committed rows are the ones the pricing reads", async () => {
    await seedParty(h, T, "Boulder Supplier", { type: "supplier" });
    const header = ["Supplier", "Billing", "Rate", "Transport", "Effective From", "Plant"];
    const bad = (
      await upload(
        owner,
        "boulder_rates",
        book(header, [
          ["Nobody", "per_ton", 850, null, "2026-12-01", null],
          ["Patil Builders", "per_ton", 850, null, "2026-12-01", null], // a customer, not a supplier
          ["Boulder Supplier", "per_kg", 850, null, "2026-12-01", null],
          ["Boulder Supplier", "per_ton", -1, null, "soon", "ZZ"],
          ["Boulder Supplier", "per_ton", 850, null, "2026-12-02", null],
          ["Boulder Supplier", "per_ton", 860, null, "2026-12-02", null], // same key twice in the file
        ]),
      )
    ).json();
    expect(bad.can_commit).toBe(false);
    expect(bad.errors.map((e: Json) => `${e.row}:${e.column}:${e.code}`)).toEqual(
      expect.arrayContaining([
        "2:supplier:unknown_reference",
        "4:billing:not_allowed",
        "5:rate:out_of_range",
        "7:effective_from:duplicate_in_file",
      ]),
    );
    const dry = (
      await upload(
        owner,
        "boulder_rates",
        book(header, [
          ["Boulder Supplier", "per_ton", 850.5, 120, "2026-12-01", null],
          ["Boulder Supplier", "per_trip", 4000, null, "2026-12-01", "I1"],
        ]),
      )
    ).json();
    expect(dry.can_commit, JSON.stringify(dry.errors)).toBe(true);
    expect((await commit(owner, dry.id)).json().created).toBe(2);
    const rows = await as(h, T, (tx) => tx.select().from(schema.boulderRates));
    expect(rows.find((r) => r.billing === "per_ton")).toMatchObject({
      ratePaise: 85_050,
      transportPaise: 12_000,
      plantId: null,
      effectiveFrom: "2026-12-01",
    });
    expect(rows.find((r) => r.billing === "per_trip")).toMatchObject({
      ratePaise: 400_000,
      plantId: T.plantId,
    });
    // a file with the same keys again is a row error, not a database error
    const again = (
      await upload(
        owner,
        "boulder_rates",
        book(header, [["Boulder Supplier", "per_ton", 1, null, "2026-12-01", null]]),
      )
    ).json();
    expect(again.can_commit).toBe(true);
    expect((await commit(owner, again.id)).statusCode).toBe(409);
  });

  it("machinery: names are unique per plant, categories and plant codes are checked; committed rows feed the diesel log", async () => {
    const header = ["Name", "Category", "Plant"];
    const bad = (
      await upload(
        owner,
        "machinery",
        book(header, [
          [null, "loader", null],
          ["Crane", "crane", null],
          ["Roller", "other", "ZZ"],
          ["JCB 3DX", "loader", null],
          ["jcb 3dx", "excavator", null], // same name twice in the file
        ]),
      )
    ).json();
    expect(bad.can_commit).toBe(false);
    expect(bad.errors.map((e: Json) => `${e.row}:${e.column}:${e.code}`)).toEqual(
      expect.arrayContaining([
        "2:name:required",
        "3:category:not_allowed",
        "4:plant:unknown_plant",
        "6:name:duplicate_in_file",
      ]),
    );
    const ok = (
      await upload(
        owner,
        "machinery",
        book(header, [
          ["JCB 3DX", "loader", null],
          ["Excavator PC130", "excavator", "I1"],
          ["jcb 3dx", "excavator", "I1"], // same name, but another plant scope
        ]),
      )
    ).json();
    expect(ok.can_commit, JSON.stringify(ok.errors)).toBe(true);
    expect((await commit(owner, ok.id)).json().created).toBe(3);
    const rows = await as(h, T, (tx) => tx.select().from(schema.machinery));
    expect(rows.find((r) => r.name === "Excavator PC130")).toMatchObject({
      category: "excavator",
      plantId: T.plantId,
      active: true,
    });
    expect(rows.find((r) => r.name === "JCB 3DX")).toMatchObject({ category: "loader", plantId: null });
    // the same file again: the names exist now
    const again = (await upload(owner, "machinery", book(header, [["JCB 3DX", "loader", null]]))).json();
    expect(again.can_commit).toBe(false);
    expect(again.errors).toEqual([{ row: 2, column: "name", code: "duplicate_existing" }]);
    // machinery is a master: an operator may not import it
    expect((await upload(operator, "machinery", book(header, [["X", "other", null]]))).statusCode).toBe(403);
  });

  it("opening dues post to the party ledger (debit when owed, credit for an advance) and refresh the credit state", async () => {
    const header = ["Customer", "Due Date", "Amount", "Note", "Plant"];
    const bad = (
      await upload(
        owner,
        "opening_dues",
        book(header, [
          ["Patil Builders", "2026-04-01", 0],
          ["Patil Builders", null, 100],
        ]),
      )
    ).json();
    expect(bad.errors).toEqual([
      { row: 2, column: "amount", code: "zero_amount" },
      { row: 3, column: "due_date", code: "required" },
    ]);
    const dry = (
      await upload(
        owner,
        "opening_dues",
        book(header, [
          ["Patil Builders", "2026-04-01", 600_000, "March bills", "I1"],
          ["Patil Builders", "05/11/2026", -50_000.5, "advance", null],
          ["Joshi Infra", "2026-04-15", "1,000", null, null],
        ]),
      )
    ).json();
    expect(dry.can_commit).toBe(true);
    expect((await commit(owner, dry.id)).json().created).toBe(3);

    const dues = await as(h, T, (tx) =>
      tx.select().from(schema.partyOpeningDues).where(eq(schema.partyOpeningDues.partyId, patil)),
    );
    expect(dues.map((d) => d.amountPaise).sort((a, b) => a - b)).toEqual([-5_000_050, 60_000_000]);
    // The ledger shows the last 30 days unless asked for more; the opening dues go back to April.
    const ledger = await call(h, owner, "GET", `/v1/parties/${patil}/ledger?from=2026-04-01&to=2026-11-30`);
    expect(ledger.statusCode).toBe(200);
    const body = ledger.json();
    expect(body.closing_paise).toBe(60_000_000 - 5_000_050);
    expect(
      body.rows.map((r: Json) => [r.source_type, r.business_date, r.debit_paise, r.credit_paise]),
    ).toEqual([
      ["opening", "2026-04-01", 60_000_000, 0],
      ["opening", "2026-11-05", 0, 5_000_050],
    ]);
    // 5,00,000 limit + blocking policy: ₹5,49,999.50 owed is over the limit
    const [party] = await as(h, T, (tx) =>
      tx.select().from(schema.parties).where(eq(schema.parties.id, patil)),
    );
    expect(party?.creditState).toBe("block");
  });

  it("an owner may not import what the sync handlers would refuse (a customer deleted since the dry run)", async () => {
    const dry = (
      await upload(
        owner,
        "opening_dues",
        book(["Customer", "Due Date", "Amount"], [["Joshi Infra", "2026-05-01", 10]]),
      )
    ).json();
    await as(h, T, (tx) =>
      tx.update(schema.parties).set({ deletedAt: new Date() }).where(eq(schema.parties.name, "Joshi Infra")),
    );
    const res = await commit(owner, dry.id);
    expect(res.statusCode).toBe(404);
    expect(res.json().details).toMatchObject({ row: 2 });
  });
});

it("imports supplier masters through the dry-run and rejects repeat or foreign commits", async () => {
  const data = book(["Name", "Address"], [["Supplier Demo", "Pune"]]);
  const dryRun = await upload(owner, "suppliers", data);
  expect(dryRun.statusCode).toBe(201);
  expect(dryRun.json()).toMatchObject({ entity: "suppliers", can_commit: true });
  expect((await commit(otherOwner, dryRun.json().id)).statusCode).toBe(404);
  expect((await commit(owner, dryRun.json().id)).statusCode).toBe(200);
  expect(await parties()).toContainEqual(
    expect.objectContaining({ name: "Supplier Demo", type: "supplier", address: "Pune" }),
  );
  expect((await upload(owner, "suppliers", data)).json().errors).toContainEqual({
    row: 2,
    column: "name",
    code: "duplicate_existing",
  });
});
