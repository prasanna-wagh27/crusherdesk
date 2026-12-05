/**
 * Turns the NOLOGIN roles created by the migrations into login roles with passwords
 * from the environment (Coolify secrets in staging/production, .env locally).
 * Re-run to rotate a password. Roles without a password variable are left unchanged.
 */
import pg from "pg";

const ROLE_ENV = {
  app_user: "APP_DB_PASSWORD",
  diag_writer: "DIAG_DB_PASSWORD",
  support_reader: "SUPPORT_DB_PASSWORD",
} as const;

export async function bootstrapRoles(
  connectionString: string,
  env: Record<string, string | undefined>,
): Promise<string[]> {
  const client = new pg.Client({ connectionString, application_name: "crusherdesk-roles" });
  await client.connect();
  const done: string[] = [];
  try {
    for (const [role, key] of Object.entries(ROLE_ENV)) {
      const password = env[key];
      if (!password) continue;
      if (password.length < 16) throw new Error(`${key} must be at least 16 characters`);
      await client.query(`ALTER ROLE ${role} WITH LOGIN PASSWORD ${client.escapeLiteral(password)}`);
      done.push(role);
    }
  } finally {
    await client.end();
  }
  return done;
}

if (import.meta.main) {
  const url = process.env.DATABASE_ADMIN_URL;
  if (!url) {
    console.error("DATABASE_ADMIN_URL is required");
    process.exit(1);
  }
  const roles = await bootstrapRoles(url, process.env);
  console.log(roles.length ? `login enabled: ${roles.join(", ")}` : "no role passwords set; nothing changed");
}
