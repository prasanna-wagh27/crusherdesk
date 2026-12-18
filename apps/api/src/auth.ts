import type { Db } from "@crusherdesk/db";
import { schema } from "@crusherdesk/db";
import { type BetterAuthPlugin, betterAuth } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { APIError, createAuthEndpoint } from "better-auth/api";
import { setSessionCookie } from "better-auth/cookies";
import { bearer, phoneNumber, twoFactor } from "better-auth/plugins";
import { z } from "zod";

/** Normalized Indian mobile numbers, as stored on parties and users (Tech Doc §6). */
export const PHONE_E164_IN = /^\+91\d{10}$/;

export interface AuthConfig {
  db: Db;
  baseURL: string;
  secret: string;
  trustedOrigins: string[];
  production: boolean;
}

/** Path of the server-only OTP sign-in; never on the HTTP router (POST /v1/auth/otp/verify calls it). */
export const OTP_SIGN_IN_PATH = "/sign-in/phone-otp";

/**
 * Sign-in after POST /v1/auth/otp/verify has checked the code with the OTP rail. Server-only
 * (`SERVER_ONLY`): reachable through `auth.api` alone, so a phone number without a verified code
 * can never open a session. The session is the one password sign-in makes (cookie, bearer token),
 * marked `login_method = otp`. The two-factor plugin's own sign-in hook runs on it too, so an owner
 * with an authenticator app still answers `twoFactorRedirect` and finishes with verify-totp.
 */
function otpSignIn(tf: ReturnType<typeof twoFactor>) {
  const twoFactorHook = tf.hooks.after[0]!;
  return {
    id: "otp-sign-in",
    endpoints: {
      signInPhoneOtp: createAuthEndpoint(
        OTP_SIGN_IN_PATH,
        {
          method: "POST",
          body: z.object({ phoneNumber: z.string().regex(PHONE_E164_IN) }),
          metadata: { SERVER_ONLY: true },
        },
        async (ctx) => {
          const user = await ctx.context.adapter.findOne<{ id: string; name: string; phoneNumber: string }>({
            model: "user",
            where: [{ field: "phoneNumber", value: ctx.body.phoneNumber }],
          });
          if (!user) throw new APIError("UNAUTHORIZED", { message: "not_registered" });
          const session = await ctx.context.internalAdapter.createSession(user.id, false, {
            loginMethod: "otp",
          });
          if (!session) throw new APIError("INTERNAL_SERVER_ERROR", { message: "session_failed" });
          await setSessionCookie(ctx, { session, user: user as never });
          return ctx.json({
            token: session.token,
            user: { id: user.id, name: user.name, phoneNumber: user.phoneNumber },
          });
        },
      ),
    },
    hooks: { after: [{ matcher: (c) => c.path === OTP_SIGN_IN_PATH, handler: twoFactorHook.handler }] },
  } satisfies BetterAuthPlugin;
}

/**
 * Better Auth (Tech Doc §14, PRD FR-H5): phone number or email + password, owner TOTP,
 * bearer tokens for the mobile app. Accounts and members are created by Outgrid and by
 * owners, never by public sign-up. Better Auth's own SMS OTP routes stay off: Login with OTP
 * runs on our WhatsApp / MiniMoth rail (otp/routes.ts) and ends in `otpSignIn` below.
 */
export function createAuth(cfg: AuthConfig) {
  const tf = twoFactor({ issuer: "CrusherDesk" });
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
      tf,
      // After the two-factor plugin, before bearer: the same hook order as password sign-in.
      otpSignIn(tf),
      bearer(),
    ],
    // Spec logging-security "Session length": 30 days sliding for the app (bearer token), refreshed once a
    // day of use. Browser sessions are cut at 12 h by loadMember (member.ts).
    session: {
      expiresIn: 30 * 24 * 60 * 60,
      updateAge: 24 * 60 * 60,
      additionalFields: { loginMethod: { type: "string", required: false, input: false } },
    },
    // Explicit, so tests run the same Origin/CSRF check as production (Better Auth skips it under NODE_ENV=test).
    advanced: { useSecureCookies: cfg.production, disableOriginCheck: false },
  });
}

export type Auth = ReturnType<typeof createAuth>;

/** Phone-only users still need a unique email in Better Auth; .invalid never resolves (RFC 2606). */
export function placeholderEmailForPhone(phoneE164: string): string {
  return `${phoneE164.replace(/\D/g, "")}@phone.invalid`;
}
