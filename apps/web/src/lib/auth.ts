import { type ApiClient, ApiError } from "@crusherdesk/api-client";
import { type Identity, IdentityCollector } from "./identity.ts";

/** Indian mobile numbers are stored as +91XXXXXXXXXX (Better Auth phone-number plugin, PHONE_E164_IN). */
export function toPhoneE164(input: string): string | null {
  const digits = input.replace(/[\s\-()]/g, "");
  if (/^\+91\d{10}$/.test(digits)) return digits;
  if (/^91\d{10}$/.test(digits)) return `+${digits}`;
  if (/^0?\d{10}$/.test(digits)) return `+91${digits.slice(-10)}`;
  return null;
}

export interface SessionUser {
  id: string;
  name: string;
  phone: string | null;
}

export type SignInResult = "ok" | "totp";

const jsonOf = async (res: Response): Promise<Record<string, unknown> | null> =>
  (await res.json().catch(() => null)) as Record<string, unknown> | null;

/** Signs in with a phone number or an email. Accounts with an authenticator app answer "totp" and need verifyTotp next. */
export async function signIn(api: ApiClient, id: string, password: string): Promise<SignInResult> {
  const email = id.includes("@");
  const phone = email ? null : toPhoneE164(id);
  if (!email && !phone) throw new ApiError(401, "http_error", "errors.http_error", {}, "", null);
  const res = await api.auth(
    email ? "sign-in/email" : "sign-in/phone-number",
    "POST",
    email ? { email: id.trim(), password } : { phoneNumber: phone, password },
  );
  const body = await jsonOf(res);
  return body?.twoFactorRedirect === true ? "totp" : "ok";
}

export async function verifyTotp(api: ApiClient, code: string): Promise<void> {
  await api.auth("two-factor/verify-totp", "POST", { code });
}

export async function currentUser(api: ApiClient): Promise<SessionUser | null> {
  const body = await jsonOf(await api.auth("get-session"));
  const user = body?.user as Record<string, unknown> | undefined;
  if (!user || typeof user.id !== "string") return null;
  return {
    id: user.id,
    name: typeof user.name === "string" ? user.name : "",
    phone: typeof user.phoneNumber === "string" ? user.phoneNumber : null,
  };
}

export async function signOut(api: ApiClient): Promise<void> {
  await api.auth("sign-out", "POST", {});
}

/** One device row per browser and login (numbering and audit refer to it); the id lives in this browser only. */
const deviceKey = (userId: string) => `crusherdesk.device.${userId}`;
export const storedDevice = (userId: string) => localStorage.getItem(deviceKey(userId));
export const forgetDevice = (userId: string) => localStorage.removeItem(deviceKey(userId));

export async function ensureDevice(api: ApiClient, userId: string): Promise<string> {
  const known = storedDevice(userId);
  if (known) return known;
  const { id } = await api.registerDevice({ platform: "web", app_version: "web" });
  localStorage.setItem(deviceKey(userId), id);
  return id;
}

const MAX_PULL_PAGES = 200;

/** Reads the signed-in member's own membership, plants and plant settings from the sync pull. */
export async function loadIdentity(api: ApiClient, userId: string): Promise<Identity> {
  const collector = new IdentityCollector(userId);
  let cursor = 0;
  for (let page = 0; page < MAX_PULL_PAGES; page++) {
    const res = await api.pull({ cursor, limit: 200 });
    collector.add(res.rows as Record<string, Record<string, unknown>[]>);
    if (collector.complete || !res.has_more) break;
    cursor = res.next_cursor;
  }
  const identity = collector.build();
  if (!identity) throw new ApiError(403, "forbidden", "errors.forbidden", {}, "", null);
  return identity;
}
