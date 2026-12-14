import { getTableColumns, getTableName } from "drizzle-orm";
import type { AnySQLiteColumn } from "drizzle-orm/sqlite-core";
import {
  boulderIntakeMigration,
  fuelDieselMigration,
  initialMigration,
  rejectedOpsMigration,
} from "./migration.ts";
import { syncedTables } from "./schema.ts";

export {
  boulderIntakeMigration,
  fuelDieselMigration,
  initialMigration,
  rejectedOpsMigration,
} from "./migration.ts";
export * from "./schema.ts";

export type SqlValue = string | number | null | Uint8Array;
/** Expo SQLite's synchronous interface. Node tests use the same interface with node:sqlite. */
export interface SQLiteConnection {
  execSync(statement: string): void;
  runSync(statement: string, ...params: SqlValue[]): unknown;
  getAllSync<Row>(statement: string, ...params: SqlValue[]): Row[];
}

export type Entity = keyof typeof syncedTables;
export type ClientRow = Record<string, unknown>;
const descriptors = Object.fromEntries(
  Object.entries(syncedTables).map(([entity, table]) => {
    const columns = Object.entries(getTableColumns(table)) as [string, AnySQLiteColumn][];
    const primary = columns.find(([, column]) => column.primary)!;
    return [entity, { columns, primary, table: getTableName(table) }];
  }),
) as Record<
  Entity,
  { columns: [string, AnySQLiteColumn][]; primary: [string, AnySQLiteColumn]; table: string }
>;

export const isEntity = (key: string): key is Entity => Object.hasOwn(descriptors, key);
export const entityId = (entity: Entity, row: ClientRow): string | undefined => {
  const [property, column] = descriptors[entity].primary;
  const value = row[property] ?? row[column.name];
  return typeof value === "string" && value.length > 0 ? value : undefined;
};
const quote = (id: string) => `"${id}"`;

/** One database belongs to one signed-in account and device. Use separate filenames for each scope. */
export class LocalDatabase {
  private readonly connection: SQLiteConnection;

  constructor(connection: SQLiteConnection) {
    this.connection = connection;
    connection.execSync("PRAGMA foreign_keys = ON");
    this.transaction(() => {
      const version = this.one<{ user_version: number }>("PRAGMA user_version")!.user_version;
      // Each install runs the steps after its own version, in order.
      const steps = [initialMigration, boulderIntakeMigration, fuelDieselMigration, rejectedOpsMigration];
      if (version < 0 || version > steps.length || !Number.isInteger(version))
        throw new Error(`Unsupported local SQLite version ${version}`);
      if (version < steps.length)
        connection.execSync(`${steps.slice(version).join("\n")}\nPRAGMA user_version = ${steps.length};`);
    });
  }

  transaction<T>(write: () => T): T {
    this.connection.execSync("BEGIN IMMEDIATE");
    try {
      const result = write();
      this.connection.execSync("COMMIT");
      return result;
    } catch (error) {
      this.connection.execSync("ROLLBACK");
      throw error;
    }
  }

  run(sql: string, ...params: SqlValue[]) {
    return this.connection.runSync(sql, ...params);
  }

  all<Row>(sql: string, ...params: SqlValue[]): Row[] {
    return this.connection.getAllSync<Row>(sql, ...params);
  }

  one<Row>(sql: string, ...params: SqlValue[]): Row | undefined {
    return this.all<Row>(sql, ...params)[0];
  }

  state(key: string) {
    return this.one<{ value: string }>("SELECT value FROM sync_state WHERE key = ?", key)?.value;
  }

  setState(key: string, value: string) {
    this.run(
      "INSERT INTO sync_state VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
      key,
      value,
    );
  }

  /** Authoritative replacement clears columns missing in the server's redacted representation. */
  replace(entity: Entity, row: ClientRow) {
    const { columns, primary, table } = descriptors[entity];
    const id = entityId(entity, row);
    if (!id) throw new TypeError(`Missing primary key for ${entity}`);
    const names = columns.map(([, column]) => quote(column.name));
    const values = columns.map(([key, column]) => {
      const value = row[key] ?? row[column.name];
      if (value === null || value === undefined) return null;
      if (column.dataType === "number" && !Number.isSafeInteger(value))
        throw new TypeError(`Invalid integer ${key}`);
      return column.mapToDriverValue(value) as SqlValue;
    });
    const updates = names
      .filter((name) => name !== quote(primary[1].name))
      .map((name) => `${name} = excluded.${name}`);
    this.run(
      `INSERT INTO ${quote(table)} (${names.join(", ")}) VALUES (${names.map(() => "?").join(", ")})
       ON CONFLICT(${quote(primary[1].name)}) DO UPDATE SET ${updates.join(", ")}`,
      ...values,
    );
  }

  row(entity: Entity, id: string): ClientRow | undefined {
    const { columns, primary, table } = descriptors[entity];
    const row = this.one<Record<string, SqlValue>>(
      `SELECT * FROM ${quote(table)} WHERE ${quote(primary[1].name)} = ?`,
      id,
    );
    if (!row) return undefined;
    return Object.fromEntries(
      columns.map(([key, column]) => {
        const value = row[column.name];
        return [key, value === null ? null : column.mapFromDriverValue(value)];
      }),
    );
  }

  delete(entity: Entity, id: string) {
    const { primary, table } = descriptors[entity];
    this.run(`DELETE FROM ${quote(table)} WHERE ${quote(primary[1].name)} = ?`, id);
  }

  /** Limit the query to declared columns, so unknown references cannot become SQL. */
  rewriteReference(entity: Entity, field: string, from: string, to: string) {
    const { table, columns } = descriptors[entity];
    const column = columns.find(([, candidate]) => candidate.name === field)?.[1];
    if (column)
      this.run(`UPDATE ${quote(table)} SET ${quote(field)} = ? WHERE ${quote(field)} = ?`, to, from);
  }
}
