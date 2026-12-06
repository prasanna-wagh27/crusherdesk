import { createMockExtractor } from "@crusherdesk/adapters/ai";
import { schema } from "@crusherdesk/db";
import { businessDateIST, newId } from "@crusherdesk/shared";
import { Queue } from "bullmq";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { runOcr } from "../../worker/src/jobs/ocr.ts";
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
  seedMaterial,
  seedParty,
  startHarness,
  type Tenant,
} from "./support.ts";

// Slip and pass photo reading (docs/spec/ux-print.md §17): POST/GET /v1/ocr and the worker job,
// with the vision model replaced by the mock adapter. QA 59 (blurry), QA 60 (typed weights win).

let h: Harness;
let T: Tenant;
let U: Tenant;
let plant2: string;
let owner: Client;
let operator: Client;
let hideOp: Client;
let operatorP2: Client;
let strangerOwner: Client;
let party: string;
let material: string;

const JPEG = Buffer.concat([
  Buffer.from([0xff, 0xd8, 0xff, 0xe0]),
  Buffer.alloc(500, 3),
  Buffer.from([0xff, 0xd9]),
]);

beforeAll(async () => {
  h = await startHarness();
  T = await createTenant(h, "Ocr Co", "+919800001201", "O1");
  U = await createTenant(h, "Ocr Other", "+919800001202", "O2");
  plant2 = await addPlant(h, T, "O3");
  await addMember(h, T, { phone: "+919800001211", role: "operator", plantIds: [T.plantId] });
  await addMember(h, T, { phone: "+919800001212", role: "operator", plantIds: [T.plantId], hideMoney: true });
  await addMember(h, T, { phone: "+919800001213", role: "operator", plantIds: [plant2] });
  party = await seedParty(h, T, "Patil Builders");
  material = await seedMaterial(h, T, "खडी 20mm");
  owner = await client(h, T.ownerPhone);
  operator = await client(h, "+919800001211");
  hideOp = await client(h, "+919800001212");
  operatorP2 = await client(h, "+919800001213");
  strangerOwner = await client(h, U.ownerPhone);
});
afterAll(() => h.close());

const put = (c: Client, url: string) =>
  h.app.inject({
    method: "PUT",
    url,
    headers: { ...c.headers, "content-type": "image/jpeg" },
    payload: JPEG as never,
  });

/** A confirmed photo owned by `ownerId`. */
async function photo(c: Client, ownerId: string, over: Json = {}): Promise<string> {
  const up = await call(h, c, "POST", "/v1/uploads", {
    owner_type: "slip",
    owner_id: ownerId,
    plant_id: T.plantId,
    kind: "slip_photo",
    mime: "image/jpeg",
    bytes: JPEG.length,
    ...over,
  });
  expect(up.statusCode).toBe(201);
  const { id, upload_url } = up.json();
  expect((await put(c, upload_url)).statusCode).toBe(200);
  expect((await call(h, c, "POST", `/v1/uploads/${id}/confirm`)).statusCode).toBe(200);
  return id;
}

/** A trip with typed weights (gross 30 000, tare 10 000 → net 20 000 kg). */
async function typedTrip(over: Json = {}): Promise<string> {
  const res = await call(h, owner, "POST", "/v1/trips", {
    plant_id: T.plantId,
    vehicle_reg: "MH12AB1234",
    party_id: party,
    items: [{ material_id: material, qty_milli: 3000 }],
    pay_mode: "credit",
    gross_kg: 30_000,
    tare_kg: 10_000,
    ...over,
  });
  expect(res.statusCode).toBe(201);
  return res.json().trip.id;
}

const slip = (over: Json = {}) => ({
  slip_no: "4821",
  vehicle_reg: "MH 12 AB 1234",
  gross_kg: 30_000,
  tare_kg: 10_000,
  net_kg: 20_000,
  date: "2026-12-05",
  confidence: 0.93,
  ...over,
});
const BLURRY = {
  slip_no: null,
  vehicle_reg: null,
  gross_kg: null,
  tare_kg: null,
  net_kg: null,
  date: null,
  confidence: 0.15,
};

/** Asks for a read, runs the job the API queued, returns the polled result. */
async function readIt(c: Client, body: Json, answer: unknown, opts = { final: false }) {
  const before = h.jobs.length;
  const res = await call(h, c, "POST", "/v1/ocr", body);
  expect(res.statusCode).toBe(202);
  const queued = h.jobs.slice(before).filter((j) => j.queue === "ocr");
  const extractor = createMockExtractor(() => answer);
  for (const j of queued)
    await runOcr(
      h.dbh.db,
      { filesRoot: h.filesRoot, extractor },
      j.data as { ocr_id: string; account_id: string },
      opts,
    );
  const got = await call(h, c, "GET", `/v1/ocr/${res.json().id}`);
  expect(got.statusCode).toBe(200);
  return { posted: res.json(), got: got.json(), extractor, queued };
}

const tripWeights = async (id: string) => {
  const [t] = await as(h, T, (tx) => tx.select().from(schema.trips).where(eq(schema.trips.id, id)));
  return t!;
};

describe("POST /v1/ocr + job: a readable slip", () => {
  it("queues a read, the worker fills the suggestion, a matching slip is done with no reasons", async () => {
    const tripId = await typedTrip();
    const att = await photo(operator, tripId);
    const { posted, got, extractor, queued } = await readIt(
      operator,
      { attachment_id: att, kind: "slip", trip_id: tripId },
      slip(),
    );
    expect(posted).toMatchObject({ status: "queued", kind: "slip", attachment_id: att, trip_id: tripId });
    expect(queued).toHaveLength(1);
    expect(queued[0]!.opts?.jobId).toBeTruthy();
    expect(got).toMatchObject({ status: "done", reasons: [], differences: [] });
    expect(got.fields).toMatchObject({ gross_kg: 30_000, net_kg: 20_000, slip_no: "4821" });
    // only the photo bytes reach the model
    expect(extractor.calls).toHaveLength(1);
    expect(Buffer.from(extractor.calls[0]!.image).equals(JPEG)).toBe(true);
    const [row] = await as(h, T, (tx) =>
      tx.select().from(schema.ocrResults).where(eq(schema.ocrResults.id, posted.id)),
    );
    expect(row).toMatchObject({ model: "mock-vision", costMicroUsd: 0 });
    expect(row?.latencyMs).toBeGreaterThanOrEqual(0);
  });

  it("retries a stuck queued result with an ID that real BullMQ accepts and deduplicates", async () => {
    const tripId = await typedTrip();
    const att = await photo(operator, tripId);
    const first = await call(h, operator, "POST", "/v1/ocr", { attachment_id: att, kind: "slip" });
    const initial = h.jobs.at(-1)!;
    const again = await call(h, operator, "GET", `/v1/ocr/${first.json().id}`);
    expect(again.json().id).toBe(first.json().id);
    const retry = h.jobs.at(-1)!;
    expect(retry).not.toBe(initial);
    expect(retry.opts?.jobId).toBe(initial.opts?.jobId);
    expect(retry.opts?.removeOnFail).toBe(true);
    const queue = new Queue(`test-ocr-${newId()}`, { connection: h.redis });
    try {
      for (const job of [initial, retry]) await queue.add(job.name, job.data, job.opts);
      expect(await queue.getWaitingCount()).toBe(1);
    } finally {
      await queue.obliterate({ force: true });
      await queue.close();
    }
    // the trip is taken from the slip photo's owner when not given
    expect(first.json().trip_id).toBe(tripId);
  });

  it("works for a Hide Money operator (a slip photo carries no money)", async () => {
    const att = await photo(hideOp, await typedTrip());
    const res = await call(h, hideOp, "POST", "/v1/ocr", { attachment_id: att, kind: "slip" });
    expect(res.statusCode).toBe(202);
    expect(JSON.stringify(res.json())).not.toMatch(/paise|rate|amount/);
  });
});

describe("QA 59: blurry photo", () => {
  it("is low_confidence with reasons and no usable numbers; typed weights stay", async () => {
    const tripId = await typedTrip();
    const att = await photo(operator, tripId);
    const { got } = await readIt(operator, { attachment_id: att, kind: "slip" }, BLURRY);
    expect(got.status).toBe("low_confidence");
    expect(got.reasons).toEqual(expect.arrayContaining(["unreadable", "low_model_confidence"]));
    expect(got.differences).toEqual([]);
    const t = await tripWeights(tripId);
    expect([t.grossKg, t.tareKg, t.netKg]).toEqual([30_000, 10_000, 20_000]);
  });

  it("flags a net that does not add up, an impossible net, and another vehicle's slip", async () => {
    const mk = async (answer: Json) => {
      const tripId = await typedTrip();
      const att = await photo(operator, tripId);
      return (await readIt(operator, { attachment_id: att, kind: "slip", trip_id: tripId }, answer)).got;
    };
    expect((await mk(slip({ net_kg: 21_000 }))).reasons).toContain("net_mismatch");
    expect((await mk(slip({ net_kg: 20_015 }))).status).toBe("done"); // inside the 20 kg tolerance
    const heavy = await mk(slip({ gross_kg: 90_000, tare_kg: 10_000, net_kg: 80_000 }));
    expect(heavy.reasons).toContain("net_out_of_range");
    const other = await mk(slip({ vehicle_reg: "MH14 XY 9999" }));
    expect(other).toMatchObject({ status: "low_confidence", reasons: ["vehicle_mismatch"] });
  });
});

describe("QA 60: result after the operator typed different weights", () => {
  it("keeps the typed weights, stores the difference and raises one attention item", async () => {
    const tripId = await typedTrip();
    const att = await photo(operator, tripId);
    const { got } = await readIt(
      operator,
      { attachment_id: att, kind: "slip", trip_id: tripId },
      slip({ gross_kg: 30_500, net_kg: 20_500 }),
    );
    expect(got.status).toBe("done");
    expect(got.differences).toEqual([
      { field: "gross_kg", typed: 30_000, scanned: 30_500 },
      { field: "net_kg", typed: 20_000, scanned: 20_500 },
    ]);
    const t = await tripWeights(tripId);
    expect([t.grossKg, t.tareKg, t.netKg]).toEqual([30_000, 10_000, 20_000]);
    expect(t.weightSource).not.toBe("slip_scan");

    const audits = await as(h, T, (tx) =>
      tx.select().from(schema.auditLog).where(eq(schema.auditLog.entityId, tripId)),
    );
    const flagged = audits.filter((a) => a.flags?.includes("ocr_weight_difference"));
    expect(flagged).toHaveLength(1);
    expect(flagged[0]!.new).toMatchObject({ fields: ["gross_kg", "net_kg"] });
    // codes and field names only: no weights in the audit row
    expect(JSON.stringify(flagged[0]!.new)).not.toMatch(/30500|20500/);

    const att2 = (await call(h, owner, "GET", `/v1/attention?date=${businessDateIST(new Date())}`)).json();
    const items = att2.items.filter((i: Json) => i.entity_id === tripId && i.category === "ocr_difference");
    expect(items).toHaveLength(1);
  });

  it("a scan with no typed weights to compare raises nothing", async () => {
    const att = await photo(operator, await typedTrip({ gross_kg: undefined, tare_kg: undefined }));
    const { got } = await readIt(operator, { attachment_id: att, kind: "slip" }, slip());
    expect(got).toMatchObject({ status: "done", differences: [] });
  });
});

describe("pass photos", () => {
  it("reads a DigiTP pass; a missing pass number is low_confidence", async () => {
    const ok = await photo(operator, newId(), { owner_type: "pass", kind: "pass_photo" });
    const good = await readIt(
      operator,
      { attachment_id: ok, kind: "pass" },
      {
        pass_no: "TP-2026-0042",
        pass_type: "tp",
        vehicle_reg: "MH12AB1234",
        brass: 3.5,
        issued_at: "2026-12-05 08:10",
        confidence: 0.9,
      },
    );
    expect(good.got).toMatchObject({ status: "done", kind: "pass" });
    expect(good.got.fields).toMatchObject({ pass_no: "TP-2026-0042", brass: 3.5 });

    const bad = await photo(operator, newId(), { owner_type: "pass", kind: "pass_photo" });
    const none = await readIt(
      operator,
      { attachment_id: bad, kind: "pass" },
      {
        pass_no: null,
        pass_type: null,
        vehicle_reg: "MH12AB1234",
        brass: 2,
        issued_at: null,
        confidence: 0.8,
      },
    );
    expect(none.got).toMatchObject({ status: "low_confidence", reasons: ["missing_pass_no"] });
  });
});

describe("provider failure: 3 tries, then failed", () => {
  it("stays queued while retries remain, ends failed on the last, and a new request re-queues", async () => {
    const att = await photo(operator, await typedTrip());
    const res = await call(h, operator, "POST", "/v1/ocr", { attachment_id: att, kind: "slip" });
    const id = res.json().id;
    const queued = h.jobs.at(-1)!;
    expect(queued.opts).toBeDefined();
    const down = createMockExtractor(() => {
      throw new Error("provider_down");
    });
    const run = (final: boolean) =>
      runOcr(h.dbh.db, { filesRoot: h.filesRoot, extractor: down }, queued.data as never, { final });

    await expect(run(false)).rejects.toThrow("provider_down");
    expect((await call(h, operator, "GET", `/v1/ocr/${id}`)).json().status).toBe("queued");
    await expect(run(true)).rejects.toThrow("provider_down");
    expect((await call(h, operator, "GET", `/v1/ocr/${id}`)).json().status).toBe("failed");

    const again = await call(h, operator, "POST", "/v1/ocr", { attachment_id: att, kind: "slip" });
    expect(again.json()).toMatchObject({ id, status: "queued" });
    expect(h.jobs.at(-1)!.data.ocr_id).toBe(id);
    expect(h.jobs.at(-1)!.opts?.jobId).not.toBe(queued.opts?.jobId);
  });

  it("a finished result is not read twice if the job is delivered again", async () => {
    const att = await photo(operator, await typedTrip());
    const { extractor, queued } = await readIt(operator, { attachment_id: att, kind: "slip" }, slip());
    await runOcr(h.dbh.db, { filesRoot: h.filesRoot, extractor }, queued[0]!.data as never, { final: true });
    expect(extractor.calls).toHaveLength(1);
  });

  it("a result that no longer exists fails the job", async () => {
    await expect(
      runOcr(
        h.dbh.db,
        { filesRoot: h.filesRoot, extractor: createMockExtractor(() => slip()) },
        { ocr_id: newId(), account_id: T.accountId },
        { final: true },
      ),
    ).rejects.toThrow("ocr_result_missing");
  });
});

describe("access and budget", () => {
  it("requires attachment read access and the photo's live trip", async () => {
    const trip = await typedTrip();
    const other = await typedTrip();
    const att = await photo(operator, trip);
    const body = { attachment_id: att, kind: "slip" };
    expect((await call(h, operator, "POST", "/v1/ocr", { ...body, trip_id: other })).statusCode).toBe(404);
    const hidden = await photo(owner, trip, { kind: "slip_money" });
    expect((await call(h, hideOp, "POST", "/v1/ocr", { ...body, attachment_id: hidden })).statusCode).toBe(
      403,
    );
    const result = await call(h, operator, "POST", "/v1/ocr", body);
    expect(result.statusCode).toBe(202);
    const job = h.jobs.at(-1)!;
    await as(h, T, (tx) =>
      tx.update(schema.trips).set({ deletedAt: new Date() }).where(eq(schema.trips.id, trip)),
    );
    expect((await call(h, operator, "GET", `/v1/ocr/${result.json().id}`)).statusCode).toBe(404);
    const extractor = createMockExtractor(() => slip());
    await expect(
      runOcr(h.dbh.db, { filesRoot: h.filesRoot, extractor }, job.data as never, { final: true }),
    ).rejects.toThrow("ocr_result_missing");
    expect(extractor.calls).toHaveLength(0);
  });

  it("the daily budget is 300 reads per account; a retry of the same photo does not spend it", async () => {
    const key = `crusherdesk:ocr:budget:${T.accountId}:${businessDateIST(new Date())}`;
    const att = await photo(operator, await typedTrip());
    await h.redis.set(key, "299");
    expect(
      (await call(h, operator, "POST", "/v1/ocr", { attachment_id: att, kind: "slip" })).statusCode,
    ).toBe(202);
    expect(await h.redis.get(key)).toBe("300");
    // same photo again: no new read, no spend
    expect(
      (await call(h, operator, "POST", "/v1/ocr", { attachment_id: att, kind: "slip" })).statusCode,
    ).toBe(202);
    expect(await h.redis.get(key)).toBe("300");
    // a new photo is over budget
    const att2 = await photo(operator, await typedTrip());
    const over = await call(h, operator, "POST", "/v1/ocr", { attachment_id: att2, kind: "slip" });
    expect(over.statusCode).toBe(429);
    // another account is unaffected
    const theirs = await photo(strangerOwner, newId(), { plant_id: U.plantId, owner_type: "pass" });
    expect(
      (await call(h, strangerOwner, "POST", "/v1/ocr", { attachment_id: theirs, kind: "pass" })).statusCode,
    ).toBe(202);
    await h.redis.del(key);
  });

  it("other plants and other accounts cannot start or read a read", async () => {
    const att = await photo(operator, await typedTrip());
    expect(
      (await call(h, operatorP2, "POST", "/v1/ocr", { attachment_id: att, kind: "slip" })).statusCode,
    ).toBe(404);
    expect(
      (await call(h, strangerOwner, "POST", "/v1/ocr", { attachment_id: att, kind: "slip" })).statusCode,
    ).toBe(404);
    const mine = await call(h, operator, "POST", "/v1/ocr", { attachment_id: att, kind: "slip" });
    const id = mine.json().id;
    expect((await call(h, operatorP2, "GET", `/v1/ocr/${id}`)).statusCode).toBe(404);
    expect((await call(h, strangerOwner, "GET", `/v1/ocr/${id}`)).statusCode).toBe(404);
    expect((await call(h, owner, "GET", `/v1/ocr/${id}`)).statusCode).toBe(200);
    expect((await call(h, operator, "GET", `/v1/ocr/${newId()}`)).statusCode).toBe(404);
  });

  it("refuses photos that are not slips or passes, unconfirmed photos and trips of other plants", async () => {
    const receipt = await photo(operator, newId(), { owner_type: "expense", kind: "receipt" });
    expect(
      (await call(h, operator, "POST", "/v1/ocr", { attachment_id: receipt, kind: "slip" })).statusCode,
    ).toBe(400);

    const up = await call(h, operator, "POST", "/v1/uploads", {
      owner_type: "slip",
      owner_id: newId(),
      plant_id: T.plantId,
      kind: "slip_photo",
      mime: "image/jpeg",
      bytes: JPEG.length,
    });
    const pending = await call(h, operator, "POST", "/v1/ocr", { attachment_id: up.json().id, kind: "slip" });
    expect(pending.statusCode).toBe(404);

    const att = await photo(operator, await typedTrip());
    const otherTrip = await call(h, operator, "POST", "/v1/ocr", {
      attachment_id: att,
      kind: "slip",
      trip_id: newId(),
    });
    expect(otherTrip.statusCode).toBe(404);
    expect(
      (await call(h, operator, "POST", "/v1/ocr", { attachment_id: att, kind: "other" })).statusCode,
    ).toBe(400);
  });
});
