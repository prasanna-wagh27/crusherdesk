import type { Db } from "@crusherdesk/db";
import { schema } from "@crusherdesk/db";
import { betterAuth } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { APIError } from "better-auth/api";
import { bearer, phoneNumber, twoFactor } from "better-auth/plugins";

/** Normalized Indian mobile numbers, as stored on parties and users (Tech Doc §6). */
export const PHONE_E164_IN = /^\+91\d{10}$/;

export interface AuthConfig {
  db: Db;
  baseURL: string;
  secret: string;
  trustedOrigins: string[];
  production: boolean;
}

/**
 * Better Auth (Tech Doc §14, PRD FR-H5): phone number or email + password, owner TOTP,
 * bearer tokens for the mobile app. Accounts and members are created by Outgrid and by
 * owners, never by public sign-up, and SMS OTP waits for DLT registration (Phase 1.5),
 * so those routes are switched off.
 */
export function createAuth(cfg: AuthConfig) {
  return betterAuth({
    appName: "CrusherDesk",
    baseURL: cfg.baseURL,
    basePath: "/v1/auth",
    secret: cfg.secret,
    trustedOrigins: cfg.trustedOrigins,
    telemetry: { enabled: false },
    database: drizzleAdapter(cfg.db, { provider: "pg", schema: schema.betterAuthSchema }),
    emailAndPassword: {
      enabled: true,
      disableSignUp: true,
      // Operators may use 6-digit passwords; owners, partners and accountants need 8+,
      // which member creation enforces per role (Tech Doc §14).
      minPasswordLength: 6,
      maxPasswordLength: 128,
    },
    disabledPaths: [
      "/sign-up/email",
      "/phone-number/send-otp",
      "/phone-number/verify",
      "/phone-number/request-password-reset",
      "/phone-number/reset-password",
    ],
    plugins: [
      phoneNumber({
        phoneNumberValidator: (n) => PHONE_E164_IN.test(n),
        sendOTP: () => {
          throw new APIError("NOT_IMPLEMENTED", { message: "SMS OTP is Phase 1.5" });
        },
      }),
      twoFactor({ issuer: "CrusherDesk" }),
      bearer(),
    ],
    advanced: { useSecureCookies: cfg.production },
  });
}

export type Auth = ReturnType<typeof createAuth>;

/** Phone-only users still need a unique email in Better Auth; .invalid never resolves (RFC 2606). */
export function placeholderEmailForPhone(phoneE164: string): string {
  return `${phoneE164.replace(/\D/g, "")}@phone.invalid`;
}
