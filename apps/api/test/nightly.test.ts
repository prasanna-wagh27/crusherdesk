import { mkdir, mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { schema } from "@crusherdesk/db";
import { addDays, businessDateIST, newId } from "@crusherdesk/shared";
import { and, eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { runDiagRetention } from "../../worker/src/jobs/diag-retention.ts";
import { runNightly, runNightlyForAccount } from "../../worker/src/jobs/nightly.ts";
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
  op,
  push,
  seedMaterial,
  seedParty,
  seedVehicle,
  startHarness,
  type Tenant,
  updateSettings,
} from "./support.ts";

// The nightly job (02:30 IST) and diag-retention, against a real database (docs/spec/calc-posting.md
// "Queues", docs/spec/logging-security.md "Job diag-retention"; testing rows D12, D13).

let h: Harness;
let T: Tenant;
let U: Tenant;
let V: Tenant; // closed account
let plant2: string;
let owner: Client;
let ownerApp: Client;
let partner2: Client;
let party: string;
let root: string;
const today = businessDateIST(new Date());

beforeAll(async () => {
  h = await startHarness();
  root = await mkdtemp(join(tmpdir(), "cd-nightly-"));
  T = await createTenant(h, "Nightly Co", "+919800004001", "N1");
  U = await createTenant(h, "Nightly Other", "+919800004002", "N2");
  V = await createTenant(h, "Nightly Closed", "+919800004003", "N3");
  plant2 = await addPlant(h, T, "N4");
  party = await seedParty(h, T, "Patil Builders");
  await addMember(h, T, { phone: "+919800004011", role: "partner", plantIds: [plant2] });
  owner = await client(h, T.ownerPhone);
  ownerApp = await client(h, T.ownerPhone, "android");
  partner2 = await client(h, "+919800004011");
});
afterAll(async () => {
  await rm(root, { recursive: true, force: true });
  await h.close();
});

const nightly = (t: Tenant = T, now = new Date()) => runNightlyForAccount(h.dbh.db, t.accountId, now);
const flags = (t: Tenant = T, code?: string) =>
  as(h, t, (tx) =>
    tx
      .select()
      .from(schema.nightlyFlags)
      .where(
        and(
          eq(schema.nightlyFlags.accountId, t.accountId),
          code ? eq(schema.nightlyFlags.code, code) : undefined,
        ),
      ),
  );
const open = async (t: Tenant, code: string) => (await flags(t, code)).filter((f) => f.clearedOn === null);
const attention = async (c: Client) => (await call(h, c, "GET", "/v1/attention")).json().items as Json[];

describe("vehicle document expiry flags", () => {
  it("keeps hired vehicles and clears a stale flag when a vehicle becomes customer-owned", async () => {
    const hired = await seedVehicle(h, T, "MH12NT0010", { ownerType: "hired", pucUntil: today });
    const customer = await seedVehicle(h, T, "MH12NT0011", { ownerType: "customer", pucUntil: today });
    await nightly();
    const active = () => open(T, "vehicle_doc_expiry");
    expect((await active()).some((r) => r.entityId === hired)).toBe(true);
    expect((await active()).some((r) => r.entityId === customer)).toBe(false);
    await as(h, T, (tx) =>
      tx.update(schema.vehicles).set({ ownerType: "customer" }).where(eq(schema.vehicles.id, hired)),
    );
    await nightly();
    expect((await active()).some((r) => r.entityId === hired)).toBe(false);
    expect((await flags(T, "vehicle_doc_expiry")).find((r) => r.entityId === hired)?.clearedOn).toBe(today);
  });

  it("flags documents expiring within 15 days (or already expired), once per document, and clears them on renewal", async () => {
    const v = await seedVehicle(h, T, "MH12NT0001", {
      ownerType: "own",
      pucUntil: addDays(today, 10),
      taxUntil: addDays(today, 16), // outside the window
      insuranceUntil: addDays(today, -3), // already expired
      fitnessUntil: addDays(today, 15), // last day inside
    });
    const r = await nightly();
    expect(r.flags).toBeGreaterThanOrEqual(3);
    const docs = (await open(T, "vehicle_doc_expiry")).filter((f) => f.entityId === v);
    expect(docs.map((d) => d.detail).sort()).toEqual(["fitness", "insurance", "puc"]);
    expect(docs.every((d) => d.entity === "vehicles" && d.plantId === null && d.raisedOn === today)).toBe(
      true,
    );

    // the owner reads them under Needs Attention; a partner of another plant too (papers are plant-less)
    const seen = (await attention(owner)).filter((i) => i.entity_id === v);
    expect(seen.map((i) => i.ref).sort()).toEqual(["fitness", "insurance", "puc"]);
    expect(seen.every((i) => i.category === "vehicle_doc")).toBe(true);
    expect((await attention(partner2)).some((i) => i.entity_id === v)).toBe(true);

    // running the same night again changes nothing
    await nightly();
    expect((await flags(T, "vehicle_doc_expiry")).filter((f) => f.entityId === v)).toHaveLength(3);

    // renewing one document clears only that flag; the cleared row stays as history
    await as(h, T, (tx) =>
      tx
        .update(schema.vehicles)
        .set({ pucUntil: addDays(today, 300) })
        .where(eq(schema.vehicles.id, v)),
    );
    await nightly();
    const all = (await flags(T, "vehicle_doc_expiry")).filter((f) => f.entityId === v);
    expect(
      all
        .filter((f) => f.clearedOn === null)
        .map((f) => f.detail)
        .sort(),
    ).toEqual(["fitness", "insurance"]);
    expect(all.find((f) => f.detail === "puc")?.clearedOn).toBe(today);

    // a deleted vehicle stops being flagged
    await as(h, T, (tx) =>
      tx.update(schema.vehicles).set({ deletedAt: new Date() }).where(eq(schema.vehicles.id, v)),
    );
    await nightly();
    expect((await open(T, "vehicle_doc_expiry")).filter((f) => f.entityId === v)).toHaveLength(0);
  });

  it("does not look at other accounts' vehicles", async () => {
    await seedVehicle(h, U, "MH12NT0002", { ownerType: "hired", pucUntil: addDays(today, 1) });
    await nightly(T);
    expect(await flags(U)).toHaveLength(0);
    await nightly(U);
    expect(await open(U, "vehicle_doc_expiry")).toHaveLength(1);
  });
});

describe("low royalty flag", () => {
  it("flags a plant whose balance (purchased − passes) is under its alert, clears when topped up", async () => {
    await updateSettings(h, T, T.plantId, { lowRoyaltyAlertMilli: 5000 });
    const buy = (brass: number) =>
      as(h, T, (tx) =>
        tx.insert(schema.royaltyPurchases).values({
          id: newId(),
          accountId: T.accountId,
          plantId: T.plantId,
          brassMilli: brass,
          amountPaise: brass * 10,
          businessDate: today,
        }),
      );
    await buy(10_000);
    await as(h, T, (tx) =>
      tx.insert(schema.royaltyPasses).values({
        id: newId(),
        accountId: T.accountId,
        plantId: T.plantId,
        passNo: "TP-N-1",
        brassMilli: 7000,
        captureMethod: "typed",
      }),
    );
    await nightly();
    const low = await open(T, "low_royalty");
    expect(low).toHaveLength(1);
    expect(low[0]).toMatchObject({ entity: "plants", entityId: T.plantId, plantId: T.plantId });
    const item = (await attention(owner)).find((i) => i.code === "low_royalty");
    expect(item).toMatchObject({ category: "low_royalty", plant_id: T.plantId });
    // a partner who works only plant 2 does not see plant 1's royalty
    expect((await attention(partner2)).some((i) => i.code === "low_royalty")).toBe(false);

    await buy(10_000);
    await nightly();
    expect(await open(T, "low_royalty")).toHaveLength(0);
  });

  it("a plant with no alert set is never flagged", async () => {
    await updateSettings(h, T, T.plantId, { lowRoyaltyAlertMilli: null });
    await nightly();
    expect(await open(T, "low_royalty")).toHaveLength(0);
  });
});

describe("low stock flag", () => {
  it("flags a material whose stock is under its own threshold, per plant, and clears when it recovers", async () => {
    const m = await seedMaterial(h, T, "धूळ", { lowStockMilli: 2000 });
    const post = (delta: number) =>
      as(h, T, (tx) =>
        tx.insert(schema.stockPostings).values({
          id: newId(),
          accountId: T.accountId,
          plantId: T.plantId,
          materialId: m,
          sourceType: "adjustment",
          sourceId: newId(),
          businessDate: today,
          deltaBrassMilli: delta,
        }),
      );
    await post(1500);
    await nightly();
    const low = (await open(T, "low_stock")).filter((f) => f.entityId === m);
    expect(low).toHaveLength(1);
    expect(low[0]).toMatchObject({ entity: "materials", plantId: T.plantId, detail: T.plantId });
    expect((await attention(owner)).find((i) => i.entity_id === m)).toMatchObject({ category: "low_stock" });

    await post(1500);
    await nightly();
    expect((await open(T, "low_stock")).filter((f) => f.entityId === m)).toHaveLength(0);

    // a material without a threshold is never flagged
    const free = await seedMaterial(h, T, "फ्री");
    await as(h, T, (tx) =>
      tx.insert(schema.stockPostings).values({
        id: newId(),
        accountId: T.accountId,
        plantId: T.plantId,
        materialId: free,
        sourceType: "adjustment",
        sourceId: newId(),
        businessDate: today,
        deltaBrassMilli: -5000,
      }),
    );
    await nightly();
    expect((await open(T, "low_stock")).some((f) => f.entityId === free)).toBe(false);
  });
});

describe("postings totals check", () => {
  it("a consistent invoice and payment raise nothing; a drifted invoice total or missing posting is flagged, then clears once fixed", async () => {
    const mat = await seedMaterial(h, T, "खडी", { royaltyRatePaise: 0 });
    const made = await call(h, owner, "POST", "/v1/trips", {
      plant_id: T.plantId,
      vehicle_reg: "MH12AB1234",
      party_id: party,
      items: [{ material_id: mat, qty_milli: 2000 }],
      pay_mode: "credit",
    });
    const trip = made.json().trip;
    await call(h, owner, "POST", `/v1/trips/${trip.id}/sign`, {});
    const inv = (
      await call(h, owner, "POST", "/v1/invoices", {
        party_id: party,
        plant_id: T.plantId,
        trip_ids: [trip.id],
        invoice_date: today,
        expected_total_paise: trip.totalPaise,
      })
    ).json();
    const [pay] = await push(h, ownerApp, [
      op("payments", {
        plant_id: T.plantId,
        party_id: party,
        direction: "in",
        method: "cash",
        amount_paise: 50_000,
        device_at: new Date().toISOString(),
      }),
    ]);
    expect(pay).toMatchObject({ status: "applied" });

    const clean = await nightly();
    expect(clean.mismatches).toBe(0);
    expect(await open(T, "totals_mismatch")).toHaveLength(0);

    // invoice total drifts away from its lines
    await as(h, T, (tx) =>
      tx
        .update(schema.invoices)
        .set({ totalPaise: inv.total_paise + 100 })
        .where(eq(schema.invoices.id, inv.id)),
    );
    // a payment loses its posting
    const [payment] = await as(h, T, (tx) => tx.select().from(schema.payments));
    await as(h, T, (tx) =>
      tx.delete(schema.partyPostings).where(eq(schema.partyPostings.sourceId, payment!.id)),
    );
    const bad = await nightly();
    expect(bad.mismatches).toBe(2);
    const m = await open(T, "totals_mismatch");
    expect(m.map((f) => `${f.entity}:${f.detail}`).sort()).toEqual([
      "invoices:invoice_lines",
      "payments:payment_posting",
    ]);
    expect((await attention(owner)).filter((i) => i.category === "totals_mismatch")).toHaveLength(2);

    // the same figures, fixed: flags clear
    await as(h, T, (tx) =>
      tx.update(schema.invoices).set({ totalPaise: inv.total_paise }).where(eq(schema.invoices.id, inv.id)),
    );
    await as(h, T, (tx) =>
      tx.insert(schema.partyPostings).values({
        id: newId(),
        accountId: T.accountId,
        plantId: payment!.plantId,
        businessDate: payment!.businessDate,
        partyId: payment!.partyId,
        sourceType: "payment",
        sourceId: payment!.id,
        creditPaise: payment!.amountPaise,
      }),
    );
    expect((await nightly()).mismatches).toBe(0);
    expect(await open(T, "totals_mismatch")).toHaveLength(0);
  });
});

describe("pruning", () => {
  it("deletes sync_ops older than 30 days for the account and keeps the rest", async () => {
    const device = newId();
    const row = (days: number, accountId: string) => ({
      opId: newId(),
      accountId,
      deviceId: device,
      entity: "trips",
      entityId: newId(),
      result: "applied",
      receivedAt: new Date(Date.now() - days * 86_400_000),
    });
    await as(h, T, (tx) =>
      tx
        .insert(schema.syncOps)
        .values([row(45, T.accountId), row(31, T.accountId), row(29, T.accountId), row(0, T.accountId)]),
    );
    await as(h, U, (tx) => tx.insert(schema.syncOps).values(row(45, U.accountId)));
    const r = await nightly(T);
    expect(r.prunedOps).toBe(2);
    const left = await as(h, T, (tx) =>
      tx.select().from(schema.syncOps).where(eq(schema.syncOps.deviceId, device)),
    );
    expect(left).toHaveLength(2);
    // another account's rows wait for its own pass
    expect(await as(h, U, (tx) => tx.select().from(schema.syncOps))).toHaveLength(1);
    expect((await nightly(U)).prunedOps).toBe(1);
  });

  it("a dry-run import keeps its rows (names, phones) for 24 hours only", async () => {
    const job = (hours: number) => ({
      id: newId(),
      accountId: T.accountId,
      requestedBy: T.ownerUserId,
      entity: "customers",
      status: "dry_run",
      totalRows: 1,
      errorCount: 0,
      errors: [],
      rows: [{ name: "Patil" }],
      createdAt: new Date(Date.now() - hours * 3_600_000),
    });
    const [fresh, stale] = [job(2), job(25)];
    await as(h, T, (tx) => tx.insert(schema.importJobs).values([fresh, stale]));
    await nightly();
    const rows = await as(h, T, (tx) => tx.select().from(schema.importJobs));
    expect(rows.find((r) => r.id === fresh.id)?.rows).toEqual([{ name: "Patil" }]);
    expect(rows.find((r) => r.id === stale.id)?.rows).toEqual([]);
    expect(rows.find((r) => r.id === stale.id)).toMatchObject({ totalRows: 1, errorCount: 0 });
  });
});

describe("the nightly job over all accounts", () => {
  it("visits every open account, skips closed ones and reports counts", async () => {
    await seedVehicle(h, V, "MH12NT0003", { ownerType: "own", pucUntil: addDays(today, 1) });
    await h.admin.db.execute(sql`update accounts set status = 'closed' where id = ${V.accountId}::uuid`);
    const r = await runNightly(h.dbh.db);
    expect(r.accounts).toBeGreaterThanOrEqual(2);
    expect(r.failed).toBe(0);
    expect(await flags(V)).toHaveLength(0);
    expect((await open(U, "vehicle_doc_expiry")).length).toBeGreaterThan(0);
  });

  it("one failing account does not stop the others, and the job still fails so it is retried", async () => {
    // job_account_ids() answers with a broken id first; the real account after it is still processed
    const db = new Proxy(h.dbh.db, {
      get(target, prop, recv) {
        if (prop !== "execute") return Reflect.get(target, prop, recv);
        return async () => ({ rows: [{ id: "not-a-uuid" }, { id: T.accountId }] });
      },
    });
    const err = await runNightly(db).catch((e) => e);
    expect(err.message).toBe("nightly_failed_for_some_accounts");
    expect(err.result).toMatchObject({ accounts: 1, failed: 1 });
  });
});

// ------------------------------------------------------------------------ diag-retention

const yyyymmdd = (d: string) => d.replaceAll("-", "");
async function partition(day: string) {
  await h.admin.db.execute(
    sql.raw(
      `create unlogged table if not exists diag_logs_${yyyymmdd(day)} partition of diag_logs for values from ('${day} 00:00+05:30') to ('${addDays(day, 1)} 00:00+05:30')`,
    ),
  );
}
const exists = async (day: string) =>
  (
    await h.admin.db.execute<{ r: string | null }>(
      sql.raw(`select to_regclass('diag_logs_${yyyymmdd(day)}')::text as r`),
    )
  ).rows[0]!.r !== null;
const line = (day: string, lvl: string, evt: string, code: string | null, device: string) =>
  h.admin.db.execute(sql`
    insert into diag_logs (received_at, account_id, device_id, src, lvl, evt, data, trace_id)
    values (${`${day} 10:00+05:30`}::timestamptz, ${T.accountId}::uuid, ${device}::uuid, 'api', ${lvl}, ${evt},
            ${JSON.stringify(code ? { code } : {})}::jsonb, ${newId()}::uuid)`);

describe("D12 retention", () => {
  it("drops exactly the partitions older than 14 days after writing their summaries; summaries live 90 days", async () => {
    const old = addDays(today, -20);
    const edge = addDays(today, -14); // not older than 14 days: stays
    const recent = addDays(today, -10);
    for (const d of [old, edge, recent]) await partition(d);
    const dev = newId();
    await line(old, "warn", "sync.push.op", "locked", dev);
    await line(old, "warn", "sync.push.op", "locked", dev);
    await line(old, "error", "sync.push.op", "validation", dev);
    await line(old, "info", "nav.screen", null, dev);
    await line(edge, "error", "sync.push.op", "locked", dev);
    await line(recent, "error", "sync.push.op", "locked", dev);

    const sum = (day: string) =>
      h.admin.db.execute<Json>(
        sql`select evt, reject_code, line_count::int as n, sample_trace_id is not null as has_trace from diag_error_summary
            where day = ${day}::date and account_id = ${T.accountId}::uuid order by reject_code`,
      );
    // summaries older than 90 days go; 89 days stays
    await h.admin.db.execute(sql`
      insert into diag_error_summary (day, account_id, src, evt, line_count)
      values (${addDays(today, -91)}::date, ${T.accountId}::uuid, 'api', 'old.evt', 1),
             (${addDays(today, -89)}::date, ${T.accountId}::uuid, 'api', 'keep.evt', 1)`);

    const r = await runDiagRetention(h.dbh.db, { files: root, support: root });
    expect(r.dropped).toBe(1);
    expect(r.summarized).toBe(2);
    expect(r.prunedSummaries).toBeGreaterThanOrEqual(1);

    expect(await exists(old)).toBe(false);
    expect(await exists(edge)).toBe(true);
    expect(await exists(recent)).toBe(true);
    expect(await exists(today)).toBe(true);
    // two warn+error groups, the info line is not summarized; counts and codes only
    expect((await sum(old)).rows).toEqual([
      { evt: "sync.push.op", reject_code: "locked", n: 2, has_trace: true },
      { evt: "sync.push.op", reject_code: "validation", n: 1, has_trace: true },
    ]);
    const left = await h.admin.db.execute<Json>(
      sql`select evt from diag_error_summary where account_id = ${T.accountId}::uuid and evt in ('old.evt', 'keep.evt')`,
    );
    expect(left.rows.map((x) => x.evt)).toEqual(["keep.evt"]);

    // a second run the same night does nothing more, and tomorrow's partitions exist
    const again = await runDiagRetention(h.dbh.db, { files: root, support: root });
    expect(again).toMatchObject({ created: 0, dropped: 0, summarized: 0, expiredCases: 0 });
    expect(await exists(addDays(today, 1))).toBe(true);
    expect(await exists(addDays(today, 2))).toBe(true);
  });

  it("recreates today's and the next two partitions after they were lost (crash or restore)", async () => {
    await h.admin.db.execute(sql.raw(`drop table if exists diag_logs_${yyyymmdd(addDays(today, 2))}`));
    const r = await runDiagRetention(h.dbh.db, { files: root, support: root });
    expect(r.created).toBe(1);
    expect(await exists(addDays(today, 2))).toBe(true);
  });
});

describe("D13 case hold", () => {
  const supportCase = async (n: string, over: Json) => {
    const id = newId();
    await h.admin.db.execute(sql`
      insert into support_cases (id, case_no, account_id, status, closed_at, hold_until, findings, bundle_deleted_at)
      values (${id}::uuid, ${n}, ${T.accountId}::uuid, ${over.status ?? "closed"}, ${over.closedAt ?? null}::timestamptz,
              ${over.holdUntil ?? null}::timestamptz, 'cause: stale print queue', null)`);
    for (let i = 0; i < 2; i++)
      await h.admin.db.execute(sql`
        insert into support_case_logs (case_id, received_at, account_id, src, lvl, evt, device_seq, device_id)
        values (${id}::uuid, now(), ${T.accountId}::uuid, 'api', 'error', 'print.result', ${i}, ${newId()}::uuid)`);
    await mkdir(join(root, n), { recursive: true });
    await writeFile(join(root, n, "manifest.json"), "{}");
    return id;
  };
  const logsOf = async (id: string) =>
    (
      await h.admin.db.execute<{ n: number }>(
        sql`select count(*)::int as n from support_case_logs where case_id = ${id}::uuid`,
      )
    ).rows[0]!.n;
  const caseRow = async (id: string) =>
    (
      await h.admin.db.execute<Json>(
        sql`select findings, bundle_deleted_at from support_cases where id = ${id}::uuid`,
      )
    ).rows[0]!;

  it("deletes the frozen lines and the bundle folder 30 days after close; keeps findings; leaves other cases alone", async () => {
    const past = new Date(Date.now() - 86_400_000).toISOString();
    const future = new Date(Date.now() + 5 * 86_400_000).toISOString();
    const expired = await supportCase("CD-9001", {
      closedAt: new Date(Date.now() - 31 * 86_400_000).toISOString(),
      holdUntil: past,
    });
    const holding = await supportCase("CD-9002", { closedAt: new Date().toISOString(), holdUntil: future });
    const stillOpen = await supportCase("CD-9003", { status: "open" });

    // the partition the lines were copied from is dropped: the case lines are separate rows and survive it
    const old = addDays(today, -30);
    await partition(old);
    await runDiagRetention(h.dbh.db, { files: root, support: root }).then((r) =>
      expect(r.expiredCases).toBe(1),
    );
    expect(await exists(old)).toBe(false);

    expect(await logsOf(expired)).toBe(0);
    expect(await readdir(root)).not.toContain("CD-9001");
    const row = await caseRow(expired);
    expect(row.bundle_deleted_at).not.toBeNull();
    expect(row.findings).toBe("cause: stale print queue");

    for (const [id, no] of [
      [holding, "CD-9002"],
      [stillOpen, "CD-9003"],
    ] as const) {
      expect(await logsOf(id)).toBe(2);
      expect(await readdir(root)).toContain(no);
      expect((await caseRow(id)).bundle_deleted_at).toBeNull();
    }

    // a case whose hold ends later is cleaned by a later run, and a repeated run is harmless
    await h.admin.db.execute(
      sql`update support_cases set hold_until = now() - interval '1 minute' where id = ${holding}::uuid`,
    );
    expect((await runDiagRetention(h.dbh.db, { files: root, support: root })).expiredCases).toBe(1);
    expect(await logsOf(holding)).toBe(0);
    expect((await runDiagRetention(h.dbh.db, { files: root, support: root })).expiredCases).toBe(0);
    expect(await logsOf(stillOpen)).toBe(2);
  });
});
