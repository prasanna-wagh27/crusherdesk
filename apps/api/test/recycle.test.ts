import { existsSync } from "node:fs";
import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { schema } from "@crusherdesk/db";
import { newId } from "@crusherdesk/shared";
import { and, eq, inArray, isNull, sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { drainPurgeCleanup } from "../../worker/src/jobs/purge-files.ts";
import {
  addMember,
  addPlant,
  as,
  type Client,
  call,
  client,
  createTenant,
  enrollTotp,
  type Harness,
  type Json,
  op,
  push,
  seedMaterial,
  seedParty,
  startHarness,
  type Tenant,
} from "./support.ts";

// Slice 4: Recycle Bin, restore and the owner's 2FA purge (logging-security.md §19; scenarios 55, 56).

let h: Harness;
let T: Tenant;
let B: Tenant;
let owner: Client;
let partner: Client;
let operator: Client;
let opHM: Client;
let totp: Awaited<ReturnType<typeof enrollTotp>>;
let P2: string; // own plant for the closed-day case
const ids = { cust: "", mat: "" };

beforeAll(async () => {
  h = await startHarness();
  T = await createTenant(h, "Bin Co", "+919800000401", "R1");
  B = await createTenant(h, "Other Bin Co", "+919800000499", "R9");
  P2 = await addPlant(h, T, "R2");
  ids.cust = await seedParty(h, T, "Bin Customer");
  ids.mat = await seedMaterial(h, T, "Stone");
  await addMember(h, T, { phone: "+919800000402", role: "partner", plantIds: [T.plantId, P2] });
  await addMember(h, T, { phone: "+919800000403", role: "operator", plantIds: [T.plantId], historyDays: 2 });
  await addMember(h, T, {
    phone: "+919800000404",
    role: "partner",
    plantIds: [T.plantId],
    hideMoney: true,
    permissions: { "record.restore": true },
  });
  partner = await client(h, "+919800000402");
  operator = await client(h, "+919800000403", "android");
  opHM = await client(h, "+919800000404");
  owner = await client(h, T.ownerPhone);
  totp = await enrollTotp(h, owner, T.ownerUserId); // last: 2FA is asked at sign-in afterwards
});
afterAll(async () => h.close());

const trip = async (plant = T.plantId, over: Json = {}): Promise<Json> => {
  const res = await call(h, owner, "POST", "/v1/trips", {
    plant_id: plant,
    vehicle_reg: "MH12AB1234",
    party_id: ids.cust,
    items: [{ material_id: ids.mat, qty_milli: 2000 }],
    pay_mode: "credit",
    ...over,
  });
  expect(res.statusCode).toBe(201);
  return res.json().trip;
};
const del = async (entity: string, id: string) => {
  const [r] = await push(h, owner, [op(entity, {}, { entity_id: id, action: "delete" })]);
  expect(r).toMatchObject({ status: "applied" });
};
const purge = async (ids: string[], c: Client = owner, code?: string) =>
  call(h, c, "POST", "/v1/recycle-bin/purge", { ids }, { "x-totp-code": code ?? (await totp.fresh()) });
const restore = (ids: string[], c: Client = owner) =>
  call(h, c, "POST", "/v1/recycle-bin/restore", { ids, reason: { code: "deleted_by_mistake" } });
/** A payment received outside any trip: a purgeable record (trips never are, §19). */
const receipt = async (amount = 10_000): Promise<string> => {
  const id = newId();
  const [r] = await push(h, owner, [
    op(
      "payments",
      {
        plant_id: T.plantId,
        party_id: ids.cust,
        direction: "in",
        method: "cash",
        amount_paise: amount,
        device_at: new Date().toISOString(),
      },
      { entity_id: id },
    ),
  ]);
  expect(r).toMatchObject({ status: "applied" });
  return id;
};

describe("Recycle Bin list and restore", () => {
  it("lists deleted records of the member's plants, with their references; restore brings postings back", async () => {
    const t = await trip();
    await del("trips", t.id);
    const bin = (await call(h, owner, "GET", "/v1/recycle-bin")).json().items;
    expect(bin.find((i: Json) => i.id === t.id)).toMatchObject({
      entity: "trips",
      ref: t.challanNo,
      amount_paise: t.totalPaise,
      purgeable: false, // trip history is permanent: restore only (§19)
      deleted_by_name: "Owner",
      trip: { party_name: "Bin Customer", vehicle_reg: "MH12AB1234", reason_code: "not_given" },
    });
    const gone = (await call(h, owner, "GET", `/v1/parties/${ids.cust}/ledger`)).json();
    expect(gone.rows.some((r: Json) => r.source_id === t.id)).toBe(false);

    const noReason = await call(h, owner, "POST", "/v1/recycle-bin/restore", { ids: [t.id] });
    expect(noReason.json().details.keys).toContain("reason_required");
    const res = await restore([t.id]);
    expect(res.json()).toEqual({ restored: 1 });
    const back = (await call(h, owner, "GET", `/v1/parties/${ids.cust}/ledger`)).json();
    expect(back.rows.find((r: Json) => r.source_id === t.id)).toMatchObject({ debit_paise: t.totalPaise });
    expect(
      (await call(h, owner, "GET", "/v1/recycle-bin")).json().items.some((i: Json) => i.id === t.id),
    ).toBe(false);
  });

  it("56: restoring into a counted day goes through (count only, no lock)", async () => {
    const t = await trip(P2);
    await del("trips", t.id);
    const close = await call(h, owner, "POST", "/v1/day-closings", { plant_id: P2, counted_cash_paise: 0 });
    expect(close.statusCode).toBe(201);
    expect((await restore([t.id])).statusCode).toBe(200);
    const back = await as(h, T, (tx) => tx.select().from(schema.trips).where(eq(schema.trips.id, t.id)));
    expect(back[0]?.deletedAt).toBeNull();
  });

  it("a natural key taken again is duplicate_key; the whole selection rolls back", async () => {
    const reg = "MH99ZZ0001";
    const v = newId();
    await push(h, owner, [op("vehicles", { reg_no: reg, owner_type: "own" }, { entity_id: v })]);
    await del("vehicles", v);
    await push(h, owner, [op("vehicles", { reg_no: reg, owner_type: "own" })]); // a new live vehicle with that plate
    const t = await trip();
    await del("trips", t.id);
    const res = await restore([t.id, v]);
    expect(res.statusCode).toBe(409);
    expect(res.json().code).toBe("duplicate_key");
    const stillDeleted = await as(h, T, (tx) =>
      tx.select().from(schema.trips).where(eq(schema.trips.id, t.id)),
    );
    expect(stillDeleted[0]?.deletedAt).not.toBeNull(); // the trip in the same selection was not restored either
  });

  it("only members with the restore right, never Hide Money, and only account-own ids", async () => {
    const t = await trip();
    await del("trips", t.id);
    expect((await call(h, operator, "GET", "/v1/recycle-bin")).statusCode).toBe(403);
    expect((await call(h, partner, "GET", "/v1/recycle-bin")).statusCode).toBe(200); // partners: on unless switched off
    expect((await restore([t.id], opHM)).statusCode).toBe(403); // allowed, but Hide Money
    const bOwner = await client(h, B.ownerPhone);
    expect((await restore([t.id], bOwner)).statusCode).toBe(404);
    expect((await restore([newId()])).statusCode).toBe(404);
    expect((await call(h, bOwner, "GET", "/v1/recycle-bin")).json().items).toEqual([]);
  });
});

describe("purge", () => {
  it("needs the owner, a fresh authenticator code, 1–500 ids that are all in the bin and purgeable", async () => {
    const t = await trip();
    await del("trips", t.id);
    expect((await call(h, owner, "POST", "/v1/recycle-bin/purge", { ids: [t.id] })).json()).toMatchObject({
      code: "needs_2fa",
      details: { reason: "code_required" },
    });
    expect((await purge([t.id], owner, "000000")).json()).toMatchObject({
      details: { reason: "invalid_code" },
    });
    expect((await purge([t.id], partner, "123456")).statusCode).toBe(403);
    expect((await purge([t.id], operator, "123456")).statusCode).toBe(403);
    expect((await purge([])).statusCode).toBe(400);
    expect((await purge(Array.from({ length: 501 }, () => newId()))).statusCode).toBe(400);
    const live = await trip();
    expect((await purge([live.id])).statusCode).toBe(404); // not in the bin
    const v = newId();
    await push(h, owner, [op("vehicles", { reg_no: "MH01XX0001", owner_type: "own" }, { entity_id: v })]);
    await del("vehicles", v);
    expect((await purge([v])).json().details.keys).toContain("entity_not_purgeable");
    expect((await purge([t.id])).json().details.keys).toContain("entity_not_purgeable"); // a trip, ever
    const exists = await as(h, T, (tx) => tx.select().from(schema.trips).where(eq(schema.trips.id, t.id)));
    expect(exists).toHaveLength(1); // none of the refusals purged anything
  });

  it("55: trips are never purged: one in the selection refuses the whole request; nothing is purged", async () => {
    const pay = await receipt();
    const ok = await trip();
    const billed = await trip();
    await del("payments", pay);
    await del("trips", ok.id);
    await del("trips", billed.id);
    // a trip that got billed before it was deleted (e.g. restored, billed, deleted again by a race)
    await as(h, T, (tx) =>
      tx
        .update(schema.trips)
        .set({ invoiceId: newId(), status: "billed" })
        .where(eq(schema.trips.id, billed.id)),
    );
    const before = h.jobs.length;
    const bin = (await call(h, owner, "GET", "/v1/recycle-bin")).json().items;
    expect(bin).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: pay, purgeable: true, billed: false }),
        expect.objectContaining({ id: ok.id, purgeable: false, billed: false }),
        expect.objectContaining({ id: billed.id, purgeable: false, billed: true }),
      ]),
    );
    const res = await purge([pay, ok.id, billed.id]);
    expect(res.statusCode).toBe(400);
    expect(res.json().details.keys).toContain("entity_not_purgeable");
    const rows = await as(h, T, async (tx) => [
      ...(await tx
        .select({ id: schema.trips.id })
        .from(schema.trips)
        .where(inArray(schema.trips.id, [ok.id, billed.id]))),
      ...(await tx
        .select({ id: schema.payments.id })
        .from(schema.payments)
        .where(eq(schema.payments.id, pay))),
    ]);
    expect(rows).toHaveLength(3);
    const tombs = await as(h, T, (tx) =>
      tx
        .select()
        .from(schema.tombstones)
        .where(inArray(schema.tombstones.entityId, [pay, ok.id, billed.id])),
    );
    expect(tombs).toHaveLength(0);
    expect(h.jobs).toHaveLength(before); // no file job for a refused purge
  });

  it("removes the records, dependents, history and diagnostics; leaves tombstones, one event and a file job", async () => {
    const p = { id: await receipt(100_000) }; // a cash receipt with a slip photo and a support case
    const other = await trip(); // stays, and so does everything about it
    const payment = { id: await receipt(20_000) };
    const expense = newId();
    await push(h, owner, [
      op(
        "expenses",
        {
          plant_id: T.plantId,
          category: "diesel",
          method: "cash",
          amount_paise: 5000,
          device_at: new Date().toISOString(),
        },
        { entity_id: expense },
      ),
    ]);
    const attachment = newId();
    const keyA = `${T.accountId}/2026/12/${attachment}.jpg`;
    await as(h, T, async (tx) => {
      await tx.insert(schema.attachments).values({
        id: attachment,
        accountId: T.accountId,
        ownerType: "payment",
        ownerId: p.id,
        kind: "slip",
        storageKey: keyA,
      });
      await tx.insert(schema.ocrResults).values({
        id: newId(),
        accountId: T.accountId,
        attachmentId: attachment,
        kind: "slip",
        status: "done",
      });
    });
    const caseId = newId();
    const caseRes = await call(h, owner, "POST", "/v1/support/cases", {
      id: caseId,
      category: "totals",
      entity: "payments",
      entity_id: p.id,
    });
    expect(caseRes.statusCode).toBe(201);
    const caseNo = caseRes.json().case_no as string;
    // diagnostics that name the records: one line each in diag_logs and in the frozen case logs
    const device = owner.deviceId;
    await h.admin.db.execute(sql`
      insert into diag_logs (account_id, device_id, device_seq, src, lvl, evt, entity_ids)
        values (${T.accountId}, ${device}, 1, 'client', 'info', 'db.write', ${`{${p.id}}`}::uuid[]),
               (${T.accountId}, ${device}, 2, 'client', 'info', 'db.write', ${`{${other.id}}`}::uuid[])`);
    await h.admin.db.execute(sql`
      insert into support_case_logs (case_id, received_at, account_id, device_id, device_seq, src, lvl, evt, entity_ids)
        values (${caseId}, now(), ${T.accountId}, ${device}, 1, 'client', 'info', 'db.write', ${`{${p.id}}`}::uuid[]),
               (${caseId}, now(), ${T.accountId}, ${device}, 2, 'client', 'info', 'db.write', ${`{${other.id}}`}::uuid[])`);

    await del("payments", p.id);
    await del("payments", payment.id);
    await del("expenses", expense);
    const events = (await as(h, T, (tx) => tx.select().from(schema.purgeEvents))).length;
    const res = await purge([p.id, payment.id, expense]);
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({
      purged: 3,
      by_entity: { payments: 2, expenses: 1 },
      files: "queued",
    });

    const left = await as(h, T, async (tx) => ({
      payments: await tx
        .select()
        .from(schema.payments)
        .where(inArray(schema.payments.id, [p.id, payment.id])),
      attachments: await tx.select().from(schema.attachments).where(eq(schema.attachments.ownerId, p.id)),
      ocr: await tx.select().from(schema.ocrResults).where(eq(schema.ocrResults.attachmentId, attachment)),
      audit: await tx
        .select()
        .from(schema.auditLog)
        .where(inArray(schema.auditLog.entityId, [p.id, payment.id, expense])),
      ops: await tx
        .select()
        .from(schema.syncOps)
        .where(inArray(schema.syncOps.entityId, [p.id, payment.id, expense])),
      tombs: await tx.select().from(schema.tombstones).where(eq(schema.tombstones.accountId, T.accountId)),
      events: await tx.select().from(schema.purgeEvents),
      otherAudit: await tx.select().from(schema.auditLog).where(eq(schema.auditLog.entityId, other.id)),
      sc: await tx.select().from(schema.supportCases).where(eq(schema.supportCases.id, caseId)),
    }));
    for (const k of ["payments", "attachments", "ocr", "audit", "ops"] as const)
      expect(left[k], k).toHaveLength(0);
    expect(
      left.tombs
        .filter((t) => [p.id, payment.id, expense].includes(t.entityId))
        .map((t) => t.entity)
        .sort(),
    ).toEqual(["expenses", "payments", "payments"]);
    expect(left.tombs.every((t) => t.serverSeq > 0)).toBe(true);
    expect(left.events).toHaveLength(events + 1); // one event for the whole request
    const event = left.events.at(-1)!;
    expect(event).toMatchObject({
      purgedBy: T.ownerUserId,
      recordCount: 3,
      entityCounts: { payments: 2, expenses: 1 },
    });
    expect(JSON.stringify(event)).not.toContain(p.id); // no ids, numbers or values in the event
    expect(left.otherAudit.length).toBeGreaterThan(0);
    expect(left.sc[0]?.touchedEntityIds).toEqual([]);
    expect(left.sc[0]?.entityId).toBeNull();

    const diag = (
      await h.admin.db.execute(
        sql`select entity_ids::text as e from diag_logs where account_id = ${T.accountId}`,
      )
    ).rows;
    expect(diag.map((r) => r.e)).toEqual([`{${other.id}}`]);
    const caseLogs = (
      await h.admin.db.execute(
        sql`select entity_ids::text as e from support_case_logs where case_id = ${caseId}`,
      )
    ).rows;
    expect(caseLogs.map((r) => r.e)).toEqual([`{${other.id}}`]);

    // the clean-up is in the durable outbox, committed with the purge; the job is only a nudge
    const outbox = await as(h, T, (tx) =>
      tx.select().from(schema.purgeCleanup).where(isNull(schema.purgeCleanup.doneAt)),
    );
    expect(outbox.map((o) => `${o.kind}:${o.target}`).sort()).toEqual([
      `file:${keyA}`,
      `support_case:${caseNo}`,
    ]);
    const job = h.jobs.at(-1)!;
    expect(job).toMatchObject({
      queue: "purge-files",
      name: "purge-drain",
      data: { account_id: T.accountId },
      opts: { attempts: 48 },
    });
    // every posting the purge removed left a tombstone too, so a device that missed the retirement drops it
    expect(left.tombs.some((t) => t.entity === "party_postings")).toBe(true);
    expect(left.tombs.some((t) => t.entity === "cash_postings")).toBe(true);

    // devices learn of it on their next pull and delete their copy
    const pulled = await call(h, owner, "GET", "/v1/sync/pull?cursor=0");
    expect(pulled.json().tombstones.map((t: Json) => t.entity_id)).toEqual(
      expect.arrayContaining([p.id, payment.id, expense]),
    );
  });

  it("a binned trip's gate payment goes to the Bin with it; purged on its own, the trip still restores", async () => {
    const p = await trip(T.plantId, {
      pay_mode: "cash",
      gate_payment: { method: "cash", amount_paise: 50_000 },
    });
    const payment = (
      await as(h, T, (tx) => tx.select().from(schema.payments).where(eq(schema.payments.tripId, p.id)))
    )[0]!;
    await del("trips", p.id);
    const [binned] = await as(h, T, (tx) =>
      tx.select().from(schema.payments).where(eq(schema.payments.id, payment.id)),
    );
    expect(binned?.deletedAt).not.toBeNull();
    // the payment comes back with its trip, never on its own
    const alone = await restore([payment.id]);
    expect(alone.json()).toMatchObject({ code: "locked", details: { reason: "trip_binned" } });
    expect((await purge([payment.id])).statusCode).toBe(200);
    expect((await restore([p.id])).statusCode).toBe(200);
    const back = await as(h, T, async (tx) => ({
      trip: await tx.select().from(schema.trips).where(eq(schema.trips.id, p.id)),
      payment: await tx.select().from(schema.payments).where(eq(schema.payments.id, payment.id)),
    }));
    expect(back.trip[0]?.deletedAt).toBeNull();
    expect(back.payment).toHaveLength(0);
  });

  it("app_user cannot delete business rows itself, only through purge_records", async () => {
    const t = await trip();
    const r = await receipt();
    await expect(
      as(h, T, (tx) => tx.delete(schema.trips).where(eq(schema.trips.id, t.id))),
    ).rejects.toThrow();
    // and purge_records itself re-checks: not the owner → forbidden, whatever the caller claims
    await expect(
      as(h, T, (tx) =>
        tx.execute(
          sql`select purge_records(${T.accountId}::uuid, 'payments', ARRAY[${r}::uuid], ${T.ownerUserId}::uuid)`,
        ),
      ),
    ).rejects.toMatchObject({ cause: { code: "CD004" } }); // not in the bin
    const partnerId = (
      await as(h, T, (tx) =>
        tx
          .select()
          .from(schema.memberships)
          .where(and(eq(schema.memberships.role, "partner"))),
      )
    )[0]!.userId;
    await del("payments", r);
    await expect(
      as(h, T, (tx) =>
        tx.execute(
          sql`select purge_records(${T.accountId}::uuid, 'payments', ARRAY[${r}::uuid], ${partnerId}::uuid)`,
        ),
      ),
    ).rejects.toMatchObject({ cause: { code: "CD003" } });
    // trips are refused by the database itself, owner or not, and app_user cannot reach the old body
    await del("trips", t.id);
    await expect(
      as(h, T, (tx) =>
        tx.execute(
          sql`select purge_records(${T.accountId}::uuid, 'trips', ARRAY[${t.id}::uuid], ${T.ownerUserId}::uuid)`,
        ),
      ),
    ).rejects.toMatchObject({ cause: { code: "CD002" } });
    await expect(
      as(h, T, (tx) =>
        tx.execute(
          sql`select purge_records_any(${T.accountId}::uuid, 'trips', ARRAY[${t.id}::uuid], ${T.ownerUserId}::uuid)`,
        ),
      ),
    ).rejects.toThrow();
  });

  it("account A cannot purge B's records", async () => {
    const bOwner = await client(h, B.ownerPhone);
    const t = await trip();
    await del("trips", t.id);
    expect((await purge([t.id], bOwner, "123456")).statusCode).toBeGreaterThanOrEqual(400);
    const still = await as(h, T, (tx) => tx.select().from(schema.trips).where(eq(schema.trips.id, t.id)));
    expect(still).toHaveLength(1);
  });
});

describe("purge clean-up outbox (finding 4)", () => {
  it("files and support folders are removed by the drain even with no queue job; draining twice is a no-op", async () => {
    const supportRoot = await mkdtemp(join(tmpdir(), "cd-support-"));
    const roots = { files: h.filesRoot, support: supportRoot };
    const t = { id: await receipt() };
    const key = `${T.accountId}/2026/12/${newId()}.jpg`;
    await mkdir(dirname(join(h.filesRoot, key)), { recursive: true });
    await writeFile(join(h.filesRoot, key), "jpeg");
    await as(h, T, (tx) =>
      tx.insert(schema.attachments).values({
        id: newId(),
        accountId: T.accountId,
        ownerType: "payment",
        ownerId: t.id,
        kind: "slip",
        storageKey: key,
        status: "uploaded",
      }),
    );
    const caseRes = await call(h, owner, "POST", "/v1/support/cases", {
      id: newId(),
      category: "print",
      entity: "payments",
      entity_id: t.id,
    });
    const caseNo = caseRes.json().case_no as string;
    await mkdir(join(supportRoot, caseNo), { recursive: true });
    await writeFile(join(supportRoot, caseNo, "bundle.json"), "{}");

    await del("payments", t.id);
    const jobsBefore = h.jobs.length;
    expect((await purge([t.id])).statusCode).toBe(200);
    // the queue is only a nudge: drop it, as if Valkey had been down when the purge committed
    h.jobs.splice(jobsBefore);

    // a cleanup target that cannot be removed stays pending with its error class and is retried
    const bad = newId();
    await as(h, T, (tx) =>
      tx
        .insert(schema.purgeCleanup)
        .values({ id: bad, accountId: T.accountId, kind: "file", target: "../escape" }),
    );

    const first = await drainPurgeCleanup(h.dbh.db, roots);
    expect(first.done).toBeGreaterThanOrEqual(2);
    expect(first.failed).toBe(1);
    expect(existsSync(join(h.filesRoot, key))).toBe(false);
    expect(existsSync(join(supportRoot, caseNo))).toBe(false);
    const [sc] = await as(h, T, (tx) =>
      tx.select().from(schema.supportCases).where(eq(schema.supportCases.caseNo, caseNo)),
    );
    expect(sc?.bundleDeletedAt).not.toBeNull();
    const [stuck] = await as(h, T, (tx) =>
      tx.select().from(schema.purgeCleanup).where(eq(schema.purgeCleanup.id, bad)),
    );
    expect(stuck).toMatchObject({ attempts: 1, lastError: "storage_key_outside_root", doneAt: null });

    const again = await drainPurgeCleanup(h.dbh.db, roots);
    expect(again).toEqual({ done: 0, failed: 1 }); // only the bad row is tried again
    await as(h, T, (tx) =>
      tx.update(schema.purgeCleanup).set({ doneAt: new Date() }).where(eq(schema.purgeCleanup.id, bad)),
    );
    expect(await drainPurgeCleanup(h.dbh.db, roots)).toEqual({ done: 0, failed: 0 });
  });

  it("a delayed offline edit of a purged record is rejected deleted and never recreates it", async () => {
    const t = { id: await receipt() };
    await del("payments", t.id);
    expect((await purge([t.id])).statusCode).toBe(200);
    // an upsert, a delete and a restore of the purged id all answer `deleted`
    for (const action of ["upsert", "delete", "restore"]) {
      const [r] = await push(h, owner, [
        op("payments", { plant_id: T.plantId }, { entity_id: t.id, action }),
      ]);
      expect(r, action).toMatchObject({ status: "rejected", code: "deleted" });
    }
    const back = await as(h, T, (tx) =>
      tx.select().from(schema.payments).where(eq(schema.payments.id, t.id)),
    );
    expect(back).toHaveLength(0);
  });
});
