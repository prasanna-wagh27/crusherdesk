/**
 * Applies migrations as the database owner (DATABASE_ADMIN_URL). The app itself never
 * connects with these credentials (Tech Doc §22: apps hold only app_user access).
 */
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import pg from "pg";

export async function runMigrations(connectionString: string): Promise<void> {
  const client = new pg.Client({ connectionString, application_name: "crusherdesk-migrate" });
  await client.connect();
  try {
    await migrate(drizzle({ client }), {
      migrationsFolder: new URL("../../migrations", import.meta.url).pathname,
    });
  } finally {
    await client.end();
  }
}

if (import.meta.main) {
  const url = process.env.DATABASE_ADMIN_URL;
  if (!url) {
    console.error("DATABASE_ADMIN_URL is required");
    process.exit(1);
  }
  await runMigrations(url);
  console.log("migrations applied");
}
