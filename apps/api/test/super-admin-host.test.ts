import { describe, expect, it } from "vitest";
import { loadEnv } from "../src/env.ts";
import { startHarness } from "./support.ts";

// SUPER_ADMIN_HOSTS keeps the console API off the public tenant host (Cloudflare Access sits only
// in front of the console's own host).

async function status(hosts: string | undefined, host: string) {
  const h = await startHarness({ env: hosts === undefined ? {} : { SUPER_ADMIN_HOSTS: hosts } });
  try {
    const res = await h.app.inject({ method: "GET", url: "/v1/super-admin/auth/me", headers: { host } });
    return res.statusCode;
  } finally {
    await h.close();
  }
}

describe("SUPER_ADMIN_HOSTS", () => {
  it("parses a comma list and defaults to every host", () => {
    const base = {
      DATABASE_URL: "postgres://u:p@localhost/db",
      VALKEY_URL: "redis://localhost:6379",
      PUBLIC_API_URL: "http://localhost:3000",
      BETTER_AUTH_SECRET: "test-secret-test-secret-test-secret-0009",
    };
    expect(loadEnv(base).SUPER_ADMIN_HOSTS).toEqual([]);
    expect(
      loadEnv({ ...base, SUPER_ADMIN_HOSTS: " admin.example.in , ops.example.in" }).SUPER_ADMIN_HOSTS,
    ).toEqual(["admin.example.in", "ops.example.in"]);
  });

  it("answers on every host when unset", async () => {
    expect(await status(undefined, "api.example.in")).not.toBe(404);
  });

  it("is 404 on another host and answers on a listed one (any case, with a port)", async () => {
    expect(await status("admin.example.in", "api.example.in")).toBe(404);
    expect(await status("admin.example.in", "Admin.Example.in:443")).not.toBe(404);
  });
});
