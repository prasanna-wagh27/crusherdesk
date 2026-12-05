import { createHmac, timingSafeEqual } from "node:crypto";

/** Upload tokens live 5 minutes, download links 10 (logging-security.md §22). */
export const UPLOAD_TOKEN_TTL_S = 5 * 60;
export const DOWNLOAD_TOKEN_TTL_S = 10 * 60;

export type TokenPurpose = "upload" | "download";

export interface TokenClaims {
  purpose: TokenPurpose;
  attachmentId: string;
  accountId: string;
  userId: string;
}

/** Key for file tokens, derived so the session secret itself never signs anything else. */
export function fileTokenKey(secret: string): Buffer {
  return createHmac("sha256", secret).update("crusherdesk:file-token:v1").digest();
}

const b64 = (b: Buffer | string) => Buffer.from(b).toString("base64url");

/** `<claims>.<signature>`; claims carry ids and an expiry only. */
export function signFileToken(key: Buffer, claims: TokenClaims, ttlS: number, now = Date.now()): string {
  const body = b64(
    JSON.stringify({
      p: claims.purpose,
      a: claims.attachmentId,
      c: claims.accountId,
      u: claims.userId,
      e: Math.floor(now / 1000) + ttlS,
    }),
  );
  return `${body}.${b64(createHmac("sha256", key).update(body).digest())}`;
}

/** The claims of a valid, unexpired token, or null for anything else (never throws). */
export function verifyFileToken(key: Buffer, token: string, now = Date.now()): TokenClaims | null {
  const [body, sig, extra] = token.split(".");
  if (!body || !sig || extra !== undefined) return null;
  const want = createHmac("sha256", key).update(body).digest();
  const got = Buffer.from(sig, "base64url");
  if (got.length !== want.length || !timingSafeEqual(got, want)) return null;
  try {
    const c = JSON.parse(Buffer.from(body, "base64url").toString("utf8")) as {
      p?: unknown;
      a?: unknown;
      c?: unknown;
      u?: unknown;
      e?: unknown;
    };
    if (
      (c.p !== "upload" && c.p !== "download") ||
      typeof c.a !== "string" ||
      typeof c.c !== "string" ||
      typeof c.u !== "string" ||
      typeof c.e !== "number" ||
      c.e < Math.floor(now / 1000)
    )
      return null;
    return { purpose: c.p, attachmentId: c.a, accountId: c.c, userId: c.u };
  } catch {
    return null;
  }
}
