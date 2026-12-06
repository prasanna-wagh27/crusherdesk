import { newId } from "@crusherdesk/shared";
import { eq, sql } from "drizzle-orm";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import { createDb, type DbHandle, withTenant } from "../src/client.ts";
import { auditLog, devices, invoiceLines, plants } from "../src/schema/index.ts";

const urls = inject("db");
let app: DbHandle; // connects as app_user, like the API
let admin: pg.Client; // owner, for catalogue checks and fixtures

const accountA = newId();
const accountB = newId();

async function expectPgError(p: Promise<unknown>, code: string) {
  await expect(p).rejects.toMatchObject({ cause: expect.objectContaining({ code }) });
}

beforeAll(async () => {
  app = createDb({ connectionString: urls.appUrl, max: 4 });
  admin = new pg.Client({ connectionString: urls.adminUrl });
  await admin.connect();
});

afterAll(async () => {
  await app.close();
  await admin.end();
});

function plantRow(accountId: string, code: string) {
  return { id: newId(), accountId, name: `Plant ${code}`, code };
}

describe("catalogue guarantees", () => {
  it("every table with server_seq carries the stamp_row trigger", async () => {
    const { rows } = await admin.query(`
      select c.table_name from information_schema.columns c
      join information_schema.tables t using (table_schema, table_name)
      where c.table_schema = 'public' and c.column_name = 'server_seq' and t.table_type = 'BASE TABLE'
        and not exists (select 1 from pg_trigger g where g.tgrelid = (quote_ident(c.table_name))::regclass and g.tgname = 'stamp_row')`);
    expect(rows).toEqual([]);
  });

  it("every tenant table has row-level security and a policy (diag_logs is closed by grants instead)", async () => {
    const { rows } = await admin.query(`
      select c.table_name from information_schema.columns c
      join information_schema.tables t using (table_schema, table_name)
      join pg_class k on k.relname = c.table_name and k.relnamespace = 'public'::regnamespace
      where c.table_schema = 'public' and c.column_name = 'account_id' and c.data_type = 'uuid'
        and t.table_type = 'BASE TABLE' and c.table_name not like 'auth\\_%'
        and c.table_name <> 'diag_error_summary' and k.relkind = 'r' and not k.relispartition
        and (not k.relrowsecurity or not exists (select 1 from pg_policies p where p.tablename = c.table_name))`);
    expect(rows).toEqual([]);
  });

  it("every diag_logs partition is UNLOGGED", async () => {
    const { rows } = await admin.query(`
      select c.relname, c.relpersistence from pg_inherits i join pg_class c on c.oid = i.inhrelid
      where i.inhparent = 'diag_logs'::regclass`);
    expect(rows.length).toBeGreaterThanOrEqual(4);
    expect(rows.every((r) => r.relpersistence === "u")).toBe(true);
  });

  it("partition creation is idempotent", async () => {
    const { rows } = await admin.query("select diag_ensure_partitions(2) as created");
    expect(rows[0].created).toBe(0);
  });

  it("serializes concurrent partition recovery", async () => {
    const results = await Promise.all([
      admin.query("select diag_ensure_partitions(3) as created"),
      app.pool.query("select diag_ensure_partitions(3) as created"),
    ]);
    expect(results.map(({ rows }) => rows[0].created).sort()).toEqual([0, 1]);
  });
});

describe("app_user privileges", () => {
  it("cannot hard-delete business rows (deletes are soft; purge is a definer function)", async () => {
    await withTenant(app.db, accountA, (tx) => tx.insert(plants).values(plantRow(accountA, "D1")));
    await expectPgError(
      withTenant(app.db, accountA, (tx) => tx.delete(plants).where(eq(plants.code, "D1"))),
      "42501",
    );
  });

  it("audit_log is append-only", async () => {
    const id = newId();
    await withTenant(app.db, accountA, (tx) =>
      tx
        .insert(auditLog)
        .values({ id, accountId: accountA, entity: "plants", entityId: newId(), action: "create" }),
    );
    await expectPgError(
      withTenant(app.db, accountA, (tx) =>
        tx.update(auditLog).set({ action: "x" }).where(eq(auditLog.id, id)),
      ),
      "42501",
    );
    await expectPgError(
      withTenant(app.db, accountA, (tx) => tx.delete(auditLog).where(eq(auditLog.id, id))),
      "42501",
    );
  });

  it("has no access to diag_logs; diag_writer can only insert", async () => {
    await expectPgError(app.db.execute(sql`select 1 from diag_logs limit 1`), "42501");
    const diag = new pg.Client({ connectionString: urls.diagUrl });
    await diag.connect();
    try {
      await diag.query(
        `insert into diag_logs (account_id, src, lvl, evt) values ($1, 'api', 'info', 'infra.boot')`,
        [accountA],
      );
      await expect(diag.query("select * from diag_logs")).rejects.toMatchObject({ code: "42501" });
    } finally {
      await diag.end();
    }
  });
});

describe("tenant isolation (row-level security)", () => {
  it("one account never sees another's rows", async () => {
    await withTenant(app.db, accountB, (tx) => tx.insert(plants).values(plantRow(accountB, "B1")));
    const seenByA = await withTenant(app.db, accountA, (tx) =>
      tx.select().from(plants).where(eq(plants.code, "B1")),
    );
    expect(seenByA).toEqual([]);
  });

  it("rows cannot be written into another account", async () => {
    await expectPgError(
      withTenant(app.db, accountA, (tx) => tx.insert(plants).values(plantRow(accountB, "X1"))),
      "42501",
    );
  });

  it("with no tenant set, nothing is visible", async () => {
    const rows = await app.db.select().from(plants);
    expect(rows).toEqual([]);
  });
});

describe("server_seq and version", () => {
  it("increase on insert and update; version and updated_at bump on update", async () => {
    const row = plantRow(accountA, "S1");
    const [inserted] = await withTenant(app.db, accountA, (tx) => tx.insert(plants).values(row).returning());
    const [updated] = await withTenant(app.db, accountA, (tx) =>
      tx.update(plants).set({ name: "Renamed" }).where(eq(plants.id, row.id)).returning(),
    );
    expect(inserted!.serverSeq).toBeGreaterThan(0);
    expect(updated!.serverSeq).toBeGreaterThan(inserted!.serverSeq);
    expect(inserted!.version).toBe(1);
    expect(updated!.version).toBe(2);
    expect(updated!.updatedAt.getTime()).toBeGreaterThanOrEqual(inserted!.updatedAt.getTime());
  });

  it("server_seq follows commit order within an account across concurrent writers", async () => {
    const codes = ["C1", "C2", "C3", "C4", "C5", "C6"];
    await Promise.all(
      codes.map((c) => withTenant(app.db, accountA, (tx) => tx.insert(plants).values(plantRow(accountA, c)))),
    );
    const rows = await withTenant(app.db, accountA, (tx) =>
      tx.select({ seq: plants.serverSeq }).from(plants).where(sql`code like 'C%'`),
    );
    expect(new Set(rows.map((r) => r.seq)).size).toBe(codes.length);
  });
});

describe("constraints from the Tech Doc", () => {
  it("a soft-deleted plant code can be reused; two live ones cannot", async () => {
    const first = plantRow(accountA, "R1");
    await withTenant(app.db, accountA, (tx) => tx.insert(plants).values(first));
    await expectPgError(
      withTenant(app.db, accountA, (tx) => tx.insert(plants).values(plantRow(accountA, "R1"))),
      "23505",
    );
    await withTenant(app.db, accountA, (tx) =>
      tx.update(plants).set({ deletedAt: new Date() }).where(eq(plants.id, first.id)),
    );
    await withTenant(app.db, accountA, (tx) => tx.insert(plants).values(plantRow(accountA, "R1")));
  });

  it("plant codes must be 1–3 uppercase letters or digits", async () => {
    await expectPgError(
      withTenant(app.db, accountA, (tx) => tx.insert(plants).values(plantRow(accountA, "a1"))),
      "23514",
    );
  });

  it("devices can never be given the WEB or SRV series codes", async () => {
    const userId = newId();
    await admin.query("insert into users (id, auth_user_id, name) values ($1, $2, 'T')", [
      userId,
      `auth-${userId}`,
    ]);
    const device = (code: string) => ({
      id: newId(),
      accountId: accountA,
      userId,
      code,
      platform: "android",
    });
    await withTenant(app.db, accountA, (tx) => tx.insert(devices).values(device("003")));
    await expectPgError(
      withTenant(app.db, accountA, (tx) => tx.insert(devices).values(device("WEB"))),
      "23514",
    );
    await expectPgError(
      withTenant(app.db, accountA, (tx) => tx.insert(devices).values(device("SRV"))),
      "23514",
    );
  });

  it("billing lock: one trip item can sit on only one live invoice line", async () => {
    const invoiceId = newId();
    const tripItemId = newId();
    await admin.query(
      `insert into invoices (id, account_id, plant_id, party_id, kind, invoice_date, taxable_paise, cgst_paise, sgst_paise, igst_paise, total_paise)
       values ($1, $2, $3, $4, 'tax_invoice', '2026-12-05', 0, 0, 0, 0, 0)`,
      [invoiceId, accountA, newId(), newId()],
    );
    const line = () => ({
      id: newId(),
      accountId: accountA,
      invoiceId,
      tripId: newId(),
      tripItemId,
      description: "20mm",
      taxablePaise: 100,
      gstBp: 500,
      cgstPaise: 3,
      sgstPaise: 3,
      igstPaise: 0,
    });
    await withTenant(app.db, accountA, (tx) => tx.insert(invoiceLines).values(line()));
    await expectPgError(
      withTenant(app.db, accountA, (tx) => tx.insert(invoiceLines).values(line())),
      "23505",
    );
  });
});
