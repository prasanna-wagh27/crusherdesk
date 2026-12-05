import {
  type ApiClient,
  ApiError,
  createApiClient,
  type Me,
  type RequestOptions,
} from "@crusherdesk/api-client";
import type { LocalDatabase } from "@crusherdesk/local-db";
import { isAssignableDeviceCode } from "@crusherdesk/shared";
import { storeNumberBlocks } from "@crusherdesk/sync";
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
export const VERSION = "0.1.0";

export const revoked = (error: unknown) => error instanceof ApiError && error.code === "device_revoked";
export const sessionExpired = (error: unknown) =>
  error instanceof ApiError && error.status === 401 && !revoked(error);

export function replicaScope({ membership: m }: Me) {
  return JSON.stringify([m.role, m.hideMoney, m.historyDays, [...m.plantIds].sort()]);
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
  if (id.includes("@")) return { path: "sign-in/email", body: { email: id.trim(), password } };
  const phone = loginPhone(id);
  if (!phone) throw new Error("cabin.authInput");
  return { path: "sign-in/phone-number", body: { phoneNumber: phone, password } };
}

export const readPin = async (vault: Vault): Promise<Pin | null> => {
  const pin = await vault.get(PIN_KEY);
  return pin ? (JSON.parse(pin) as Pin) : null;
};

export function sessionService(
  origin: string,
  vault: Vault,
  databases: DatabasePort,
  transport: typeof fetch,
) {
  const apiWith = (token?: string, deviceId?: string) =>
    createApiClient({
      baseUrl: origin,
      cacheScope: deviceId ?? "cabin",
      session: () => ({ token, deviceId }),
      fetch: transport,
    });
  const finishWipe = async () => {
    const id = await vault.get(WIPE_KEY);
    if (!id) return;
    await vault.remove(LOGIN_KEY);
    await databases.wipe(id);
    await vault.remove(PIN_KEY);
    await vault.remove(DEVICE_KEY);
    await vault.remove(WIPE_KEY);
  };
  const authenticated = async (response: Response) => {
    const token = response.headers.get("set-auth-token");
    if (!token) throw new Error("cabin.authFailed");
    const starter = apiWith(token);
    const raw = await vault.get(DEVICE_KEY);
    const original = raw ? (JSON.parse(raw) as Device) : null;
    let saved = original;
    const identity = await starter.me().catch(async (error: unknown) => {
      if (original && revoked(error)) {
        await vault.set(WIPE_KEY, original.id);
        await finishWipe();
      }
      throw error;
    });
    if (saved && (identity.user.id !== saved.userId || origin !== saved.origin))
      throw new Error("cabin.accountMismatch");
    if (saved) {
      const previous = databases.open(saved.id);
      let stored: string | undefined;
      try {
        stored = previous.db.state(REPLICA);
      } finally {
        previous.close();
      }
      if (stored && replicaScope(JSON.parse(stored) as Me) !== replicaScope(identity)) {
        await vault.set(WIPE_KEY, saved.id);
        await finishWipe();
        saved = null;
      }
    }
    let device: Device;
    let blocks: Awaited<ReturnType<ApiClient["registerDevice"]>>["blocks"] = [];
    if (saved) {
      const savedId = saved.id;
      await apiWith(token, savedId)
        .me()
        .catch(async (error: unknown) => {
          if (revoked(error)) {
            await vault.set(WIPE_KEY, savedId);
            await finishWipe();
          }
          throw error;
        });
      device = saved;
    } else {
      const registered = await starter.registerDevice({ platform: "android", app_version: VERSION });
      if (!registered.code || !isAssignableDeviceCode(registered.code)) throw new Error("cabin.setup");
      device = { id: registered.id, code: registered.code, userId: identity.user.id, origin };
      blocks = registered.blocks;
    }
    const opened = databases.open(device.id);
    try {
      installCabinTables(opened.db);
      opened.db.transaction(() => {
        storeNumberBlocks(opened.db, blocks);
        opened.db.setState(REPLICA, JSON.stringify(identity));
      });
      await vault.set(DEVICE_KEY, JSON.stringify(device));
      await vault.set(LOGIN_KEY, JSON.stringify({ token, device } satisfies SessionRecord));
      const pin = await readPin(vault);
      if (pin && pin.failures > 0) await vault.remove(PIN_KEY);
      return { ...opened, me: identity, device, vault, api: apiWith(token, device.id) };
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
      const response = await apiWith().auth(action.path, "POST", action.body);
      const body = (await response.clone().json()) as { twoFactorRedirect?: boolean };
      if (body.twoFactorRedirect) return { kind: "totp" };
      return { kind: "ready", session: await authenticated(response) };
    },
    async verify(code: string) {
      if (!/^\d{6}$/.test(code)) throw new Error("cabin.authCode");
      return authenticated(await apiWith().auth("two-factor/verify-totp", "POST", { code }));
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
        return { ...opened, device, me, vault, api: apiWith(token, device.id) };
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

export type SupportCase = Parameters<ApiClient["openSupportCase"]>[0];
export type SendCase = (report: SupportCase, options?: RequestOptions) => Promise<{ case_no: string }>;
