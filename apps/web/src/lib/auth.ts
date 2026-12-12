import { type ApiClient, ApiError } from "@crusherdesk/api-client";
import { type Identity, identityFromMe } from "./identity.ts";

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

/** Login with OTP, step 1: the code goes to the member's mobile (WhatsApp or MiniMoth rail). */
export async function sendLoginOtp(api: ApiClient, phoneE164: string): Promise<{ resendIn: number }> {
  const body = await jsonOf(await api.auth("otp/send", "POST", { phone: phoneE164 }));
  return { resendIn: typeof body?.resend_in === "number" ? body.resend_in : 60 };
}

/** Login with OTP, step 2: the same session as a password login; "totp" when an authenticator app is on. */
export async function verifyLoginOtp(api: ApiClient, phoneE164: string, code: string): Promise<SignInResult> {
  const body = await jsonOf(await api.auth("otp/verify", "POST", { phone: phoneE164, code }));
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
const deviceKey = (userId: string, company?: string | null) =>
  company ? `crusherdesk.device.${userId}.${company}` : `crusherdesk.device.${userId}`;
export const storedDevice = (userId: string, company?: string | null) =>
  localStorage.getItem(deviceKey(userId, company));
export const forgetDevice = (userId: string, company?: string | null) =>
  localStorage.removeItem(deviceKey(userId, company));

/** The company this login last chose, when one login belongs to several (company code selector). */
const companyKey = (userId: string) => `crusherdesk.company.${userId}`;
export const storedCompany = (userId: string) => localStorage.getItem(companyKey(userId));
export const rememberCompany = (userId: string, code: string) =>
  localStorage.setItem(companyKey(userId), code);
export const forgetCompany = (userId: string) => localStorage.removeItem(companyKey(userId));

export async function ensureDevice(api: ApiClient, userId: string, company?: string | null): Promise<string> {
  const known = storedDevice(userId, company);
  if (known) return known;
  const { id } = await api.registerDevice({ platform: "web", app_version: "web" });
  localStorage.setItem(deviceKey(userId, company), id);
  return id;
}

/** Mandatory first-login change of a password Outgrid handed over (server clears the flag on success). */
export async function changePassword(api: ApiClient, currentPassword: string, newPassword: string) {
  await api.auth("change-password", "POST", { currentPassword, newPassword, revokeOtherSessions: false });
}

export async function loadIdentity(api: ApiClient): Promise<Identity> {
  return identityFromMe(await api.me());
}
