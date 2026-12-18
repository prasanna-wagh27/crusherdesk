import {
  type ApiClient,
  ApiError,
  companyCodesRequired,
  createApiClient,
  type Me,
  otpErrorKey,
  type RequestOptions,
} from "@crusherdesk/api-client";
import type { Language } from "@crusherdesk/i18n";
import { type LocalDatabase, syncedTables } from "@crusherdesk/local-db";
import { ACTIONS, can, isAssignableDeviceCode } from "@crusherdesk/shared";
import { retireFile, storeNumberBlocks } from "@crusherdesk/sync";
import { installCabinTables } from "./catalog.ts";
import type { Pin, PinHash } from "./pin.ts";

export interface Vault {
  get(key: string): Promise<string | null>;
  set(key: string, value: string): Promise<void>;
  remove(key: string): Promise<void>;
  salt(): string;
  hash: PinHash;
}

export interface DatabasePort {
  open(device: string): { db: LocalDatabase; close: () => void };
  wipe(device: string): Promise<void>;
}

export interface Device {
  id: string;
  code: string;
  userId: string;
  origin: string;
  /** Company code the user chose when their phone belongs to several companies. */
  company?: string;
}
type SessionRecord = { token: string; device: Device };

export interface CabinSession {
  db: LocalDatabase;
  api: ApiClient;
  close: () => void;
  me: Me;
  device: Device;
  vault: Vault;
}
export const PIN_KEY = "cabin.pin";
const LOGIN_KEY = "cabin.login";
const DEVICE_KEY = "cabin.device";
const WIPE_KEY = "cabin.wipe";
const REPLICA = "cabin.identity";
export const LANGUAGE_PENDING = "cabin.pendingLanguage";
export function pendingLanguage(db: LocalDatabase) {
  const value = db.state(LANGUAGE_PENDING);
  return value === "hi" || value === "en" || value === "mr" ? value : undefined;
}
const REPLICA_SCHEMA = "cabin.replicaSchema";
export const VERSION = "0.1.0";
const pinWrites = new WeakMap<Vault, Promise<unknown>>();

/** The login matched several companies: the app shows a chooser, then calls `chooseCompany`. */
export class CompanyRequired extends Error {
  readonly codes: string[];
  constructor(codes: string[]) {
    super("cabin.companyRequired");
    this.codes = codes;
  }
}

export const revoked = (error: unknown) => error instanceof ApiError && error.code === "device_revoked";
export const sessionExpired = (error: unknown) =>
  error instanceof ApiError && error.status === 401 && !revoked(error);

export function replicaScope({ membership: m }: Me) {
  return JSON.stringify([
    m.role,
    m.hideMoney,
    m.historyDays,
    [...m.plantIds].sort(),
    [...m.plantIds].sort().map((id) => ACTIONS.filter((action) => can(m, action, id))),
  ]);
}

export function resetReplica(db: LocalDatabase, identity: Me) {
  const membership = identity.membership;
  db.transaction(() => {
    const files = db.all<{ id: string }>("SELECT attachment_id AS id FROM cached_files");
    for (const { id } of files) retireFile(db, id);
    const pendingPhotos = db.all<{ id: string; plant_id: string; owner_type: string }>(
      "SELECT id, plant_id, owner_type FROM photo_queue",
    );
    for (const photo of pendingPhotos) {
      const action =
        photo.owner_type === "slip"
          ? "trip.sign"
          : photo.owner_type === "expense"
            ? "expense.create"
            : "trip.create";
      if (!membership.plantIds.includes(photo.plant_id) || !can(membership, action, photo.plant_id)) {
        db.run("DELETE FROM cabin_media WHERE attachment = ?", photo.id);
        retireFile(db, photo.id);
      }
    }
    db.run(
      `DELETE FROM cabin_media WHERE state NOT IN ('queued', 'reading')
      OR trip_id IN (SELECT id FROM trips WHERE plant_id NOT IN (SELECT value FROM json_each(?)))`,
      JSON.stringify(membership.plantIds),
    );
    // The server reauthorizes unchanged operation IDs on the next push. Drop old views and
    // receipts so a pending operation cannot display data from the previous membership.
    db.run("UPDATE outbox SET optimistic_row = NULL");
    if (membership.hideMoney) {
      db.run(`UPDATE outbox SET payload = json_remove(payload, '$.discount_paise', '$.freight.rate_paise',
        '$.freight.amount_paise', '$.credit_override')
        WHERE entity = 'trips' AND state = 'pending' AND json_type(payload, '$.items') = 'array'`);
      db.run(`UPDATE outbox SET payload = json_set(payload, '$.items', json((
        SELECT json_group_array(json_remove(item.value, '$.rate_paise')) FROM json_each(outbox.payload, '$.items') item
      ))) WHERE entity = 'trips' AND state = 'pending' AND json_type(payload, '$.items') = 'array'`);
    }
    for (const table of Object.keys(syncedTables)) db.run(`DELETE FROM "${table}"`);
    db.run("DELETE FROM cabin_receipts");
    db.run("DELETE FROM diag_events");
    db.run("DELETE FROM sync_state WHERE key = 'cursor'");
    db.setState(REPLICA, JSON.stringify(identity));
    db.setState(REPLICA_SCHEMA, "2");
  });
}

export function loginPhone(value: string) {
  const stripped = value.trim().replace(/[\s()-]/g, "");
  if (/^\+91\d{10}$/.test(stripped)) return stripped;
  if (/^91\d{10}$/.test(stripped)) return `+${stripped}`;
  if (/^0?\d{10}$/.test(stripped)) return `+91${stripped.slice(-10)}`;
  return null;
}

export function authCredentials(id: string, password: string) {
  if (!/^\d{6}$/.test(password) && (password.length < 8 || password.length > 128))
    throw new Error("cabin.authInput");
  if (id.includes("@")) return { path: "sign-in/email", body: { email: id.trim().toLowerCase(), password } };
  const phone = loginPhone(id);
  if (!phone) throw new Error("cabin.authInput");
  return { path: "sign-in/phone-number", body: { phoneNumber: phone, password } };
}

export class BadPin extends Error {
  constructor() {
    super("cabin.pinUnreadable");
  }
}
const isPin = (value: unknown): value is Pin =>
  typeof value === "object" &&
  value !== null &&
  typeof (value as Pin).salt === "string" &&
  typeof (value as Pin).digest === "string" &&
  Number.isSafeInteger((value as Pin).failures);

/** The saved PIN record; a record that cannot be parsed throws BadPin (it is never treated as "no PIN"). */
export const readPin = async (vault: Vault): Promise<Pin | null> => {
  const pin = await vault.get(PIN_KEY);
  if (!pin) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(pin);
  } catch {
    throw new BadPin();
  }
  if (!isPin(parsed)) throw new BadPin();
  return parsed;
};

export function writePin<T>(vault: Vault, write: () => Promise<T>): Promise<T> {
  const pending = (pinWrites.get(vault) ?? Promise.resolve()).catch(() => undefined).then(write);
  pinWrites.set(vault, pending);
  const complete = () => {
    if (pinWrites.get(vault) === pending) pinWrites.delete(vault);
  };
  void pending.then(complete, complete);
  return pending;
}

export function sessionService(
  origin: string,
  vault: Vault,
  databases: DatabasePort,
  transport: typeof fetch,
) {
  let pending: string | null = null;
  const apiWith = (token?: string, deviceId?: string, companyCode?: string) =>
    createApiClient({
      baseUrl: origin,
      cacheScope: deviceId ?? "cabin",
      session: () => ({ token, deviceId, companyCode }),
      fetch: transport,
    });
  const finishWipe = async () => {
    const id = await vault.get(WIPE_KEY);
    if (!id) return;
    await vault.remove(LOGIN_KEY);
    await databases.wipe(id);
    await Promise.allSettled([pinWrites.get(vault)]);
    await vault.remove(PIN_KEY);
    await vault.remove(DEVICE_KEY);
    await vault.remove(WIPE_KEY);
  };
  const authenticated = (response: Response) => {
    const token = response.headers.get("set-auth-token");
    if (!token) throw new Error("cabin.authFailed");
    return finish(token);
  };
  const finish = async (token: string, chosen?: string) => {
    const raw = await vault.get(DEVICE_KEY);
    const original = raw ? (JSON.parse(raw) as Device) : null;
    const saved = original;
    const company = chosen ?? saved?.company;
    const starter = apiWith(token, undefined, company);
    const identity = await apiWith(token, saved?.id, company)
      .me()
      .catch(async (error: unknown) => {
        if (original && revoked(error)) {
          await vault.set(WIPE_KEY, original.id);
          await finishWipe();
        }
        const codes = companyCodesRequired(error);
        if (codes) {
          pending = token;
          throw new CompanyRequired(codes);
        }
        throw error;
      });
    pending = null;
    if (saved && (identity.user.id !== saved.userId || origin !== saved.origin))
      throw new Error("cabin.accountMismatch");
    let device: Device;
    let blocks: Awaited<ReturnType<ApiClient["registerDevice"]>>["blocks"] = [];
    if (saved) {
      device = saved;
    } else {
      const registered = await starter.registerDevice({ platform: "android", app_version: VERSION });
      if (!registered.code || !isAssignableDeviceCode(registered.code)) throw new Error("cabin.setup");
      device = { id: registered.id, code: registered.code, userId: identity.user.id, origin, company };
      blocks = registered.blocks;
    }
    const opened = databases.open(device.id);
    try {
      installCabinTables(opened.db);
      const selected = pendingLanguage(opened.db);
      if (selected) identity.user.language = selected;
      const stored = opened.db.state(REPLICA);
      if (stored && replicaScope(JSON.parse(stored) as Me) !== replicaScope(identity))
        resetReplica(opened.db, identity);
      if (identity.membership.hideMoney && opened.db.state(REPLICA_SCHEMA) !== "2")
        resetReplica(opened.db, identity);
      opened.db.transaction(() => {
        storeNumberBlocks(opened.db, blocks);
        opened.db.setState(REPLICA, JSON.stringify(identity));
      });
      await vault.set(DEVICE_KEY, JSON.stringify(device));
      await vault.set(LOGIN_KEY, JSON.stringify({ token, device } satisfies SessionRecord));
      // A fresh sign-in proves the user, so a PIN that was locked out, forgotten or unreadable starts over.
      const pin = await readPin(vault).catch((error: unknown) => {
        if (error instanceof BadPin) return "bad" as const;
        throw error;
      });
      if (pin === "bad" || (pin && pin.failures > 0)) await vault.remove(PIN_KEY);
      return { ...opened, me: identity, device, vault, api: apiWith(token, device.id, device.company) };
    } catch (error) {
      opened.close();
      throw error;
    }
  };
  return {
    async signIn(
      id: string,
      password: string,
    ): Promise<{ kind: "totp" } | { kind: "ready"; session: CabinSession }> {
      await finishWipe();
      const action = authCredentials(id, password);
      const response = await apiWith()
        .auth(action.path, "POST", action.body)
        .catch((error: unknown) => {
          throw otpErrorKey(error) === "login.passwordLocked" ? new Error("login.passwordLocked") : error;
        });
      const body = (await response.clone().json()) as { twoFactorRedirect?: boolean };
      if (body.twoFactorRedirect) return { kind: "totp" };
      return { kind: "ready", session: await authenticated(response) };
    },
    /** Login with OTP, step 1. Unknown numbers are refused by the server before any OTP is spent. */
    async sendOtp(id: string): Promise<{ phone: string; resendIn: number }> {
      const phone = loginPhone(id);
      if (!phone) throw new Error("login.mobileInvalid");
      const response = await apiWith()
        .auth("otp/send", "POST", { phone })
        .catch((error: unknown) => {
          throw new Error(otpErrorKey(error) ?? "cabin.authFailed");
        });
      const body = (await response.json()) as { resend_in?: number };
      return { phone, resendIn: body.resend_in ?? 60 };
    },
    /** Login with OTP, step 2: the same session as a password login (TOTP and company choice included). */
    async verifyOtp(
      phone: string,
      code: string,
    ): Promise<{ kind: "totp" } | { kind: "ready"; session: CabinSession }> {
      if (!/^\d{6}$/.test(code)) throw new Error("login.otpInvalid");
      await finishWipe();
      const response = await apiWith()
        .auth("otp/verify", "POST", { phone, code })
        .catch((error: unknown) => {
          throw new Error(otpErrorKey(error) ?? "cabin.authFailed");
        });
      const body = (await response.clone().json()) as { twoFactorRedirect?: boolean };
      if (body.twoFactorRedirect) return { kind: "totp" };
      return { kind: "ready", session: await authenticated(response) };
    },
    async verify(code: string) {
      if (!/^\d{6}$/.test(code)) throw new Error("cabin.authCode");
      return authenticated(await apiWith().auth("two-factor/verify-totp", "POST", { code }));
    },
    /** Finish a login that stopped at `CompanyRequired`, with the company the user picked. */
    async chooseCompany(code: string) {
      if (!pending) throw new Error("cabin.authFailed");
      return finish(pending, code);
    },
    /**
     * Replaces the handed-over password. The server clears `must_change_password`; the identity is
     * fetched again so the app opens instead of asking again.
     */
    async changePassword(session: CabinSession, current: string, next: string): Promise<CabinSession> {
      if (!(/^\d{6}$/.test(next) && session.me.membership.role === "operator") && next.length < 8)
        throw new Error("cabin.passwordShort");
      await session.api.auth("change-password", "POST", {
        currentPassword: current,
        newPassword: next,
        revokeOtherSessions: false,
      });
      const me = await session.api.me();
      session.db.setState(REPLICA, JSON.stringify(me));
      return { ...session, me };
    },
    async resume(): Promise<CabinSession | null> {
      await finishWipe();
      const raw = await vault.get(LOGIN_KEY);
      if (!raw) return null;
      const { token, device } = JSON.parse(raw) as SessionRecord;
      if (!token || device.origin !== origin || !isAssignableDeviceCode(device.code)) return null;
      const opened = databases.open(device.id);
      try {
        const rawIdentity = installCabinTables(opened.db).state(REPLICA);
        if (!rawIdentity) {
          opened.close();
          return null;
        }
        const me = JSON.parse(rawIdentity) as Me;
        if (me.user.id !== device.userId) throw new Error("cabin.setup");
        if (me.membership.hideMoney && opened.db.state(REPLICA_SCHEMA) !== "2") resetReplica(opened.db, me);
        return { ...opened, device, me, vault, api: apiWith(token, device.id, device.company) };
      } catch (error) {
        opened.close();
        throw error;
      }
    },
    async leave(session: CabinSession, erase: boolean) {
      if (erase) await vault.set(WIPE_KEY, session.device.id);
      try {
        await vault.remove(LOGIN_KEY);
      } finally {
        session.close();
      }
      if (erase) await finishWipe();
    },
  };
}

const LOGIN_LANGUAGE_KEY = "cabin.loginLanguage";
const loginLanguages: readonly string[] = ["mr", "hi", "en"] satisfies Language[];

/**
 * The language of the sign-in screens, picked on the phone before anyone signs in. It is kept in secure
 * storage under its own key, so signing out (which removes the login, PIN and device keys) keeps it.
 * `current()` is null until a choice is read or made; callers fall back to the operator language.
 */
export function loginLanguageStore(storage: Pick<Vault, "get" | "set">) {
  let value: Language | null = null;
  let chosen = false;
  const listeners = new Set<() => void>();
  const notify = () => {
    for (const listener of listeners) listener();
  };
  const ready = storage.get(LOGIN_LANGUAGE_KEY).then(
    (saved) => {
      // A choice made while the saved one was still loading wins over it.
      if (chosen || !saved || !loginLanguages.includes(saved)) return;
      value = saved as Language;
      notify();
    },
    () => undefined,
  );
  return {
    ready,
    current: () => value,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    /** Switches at once; resolves false when it could not be stored (it then lasts until the app closes). */
    async choose(next: Language) {
      if (!loginLanguages.includes(next)) return false;
      chosen = true;
      if (value !== next) {
        value = next;
        notify();
      }
      try {
        await storage.set(LOGIN_LANGUAGE_KEY, next);
        return true;
      } catch {
        return false;
      }
    },
  };
}

export type SupportCase = Parameters<ApiClient["openSupportCase"]>[0];
export type SendCase = (report: SupportCase, options?: RequestOptions) => Promise<{ case_no: string }>;
