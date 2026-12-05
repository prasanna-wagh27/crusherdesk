import { DatabaseSync } from "node:sqlite";
import { LocalDatabase, type SQLiteConnection, type SqlValue } from "../src/index.ts";

export function openMemory(file = ":memory:") {
  const raw = new DatabaseSync(file);
  const connection: SQLiteConnection = {
    execSync: (sql) => raw.exec(sql),
    runSync: (sql, ...params) => raw.prepare(sql).run(...params),
    getAllSync: <Row>(sql: string, ...params: SqlValue[]) => raw.prepare(sql).all(...params) as Row[],
  };
  return { raw, connection, db: new LocalDatabase(connection) };
}
