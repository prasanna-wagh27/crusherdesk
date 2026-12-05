import { gzipSync } from "node:zlib";
import { schema } from "@crusherdesk/db";
import { addDays, BUSINESS_TZ, businessDateIST, newId } from "@crusherdesk/shared";
import { eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { DIAG_HARD_BYTES, DIAG_SOFT_BYTES, MAX_BATCH_LINES } from "../src/diag/ingest.ts";
import {
  addMember,
  as,
  type Client,
  call,
  client,
  createTenant,
  type Harness,
  type Json,
  startHarness,
  type Tenant,
} from "./support.ts";

// Slice 4: device diagnostics upload and the "Report a problem" intake
// (docs/spec/logging-security.md §26; diagnostic tests D1, D5–D10, D16, D22).

let h: Harness;
let T: Tenant;
let B: Tenant;
let phone: Client; // owner's Android phone
let phone2: Client; // second device of the same account
let other: Client; // another account
const today = () => businessDateIST(new Date());

beforeAll(async () => {
  h = await startHarness();
  T = await createTenant(h, "Diag Co", "+919800000601", "G1");
  B = await createTenant(h, "Other Diag Co", "+919800000699", "G9");
  await addMember(h, T, { phone: "+919800000602", role: "operator", plantIds: [T.plantId], historyDays: 2 });
  phone = await client(h, T.ownerPhone, "android");
  phone2 = await client(h, "+919800000602", "android");
  other = await client(h, B.ownerPhone, "android");
});
afterAll(async () => h.close());

let seq = 0;
const line = (over: Json = {}): Json => ({
  lvl: "info",
  evt: "nav.screen",
  device_seq: ++seq,
  device_at: new Date().toISOString(),
  data: { screen: "trip.new" },
  ...over,
});
const upload = (c: Client, lines: Json[], q = "") => call(h, c, "POST", `/v1/diag/batch${q}`, { lines });
const raw = (c: Client, body: string | Buffer, headers: Json = {}, q = "") =>
  h.app.inject({
    method: "POST",
    url: `/v1/diag/batch${q}`,
    headers: { ...c.headers, "content-type": "application/x-ndjson", ...headers },
    payload: body,
  });
const stored = async (c: Client, where = sql`true`) =>
  (
    await h.admin.db.execute<Json>(
      sql`select * from diag_logs where device_id = ${c.deviceId}::uuid and ${where} order by device_seq`,
    )
  ).rows;
const budgetKey = (c: Client) => `crusherdesk:diag:bytes:${c.deviceId}:${today()}`;

describe("D1 allow-list", () => {
  it("keeps only catalogue keys, drops and counts the rest; names, amounts and phones are never stored", async () => {
    const res = await upload(phone, [
      line({
        data: { screen: "trip.new", party_name: "Patil Builders", amount_paise: 12345, phone: "9876543210" },
      }),
      line({
        evt: "print.result",
        data: { ok: true, code: "ok", bytes: 120, ms: 40, vehicle_reg: "MH12AB1234" },
      }),
      line({ evt: "not.in.catalogue" }),
      line({ lvl: "loud" }),
      line({ data: { screen: "x".repeat(65) } }), // over 64 characters
    ]);
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.dropped).toMatchObject({ invalid: 1, unknown_event: 1 });
    expect(body.dropped_keys).toBeGreaterThanOrEqual(4);
    const rows = await stored(phone, sql`data::text not like '%unrelated%'`);
    const text = JSON.stringify(rows.map((r) => r.data));
    for (const secret of ["Patil", "12345", "9876543210", "MH12AB1234"]) expect(text).not.toContain(secret);
    expect(rows.find((r) => r.evt === "print.result")!.data).toEqual({
      ok: true,
      code: "ok",
      bytes: 120,
      ms: 40,
    });
    expect(rows.every((r) => r.account_id === T.accountId && r.src === "client")).toBe(true);
  });

  it("the account, user and device come from the session, never from the body; a foreign plant is not kept", async () => {
    const res = await upload(phone, [
      line({ account_id: B.accountId, user_id: newId(), device_id: newId(), plant_id: B.plantId }),
      line({ plant_id: T.plantId }),
    ]);
    expect(res.json().accepted).toBe(2);
    const rows = await stored(phone, sql`device_seq >= ${seq - 1}`);
    expect(rows.every((r) => r.account_id === T.accountId && r.user_id === T.ownerUserId)).toBe(true);
    expect(rows.map((r) => r.plant_id).sort()).toEqual([null, T.plantId].sort());
  });
});

describe("D7 idempotent upload", () => {
  it("the same batch sent twice inserts each line once; lines at or below last_seq insert nothing", async () => {
    const batch = [line(), line(), line()];
    const first = (await upload(phone2, batch)).json();
    expect(first).toMatchObject({ accepted: 3, last_seq: batch[2]!.device_seq });
    const again = (await upload(phone2, batch)).json();
    expect(again).toMatchObject({ accepted: 0, dropped: { duplicate: 3 }, last_seq: batch[2]!.device_seq });
    const older = (await upload(phone2, [line({ device_seq: 1 })])).json();
    expect(older.accepted).toBe(0);
    const rows = await stored(
      phone2,
      sql`device_seq in (${batch[0]!.device_seq}, ${batch[1]!.device_seq}, ${batch[2]!.device_seq})`,
    );
    expect(rows).toHaveLength(3);
    const [state] = (
      await h.admin.db.execute<{ last_seq: string }>(
        sql`select last_seq from diag_device_state where device_id = ${phone2.deviceId}::uuid`,
      )
    ).rows;
    expect(Number(state!.last_seq)).toBe(batch[2]!.device_seq);
  });

  it("NDJSON bodies work plain and gzipped; a broken line is counted invalid", async () => {
    const a = line();
    const b = line();
    const text = `${JSON.stringify(a)}\n{not json}\n${JSON.stringify(b)}\n`;
    const plain = await raw(phone, text);
    expect(plain.statusCode).toBe(200);
    expect(plain.json()).toMatchObject({ accepted: 2, dropped: { invalid: 1 } });
    const c = line();
    const gz = await raw(phone, gzipSync(`${JSON.stringify(c)}\n`), { "content-encoding": "gzip" });
    expect(gz.statusCode).toBe(200);
    expect(gz.json().accepted).toBe(1);
    const bad = await raw(phone, Buffer.from("not gzip"), { "content-encoding": "gzip" });
    expect(bad.statusCode).toBe(400);
  });

  it("an empty or oversized batch and a missing body are refused", async () => {
    expect((await upload(phone, [])).statusCode).toBe(200);
    const huge = Array.from({ length: MAX_BATCH_LINES + 1 }, () => line());
    expect((await upload(phone, huge)).statusCode).toBe(400);
    expect((await call(h, phone, "POST", "/v1/diag/batch", {})).statusCode).toBe(400);
  });
});

describe("D5 / D6 partitions", () => {
  it("lines dated 3 days ahead and 40 days back go to today's partition by received_at", async () => {
    const ahead = line({ device_at: new Date(Date.now() + 3 * 86_400_000).toISOString() });
    const back = line({ device_at: new Date(Date.now() - 40 * 86_400_000).toISOString() });
    const before = today();
    const res = await upload(phone, [ahead, back]);
    const after = today();
    expect(res.json().accepted).toBe(2);
    const rows = (
      await h.admin.db.execute<Json>(
        sql`select device_seq, tableoid::regclass::text as part, (received_at at time zone ${BUSINESS_TZ})::date::text as day
            from diag_logs where device_id = ${phone.deviceId}::uuid and device_seq in (${ahead.device_seq}, ${back.device_seq})`,
      )
    ).rows;
    expect(rows).toHaveLength(2);
    for (const row of rows) {
      expect([before, after]).toContain(row.day);
      expect(row.part).toBe(`diag_logs_${row.day.replaceAll("-", "")}`);
    }
  });

  it("D6: every diag_logs partition is UNLOGGED, and today's and tomorrow's exist", async () => {
    const parts = (
      await h.admin.db.execute<{ name: string; persistence: string }>(
        sql`select c.relname as name, c.relpersistence as persistence
            from pg_inherits i join pg_class c on c.oid = i.inhrelid
            where i.inhparent = 'diag_logs'::regclass`,
      )
    ).rows;
    expect(parts.length).toBeGreaterThanOrEqual(2);
    expect(parts.every((p) => p.persistence === "u")).toBe(true);
    const names = parts.map((p) => p.name);
    const date = today();
    expect(names).toContain(`diag_logs_${date.replaceAll("-", "")}`);
    expect(names).toContain(`diag_logs_${addDays(date, 1).replaceAll("-", "")}`);
  });
});

describe("D10 budget", () => {
  it("over 1 MB a day only warn and error are kept; over 2 MB is 429; a case upload still arrives in full", async () => {
    const c = phone2;
    await h.redis.set(budgetKey(c), DIAG_SOFT_BYTES + 1);
    const res = (
      await upload(c, [
        line({ lvl: "debug" }),
        line({ lvl: "info" }),
        line({ lvl: "warn" }),
        line({ lvl: "error" }),
      ])
    ).json();
    expect(res).toMatchObject({ accepted: 2, dropped: { budget: 2 } });

    await h.redis.set(budgetKey(c), DIAG_HARD_BYTES + 1);
    const refused = await upload(c, [line({ lvl: "error" })]);
    expect(refused.statusCode).toBe(429);

    // a case upload is not counted against the day's budget
    const caseId = newId();
    expect(
      (await call(h, c, "POST", "/v1/support/cases", { id: caseId, category: "stuck" })).statusCode,
    ).toBe(201);
    const lines = [line({ lvl: "debug" }), line({ lvl: "info" })];
    const forCase = await upload(c, lines, `?case=${caseId}`);
    expect(forCase.statusCode).toBe(200);
    expect(forCase.json()).toMatchObject({ accepted: 2, last_seq: null });
    await h.redis.del(budgetKey(c));
  });
});

describe("D16 / D14 purged records", () => {
  it("lines naming a purged record are dropped even from a backlog; last_seq still advances", async () => {
    const tripId = newId();
    await h.admin.db.execute(
      sql`insert into tombstones (account_id, entity, entity_id) values (${T.accountId}::uuid, 'trips', ${tripId}::uuid)`,
    );
    const keep = line();
    const gone = line({ entity: "trips", entity_ids: [tripId] });
    const alsoGone = line({ lvl: "error", entity_ids: [tripId, newId()] });
    const res = (await upload(phone, [keep, gone, alsoGone])).json();
    expect(res).toMatchObject({ accepted: 1, dropped: { tombstoned: 2 }, last_seq: alsoGone.device_seq });
    const rows = await stored(phone, sql`entity_ids && ARRAY[${tripId}]::uuid[]`);
    expect(rows).toEqual([]);
    // the replayed backlog is now below last_seq: nothing comes back
    expect((await upload(phone, [gone])).json()).toMatchObject({ accepted: 0 });
  });

  it("a tombstone of another account does not drop our lines", async () => {
    const id = newId();
    await h.admin.db.execute(
      sql`insert into tombstones (account_id, entity, entity_id) values (${B.accountId}::uuid, 'trips', ${id}::uuid)`,
    );
    expect((await upload(phone, [line({ entity_ids: [id] })])).json().accepted).toBe(1);
  });
});

describe("support cases (D8, D9)", () => {
  it("D8: the same case sent twice is one case with one receipt", async () => {
    const id = newId();
    const body = {
      id,
      category: "print",
      note: "slip did not print",
      screen: "trip.print",
      severity: "blocking",
    };
    const a = await call(h, phone, "POST", "/v1/support/cases", body);
    const b = await call(h, phone, "POST", "/v1/support/cases", body);
    expect(a.statusCode).toBe(201);
    expect(b.statusCode).toBe(201);
    expect(b.json().case_no).toBe(a.json().case_no);
    expect(a.json().case_no).toMatch(/^CD-\d{4,}$/);
    expect(a.json()).toMatchObject({ id, status: "open", receipt_key: "support.receipt" });
    const rows = await as(h, T, (tx) =>
      tx.select().from(schema.supportCases).where(eq(schema.supportCases.id, id)),
    );
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      openedBy: T.ownerUserId,
      deviceId: phone.deviceId,
      note: "slip did not print",
    });
  });

  it("D9: the case freezes the device's last 24 hours; later uploads add to it; wiping diag_logs loses nothing", async () => {
    const id = newId();
    await upload(phone, [
      line({ lvl: "warn" }),
      line({
        lvl: "error",
        evt: "infra.http.error",
        data: { route: "/v1/trips", status: 500, code: "internal", error_class: "Error" },
      }),
    ]);
    const opened = (await call(h, phone, "POST", "/v1/support/cases", { id, category: "totals" })).json();
    expect(opened.copied_lines).toBeGreaterThan(0);
    const extra = [line(), line()];
    const first = await upload(phone, extra, `?case=${id}`);
    expect(first.json().accepted).toBe(2);
    const again = await upload(phone, extra, `?case=${id}`);
    expect(again.json().accepted).toBe(0); // unique (case, device, seq): sent twice, kept once

    await h.admin.db.execute(sql`delete from diag_logs where account_id = ${T.accountId}::uuid`);
    const kept = (
      await h.admin.db.execute<{ n: number }>(
        sql`select count(*)::int as n from support_case_logs where case_id = ${id}::uuid`,
      )
    ).rows[0]!.n;
    expect(kept).toBe(opened.copied_lines + 2);
  });

  it("a case id from another account, an unknown case and a foreign plant are refused; another account's id is never revealed", async () => {
    const id = newId();
    await call(h, phone, "POST", "/v1/support/cases", { id, category: "other" });
    expect((await upload(other, [line()], `?case=${id}`)).statusCode).toBe(404);
    expect((await upload(phone, [line()], `?case=${newId()}`)).statusCode).toBe(404);
    expect(
      (
        await call(h, phone, "POST", "/v1/support/cases", {
          id: newId(),
          category: "other",
          plant_id: B.plantId,
        })
      ).statusCode,
    ).toBe(403);
    // the same id sent by another account: it exists but is not theirs
    const clash = await call(h, other, "POST", "/v1/support/cases", { id, category: "other" });
    expect(clash.statusCode).toBe(409);
    expect(clash.body).not.toContain(T.accountId);
  });

  it("the report is for the caller's own words: bad categories and long notes are validation errors", async () => {
    expect(
      (await call(h, phone, "POST", "/v1/support/cases", { id: newId(), category: "weird" })).statusCode,
    ).toBe(400);
    expect(
      (
        await call(h, phone, "POST", "/v1/support/cases", {
          id: newId(),
          category: "other",
          note: "x".repeat(201),
        })
      ).statusCode,
    ).toBe(400);
    const res = await h.app.inject({
      method: "POST",
      url: "/v1/support/cases",
      payload: { id: newId(), category: "other" },
    });
    expect(res.statusCode).toBe(401);
  });
});

describe("D22 access", () => {
  it("app_user cannot read diag_logs; support_reader cannot change them", async () => {
    await expect(as(h, T, (tx) => tx.execute(sql`select 1 from diag_logs limit 1`))).rejects.toThrow();
    for (const stmt of [
      sql`update diag_logs set lvl = 'info' where account_id = ${T.accountId}::uuid`,
      sql`delete from diag_logs where account_id = ${T.accountId}::uuid`,
      sql`delete from support_case_logs where account_id = ${T.accountId}::uuid`,
      sql`update support_cases set note = 'x' where account_id = ${T.accountId}::uuid`,
    ])
      await expect(
        h.admin.db.transaction(async (tx) => {
          await tx.execute(sql`set local role support_reader`);
          await tx.execute(stmt);
        }),
      ).rejects.toThrow();
    // … while reading is what that role is for
    await h.admin.db.transaction(async (tx) => {
      await tx.execute(sql`set local role support_reader`);
      await tx.execute(sql`select count(*) from diag_logs`);
    });
    const unauth = await h.app.inject({ method: "POST", url: "/v1/diag/batch", payload: { lines: [] } });
    expect(unauth.statusCode).toBe(401);
  });
});
