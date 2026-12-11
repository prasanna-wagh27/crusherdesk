import { DatabaseSync } from "node:sqlite";
import { getTableColumns } from "drizzle-orm";
import { afterEach, expect, it } from "vitest";
import {
  entityId,
  initialMigration,
  isEntity,
  LocalDatabase,
  type SQLiteConnection,
  type SqlValue,
  syncedTables,
} from "../src/index.ts";
import { openMemory } from "./sqlite.ts";

const fixtures: DatabaseSync[] = [];
afterEach(() => {
  for (const db of fixtures.splice(0)) db.close();
});
const fixture = () => {
  const memory = openMemory();
  fixtures.push(memory.raw);
  return memory;
};

it("migrates all pull tables once and keeps schema column names in sync", () => {
  const { raw, connection, db } = fixture();
  for (const [name, table] of Object.entries(syncedTables)) {
    expect(db.all<{ name: string }>(`PRAGMA table_info(${name})`).map((c) => c.name)).toEqual(
      Object.values(getTableColumns(table)).map((c) => c.name),
    );
  }
  db.setState("cursor", "20");
  expect(new LocalDatabase(connection).state("cursor")).toBe("20");
  raw.exec("PRAGMA user_version = 9");
  expect(() => new LocalDatabase(connection)).toThrow("Unsupported local SQLite version");
});

it("maps SQLite values and clears redacted money on authoritative replacement", () => {
  const { db } = fixture();
  db.replace("trips", { id: "trip", totalPaise: 2500, freightBilled: true });
  expect(db.row("trips", "trip")).toMatchObject({ totalPaise: 2500, freightBilled: true });
  db.replace("trips", { id: "trip", freight_billed: false });
  expect(db.row("trips", "trip")).toMatchObject({ totalPaise: null, freightBilled: false });
  db.replace("memberships", { id: "member", plantIds: ["a", "b"], permissions: { "trip.edit": true } });
  expect(db.row("memberships", "member")).toMatchObject({
    plantIds: ["a", "b"],
    permissions: { "trip.edit": true },
  });
  expect(entityId("plant_settings", { plant_id: "a" })).toBe("a");
  expect(db.row("plant_settings", "missing")).toBeUndefined();
  expect(isEntity("toString")).toBe(false);
  expect(() => db.replace("trips", { totalPaise: 1 })).toThrow("Missing primary key");
  expect(() => db.replace("trips", { id: "trip", totalPaise: 1.5 })).toThrow("Invalid integer");
});

it("rolls back all work when a write fails", () => {
  const { db } = fixture();
  expect(() =>
    db.transaction(() => {
      db.setState("cursor", "25");
      db.replace("trips", { id: "trip" });
      db.run("INSERT INTO outbox (entity) VALUES ('trips')");
    }),
  ).toThrow();
  expect(db.state("cursor")).toBeUndefined();
  expect(db.row("trips", "trip")).toBeUndefined();
});

it("upgrades a v1 install in place with the boulder intake columns and keeps its rows", () => {
  const raw = new DatabaseSync(":memory:");
  fixtures.push(raw);
  raw.exec(`${initialMigration}\nPRAGMA user_version = 1;`);
  raw.exec("INSERT INTO boulder_entries (id, billing, tons_milli) VALUES ('b1', 'per_trip', 9000)");
  const connection: SQLiteConnection = {
    execSync: (sql) => raw.exec(sql),
    runSync: (sql, ...params) => raw.prepare(sql).run(...params),
    getAllSync: <Row>(sql: string, ...params: SqlValue[]) => raw.prepare(sql).all(...params) as Row[],
  };
  const db = new LocalDatabase(connection);
  expect(raw.prepare("PRAGMA user_version").get()).toMatchObject({ user_version: 2 });
  expect(db.row("boulder_entries", "b1")).toMatchObject({
    billing: "per_trip",
    tonsMilli: 9000,
    entryNo: null,
    paidNowPaise: null,
  });
  db.replace("boulder_rates", { id: "r1", supplierId: "s1", billing: "per_ton", ratePaise: 85000 });
  expect(db.row("boulder_rates", "r1")).toMatchObject({ ratePaise: 85000 });
  for (const t of ["boulder_entries", "boulder_rates", "payments", "challan_series", "plant_settings"]) {
    const cols = db.all<{ name: string }>(`PRAGMA table_info(${t})`).map((c) => c.name);
    expect(cols).toEqual(
      Object.values(getTableColumns(syncedTables[t as keyof typeof syncedTables])).map((c) => c.name),
    );
  }
});
