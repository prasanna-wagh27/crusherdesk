import { createTestDatabase } from "@crusherdesk/db/testing";
import type { TestProject } from "vitest/node";

declare module "vitest" {
  export interface ProvidedContext {
    db: { appUrl: string; diagUrl: string; adminUrl: string };
    valkeyUrl: string;
  }
}

export default async function setup(project: TestProject) {
  const valkeyUrl = process.env.TEST_VALKEY_URL;
  if (!valkeyUrl)
    throw new Error("TEST_VALKEY_URL is not set (see .env.example; `docker compose up -d valkey`)");
  const tdb = await createTestDatabase();
  project.provide("db", { appUrl: tdb.appUrl, diagUrl: tdb.diagUrl, adminUrl: tdb.adminUrl });
  project.provide("valkeyUrl", valkeyUrl);
  return () => tdb.drop();
}
