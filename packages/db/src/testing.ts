/**
 * Test-only helpers: a throwaway database per test run, migrated, with login roles.
 * Needs TEST_DATABASE_ADMIN_URL pointing at a Postgres 16 server as a superuser
 * (docker compose locally, a service container in CI).
 */
import { randomBytes } from "node:crypto";
import pg from "pg";
import { bootstrapRoles } from "./scripts/bootstrap-roles.ts";
import { runMigrations } from "./scripts/migrate.ts";

export interface TestDatabase {
  name: string;
  adminUrl: string;
  appUrl: string;
  diagUrl: string;
  drop: () => Promise<void>;
}

const TEST_APP_PASSWORD = "test_app_password_0001";
const TEST_DIAG_PASSWORD = "test_diag_password_001";

function withDatabase(url: string, database: string, user?: string, password?: string): string {
  const u = new URL(url);
  u.pathname = `/${database}`;
  if (user) u.username = user;
  if (password) u.password = password;
  return u.toString();
}

export async function createTestDatabase(): Promise<TestDatabase> {
  const root = process.env.TEST_DATABASE_ADMIN_URL;
  if (!root) {
    throw new Error("TEST_DATABASE_ADMIN_URL is not set (see .env.example; `docker compose up -d postgres`)");
  }
  const name = `crusherdesk_test_${randomBytes(4).toString("hex")}`;
  const admin = new pg.Client({ connectionString: root });
  await admin.connect();
  const adminUrl = withDatabase(root, name);
  try {
    // Roles are cluster-wide: packages testing in parallel would race to create them.
    await admin.query("SELECT pg_advisory_lock(hashtext('crusherdesk_test_setup'))");
    await admin.query(`CREATE DATABASE ${name}`);
    await runMigrations(adminUrl);
    await bootstrapRoles(adminUrl, {
      APP_DB_PASSWORD: TEST_APP_PASSWORD,
      DIAG_DB_PASSWORD: TEST_DIAG_PASSWORD,
    });
  } finally {
    await admin.end(); // releases the session lock
  }

  return {
    name,
    adminUrl,
    appUrl: withDatabase(root, name, "app_user", TEST_APP_PASSWORD),
    diagUrl: withDatabase(root, name, "diag_writer", TEST_DIAG_PASSWORD),
    drop: async () => {
      const c = new pg.Client({ connectionString: root });
      await c.connect();
      await c.query(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`);
      await c.end();
    },
  };
}
