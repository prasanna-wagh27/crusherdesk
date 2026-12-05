import type { TestProject } from "vitest/node";
import { createTestDatabase } from "../src/testing.ts";

declare module "vitest" {
  export interface ProvidedContext {
    db: { adminUrl: string; appUrl: string; diagUrl: string };
  }
}

export default async function setup(project: TestProject) {
  const tdb = await createTestDatabase();
  project.provide("db", { adminUrl: tdb.adminUrl, appUrl: tdb.appUrl, diagUrl: tdb.diagUrl });
  return () => tdb.drop();
}
