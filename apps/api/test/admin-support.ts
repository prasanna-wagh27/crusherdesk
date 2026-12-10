import { newId } from "@crusherdesk/shared";
import type { LightMyRequestResponse } from "fastify";
import { expect } from "vitest";
import { seedSuperAdmin } from "../src/admin/seed-super-admin.ts";
import { sealKey, totpAt, totpStep } from "../src/super-admin/crypto.ts";
import type { SuperAdminRole } from "../src/super-admin/session.ts";
import type { Harness, Json } from "./support.ts";

// Super-admin sessions for the console tests: seeded admins, password + TOTP login, cookie calls.

const SECRET = "test-secret-test-secret-test-secret-0003"; // support.ts BETTER_AUTH_SECRET
export const ADMIN_PASSWORD = "outgrid-admin-password-1";

export interface Admin {
  id: string;
  email: string;
  secret: string;
  cookie: string;
}

export function adminKit(h: Harness) {
  /** A TOTP code for an unburnt step (the replay guard burns each step once per admin). */
  async function code(a: Admin): Promise<string> {
    const keys = await h.redis.keys(`crusherdesk:sa:2fa:used:${a.id}:*`);
    if (keys.length) await h.redis.del(...keys);
    return totpAt(a.secret, totpStep());
  }

  async function makeAdmin(role: SuperAdminRole): Promise<Admin> {
    const email = `${role}-${newId().slice(-12)}@outgrid.test`;
    const r = await seedSuperAdmin(h.dbh.db, sealKey(SECRET), {
      email,
      name: role,
      password: ADMIN_PASSWORD,
      role,
    });
    if (!r.created) throw new Error("seed");
    const a: Admin = { id: r.id, email, secret: new URL(r.otpauth).searchParams.get("secret")!, cookie: "" };
    const start = await h.app.inject({
      method: "POST",
      url: "/v1/super-admin/auth/login",
      payload: { email, password: ADMIN_PASSWORD },
    });
    expect(start.statusCode, start.body).toBe(200);
    const verify = await h.app.inject({
      method: "POST",
      url: "/v1/super-admin/auth/verify-totp",
      payload: { challenge: start.json().challenge, code: await code(a) },
    });
    expect(verify.statusCode, verify.body).toBe(200);
    a.cookie = String(verify.headers["set-cookie"]).split(";")[0]!;
    return a;
  }

  /** Console call; /accounts/:id/* carries X-Target-Account-Id unless the test overrides it. */
  function sa(
    a: Admin | null,
    method: "GET" | "POST" | "PUT" | "PATCH",
    url: string,
    payload?: unknown,
    headers: Json = {},
  ): Promise<LightMyRequestResponse> {
    const target = /^\/accounts\/([0-9a-f-]{36})(?:\/|$)/.exec(url)?.[1];
    return h.app.inject({
      method,
      url: `/v1/super-admin${url}`,
      headers: {
        ...(a ? { cookie: a.cookie } : {}),
        ...(target ? { "x-target-account-id": target } : {}),
        ...headers,
      },
      ...(payload === undefined ? {} : { payload: payload as object }),
    });
  }

  return { code, makeAdmin, sa };
}
