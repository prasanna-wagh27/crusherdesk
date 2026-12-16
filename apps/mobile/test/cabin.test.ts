import {
  ApiError,
  companyCodesRequired,
  type Me,
  type SyncOperation,
  type SyncResult,
} from "@crusherdesk/api-client";
import { dictionaries } from "@crusherdesk/i18n";
import { SAFE_PRINTER, type SlipLayout } from "@crusherdesk/print";
import { pendingCount, pushBatch, storeNumberBlocks } from "@crusherdesk/sync";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { openMemory } from "../../../packages/local-db/test/sqlite.ts";
import { catalog, installCabinTables } from "../src/core/catalog.ts";
import { cabinEngine, type Files } from "../src/core/engine.ts";
import { checkPin, createPin, mustLock, PIN_ROUNDS } from "../src/core/pin.ts";
import { type PrinterPort, printerController, printReceipt } from "../src/core/printer.ts";
import {
  authCredentials,
  type CabinSession,
  CompanyRequired,
  loginPhone,
  PIN_KEY,
  replicaScope,
  resetReplica,
  sessionService,
  type Vault,
  writePin,
} from "../src/core/session.ts";
import {
  appendDigit,
  type Material,
  measured,
  type Party,
  type Plant,
  prepareTrip,
  receiptOf,
  saveTrip,
  selectVehicle,
  type Vehicle,
} from "../src/core/trip.ts";

const now = new Date("2026-12-05T06:20:00Z");
const plant: Plant = {
  id: "plant",
  code: "P1",
  name: "खडी केंद्र",
  address: null,
  mode: "weighbridge",
  state: "MH",
  gst: false,
  royaltyMode: "off",
  billRoyalty: false,
  printAmounts: true,
  copies: 1,
  language: "mr",
  paper: "58mm",
};
const vehicle: Vehicle = { id: "truck", reg: "MH12AB4567", tare: 9000, capacity: 2500 };
const party: Party = { id: "buyer", name: "प्रसन्न", gst: 0, state: "MH", credit: "ok" };
const material: Material = {
  id: "stone",
  name: "खडी",
  unit: "brass",
  factor: 4500,
  rate: 120000,
  gst: 0,
  royalty: null,
};
const hint = {
  reg: vehicle.reg,
  vehicleId: vehicle.id,
  partyId: party.id,
  partyName: party.name,
  siteId: null,
  siteName: null,
  materialId: material.id,
};
const draft = () => ({
  ...selectVehicle(vehicle, vehicle.reg),
  party,
  material,
  brass: "2.5",
  gross: "18000",
});
const input = () => ({ draft: draft(), plant, hideMoney: false, canOverrideCredit: false, now, rates: [] });
const me: Me = {
  twoFactorEnabled: false,
  company: { name: "Shree Stone", code: "SHREE" },
  appPolicy: { recommendedApkVersion: null, minSupportedApkVersion: null },
  user: { id: "user", name: "Owner", phone: null, language: "mr", mustChangePassword: false },
  membership: { role: "owner", hideMoney: false, historyDays: 15, permissions: {}, plantIds: [plant.id] },
  plants: [],
};
const device = { id: "device", code: "001", userId: me.user.id, origin: "https://cabin.example" };
let fixture: ReturnType<typeof openMemory>;
const db = () => fixture.db;
const addBlock = () =>
  storeNumberBlocks(db(), [
    {
      id: "block",
      series_id: "series",
      plant_id: plant.id,
      prefix: "P1N-",
      start_no: 1,
      end_no: 1,
      next_no: 1,
    },
  ]);
const silentFiles: Files = {
  capacity: () => ({ totalBytes: 1000, usedBytes: 40 }),
  compress: vi.fn(),
  read: vi.fn(),
  remove: vi.fn(),
};

beforeEach(() => {
  fixture = openMemory();
  installCabinTables(db());
});
afterEach(() => fixture.raw.close());

it("queues an unpriced brass trip offline without a rate override", () => {
  addBlock();
  const saved = saveTrip(db(), "001", {
    ...input(),
    plant: { ...plant, mode: "brass_only" },
    draft: { ...draft(), gross: "", brass: "2.5", material: { ...material, rate: 0 } },
  });
  const receipt = receiptOf(db(), saved.id)!;
  expect(receipt.slip.totalPaise).toBe(0);
  expect(receipt.payload.items).toMatchObject([{ unit: "brass", qty_milli: 2500 }]);
  expect(JSON.stringify(receipt.payload)).not.toContain("rate_paise");
  expect(pendingCount(db())).toBe(1);
});

it("prefills customer, material, tare and brass, then saves the measured trip in SQLite", () => {
  db().replace("vehicles", {
    id: vehicle.id,
    regNo: vehicle.reg,
    tareKg: vehicle.tare,
    capacityBrassMilli: vehicle.capacity,
  });
  db().replace("parties", {
    id: party.id,
    name: party.name,
    type: "customer",
    gstEnabled: false,
    creditState: "ok",
    active: true,
  });
  db().replace("materials", {
    id: material.id,
    nameMr: material.name,
    sellUnit: "brass",
    tonsPerBrassMilli: 4500,
    defaultRatePaise: 120000,
    active: true,
  });
  addBlock();
  // Picking the vehicle fills in only its tare: customer, material and brass are always chosen.
  const picked = selectVehicle(vehicle, vehicle.reg);
  expect(picked).toMatchObject({ party: null, material: null, tare: "9000", brass: "", gross: "" });
  const newTrip = { ...picked, party, material, brass: "2.5" };
  const gross = [..."18000"].reduce((value, key) => appendDigit(value, key, 0), "");
  expect(measured({ ...newTrip, gross }, "weighbridge")).toEqual({
    gross: 18000,
    tare: 9000,
    net: 9000,
    brass: 2000,
  });
  expect(measured(newTrip, "brass_only").brass).toBe(2500);
  const receipt = saveTrip(db(), "001", { ...input(), draft: { ...newTrip, gross } });
  expect(receiptOf(db(), receipt.id)?.payload.device_at).toBe(now.toISOString());
  expect(receiptOf(db(), receipt.id)?.slip).toMatchObject({
    deviceAt: now.toISOString(),
    challanNo: "P1N--001-000001",
    netKg: 9000,
    totalPaise: 240000,
  });
  expect(pendingCount(db())).toBe(1);
  expect(catalog(db(), plant, "mr").hints[0]).toMatchObject(hint);
});

it("Hide Money excludes prices and freight but queues the gate payment with the same trace", () => {
  addBlock();
  const receipt = saveTrip(db(), "001", {
    ...input(),
    hideMoney: true,
    draft: { ...draft(), freight: "500", discount: "20", gate: "15.50", method: "upi" },
  });
  expect(receipt.slip).not.toHaveProperty("totalPaise");
  expect(receipt.slip.items[0]).not.toHaveProperty("ratePaise");
  expect(receipt.slip).not.toHaveProperty("paidNowPaise");
  const operations = db().all<{ entity: string; payload: string; trace_id: string }>(
    "SELECT * FROM outbox ORDER BY sequence",
  );
  expect(operations.map((op) => [op.entity, op.trace_id])).toEqual([
    ["trips", receipt.traceId],
    ["payments", receipt.traceId],
  ]);
  expect(JSON.parse(operations[0]!.payload)).toMatchObject({ paid_now_paise: 1550, discount_paise: 0 });
  expect(JSON.parse(operations[0]!.payload)).not.toHaveProperty("freight");
  expect(JSON.parse(operations[1]!.payload)).toMatchObject({
    amount_paise: 1550,
    trip_id: receipt.id,
    method: "upi",
  });
});

it("rolls back both the trip and the reserved number if the companion write fails", () => {
  addBlock();
  db().run(
    "CREATE TRIGGER fail_cabin_receipt BEFORE INSERT ON cabin_receipts BEGIN SELECT RAISE(ABORT, 'disk full'); END",
  );
  expect(() => saveTrip(db(), "001", { ...input(), draft: { ...draft(), gate: "300" } })).toThrow(
    "disk full",
  );
  expect(pendingCount(db())).toBe(0);
  expect(db().one("SELECT next_no FROM local_number_blocks")).toEqual({ next_no: 1 });
});

it("blocks offline credit_state block for operators and allows an override or warning", () => {
  const blocked = { ...input(), draft: { ...draft(), party: { ...party, credit: "block" as const } } };
  expect(() => saveTrip(db(), "001", blocked)).toThrow("cabin.creditBlock");
  expect(pendingCount(db())).toBe(0);
  expect(() => prepareTrip({ ...blocked, canOverrideCredit: true })).not.toThrow();
  expect(() =>
    prepareTrip({ ...blocked, draft: { ...draft(), party: { ...party, credit: "warn" } } }),
  ).not.toThrow();
});

it("QA 26 shows number pending after exhaustion, then reads the server-assigned challan without another pull", async () => {
  addBlock();
  saveTrip(db(), "001", input());
  const pending = saveTrip(db(), "001", input());
  expect(receiptOf(db(), pending.id)?.slip.challanNo).toBeNull();
  await pushBatch(db(), {
    push: async (ops: SyncOperation[]) => ({
      results: ops.map(
        ({ op_id, entity_id }): SyncResult => ({
          op_id,
          status: "applied",
          ...(entity_id === pending.id ? { assigned: { challan_no: "P1N--SRV-000002" } } : {}),
        }),
      ),
    }),
  });
  expect(receiptOf(db(), pending.id)?.slip.challanNo).toBe("P1N--SRV-000002");
});

it("QA 57 saves before Bluetooth, retries twice, and counts only a successful duplicate as a reprint", async () => {
  addBlock();
  const receipt = saveTrip(db(), "001", input());
  const port: PrinterPort = {
    paired: vi.fn(),
    connected: vi.fn(async () => false),
    connect: vi.fn(async () => false),
    write: vi.fn(),
  };
  const delay = vi.fn(async () => {});
  const status = vi.fn();
  const controller = printerController(port, () => "00:00", status, delay);
  const capture = vi.fn(async (layout: SlipLayout) => ({
    width: layout.width,
    height: 16,
    data: new Uint8Array(layout.width * 16 * 4),
  }));
  const job = {
    db: db(),
    id: receipt.id,
    plant,
    hideMoney: true,
    profile: SAFE_PRINTER,
    printer: controller,
    capture,
    active: () => true,
  };
  await expect(printReceipt(job)).resolves.toBe(false);
  expect(port.connect).toHaveBeenCalledTimes(3);
  expect(status).toHaveBeenLastCalledWith(false);
  expect(capture).not.toHaveBeenCalled();
  expect(receiptOf(db(), receipt.id)).toMatchObject({ status: "entered", reprints: 0 });
  expect(pendingCount(db())).toBe(1);

  vi.mocked(port.connect).mockResolvedValue(true);
  vi.mocked(port.write).mockRejectedValueOnce(new Error("printer turned off"));
  await expect(printReceipt(job)).resolves.toBe(false);
  expect(receiptOf(db(), receipt.id)).toMatchObject({ status: "entered", reprints: 0 });
  await expect(printReceipt(job)).resolves.toBe(true);
  expect(receiptOf(db(), receipt.id)).toMatchObject({ status: "printed", reprints: 0 });
  expect(JSON.stringify(capture.mock.calls.at(-1)?.[0].rows)).not.toContain("₹");
  expect(JSON.stringify(capture.mock.calls.at(-1)?.[0].rows)).not.toContain(
    dictionaries.mr["print.duplicate"],
  );
  await expect(printReceipt(job)).resolves.toBe(true);
  expect(receiptOf(db(), receipt.id)).toMatchObject({ status: "printed", reprints: 1 });
  expect(JSON.stringify(capture.mock.calls.at(-1)?.[0].rows)).toContain(dictionaries.mr["print.duplicate"]);
  expect(vi.mocked(port.write).mock.calls.every(([, chunk]) => chunk.byteLength <= 512)).toBe(true);
  expect(delay).toHaveBeenCalledWith(20);
});

function secureStore() {
  const secrets = new Map<string, string>();
  const vault: Vault = {
    get: async (key) => secrets.get(key) ?? null,
    set: async (key, value) => {
      secrets.set(key, value);
    },
    remove: async (key) => {
      secrets.delete(key);
    },
    salt: () => "salt",
    hash: async (pin, salt) => `${salt}-hashed-${pin.split("").reverse().join("")}`,
  };
  return { secrets, vault };
}

it("locks after two minutes and requires full sign-in after five PIN failures", async () => {
  const { vault } = secureStore();
  expect(mustLock(0, 119999)).toBe(false);
  expect(mustLock(0, 120000)).toBe(true);
  expect(mustLock(null, 120000)).toBe(false);
  await expect(createPin("12", vault.salt(), vault.hash)).rejects.toThrow("cabin.pinLength");
  let record = await createPin("1234", vault.salt(), vault.hash);
  for (let n = 1; n <= 5; n++) {
    const attempt = await checkPin("1111", record, vault.hash);
    record = attempt.record;
    expect(attempt).toMatchObject({ unlocked: false, signInAgain: n === 5, record: { failures: n } });
  }
  await expect(checkPin("1234", record, vault.hash)).resolves.toMatchObject({
    unlocked: false,
    signInAgain: true,
  });
  await expect(checkPin("1234", { ...record, failures: 4 }, vault.hash)).resolves.toMatchObject({
    unlocked: true,
    record: { failures: 0 },
  });
});

it("logs in with an Indian phone, completes TOTP, registers the device and opens the cached identity", async () => {
  const { vault } = secureStore();
  const transport = vi.fn(async (request: unknown, options?: RequestInit) => {
    const path = new URL(String(request)).pathname;
    const headers = new Headers(options?.headers);
    if (path.endsWith("/sign-in/phone-number")) {
      expect(JSON.parse(String(options?.body))).toEqual({ phoneNumber: "+919876543210", password: "123456" });
      return Response.json({ twoFactorRedirect: true });
    }
    if (path.endsWith("/verify-totp")) {
      expect(JSON.parse(String(options?.body))).toEqual({ code: "654321" });
      return Response.json({}, { headers: { "set-auth-token": "secret" } });
    }
    expect(headers.get("authorization")).toBe("Bearer secret");
    if (path.endsWith("/register")) return Response.json({ id: device.id, code: device.code, blocks: [] });
    if (path === "/v1/me") return Response.json(me);
    throw new Error(path);
  });
  const close = vi.fn();
  const service = sessionService(
    device.origin,
    vault,
    { open: () => ({ db: db(), close }), wipe: vi.fn() },
    transport,
  );
  expect(loginPhone("invalid")).toBeNull();
  await expect(service.signIn("09876543210", "123456")).resolves.toEqual({ kind: "totp" });
  await expect(service.verify("1")).rejects.toThrow("cabin.authCode");
  const session = await service.verify("654321");
  expect(session.device).toEqual(device);
  expect(await service.resume()).toMatchObject({ me, device });
  await service.leave(session, false);
  expect(await service.resume()).toBeNull();
});

it("signing out with nothing waiting frees the phone: the local data and the device claim are gone", async () => {
  const { secrets, vault } = secureStore();
  const transport = vi.fn(async (request: unknown) => {
    const path = new URL(String(request)).pathname;
    if (path.endsWith("/sign-in/phone-number")) return Response.json({ twoFactorRedirect: true });
    if (path.endsWith("/verify-totp")) return Response.json({}, { headers: { "set-auth-token": "secret" } });
    if (path.endsWith("/register")) return Response.json({ id: device.id, code: device.code, blocks: [] });
    if (path === "/v1/me") return Response.json(me);
    throw new Error(path);
  });
  const wipe = vi.fn();
  const service = sessionService(
    device.origin,
    vault,
    { open: () => ({ db: db(), close: vi.fn() }), wipe },
    transport,
  );
  await service.signIn("09876543210", "123456");
  const session = await service.verify("654321");
  expect(secrets.get("cabin.device")).toBeTruthy();
  // App.tsx signs out with erase only when unsentCount() is zero
  await service.leave(session, true);
  expect(wipe).toHaveBeenCalledWith(device.id);
  expect(secrets.has("cabin.device")).toBe(false); // the next account no longer meets cabin.accountMismatch
  expect(await service.resume()).toBeNull();
});

it("logs in with OTP by default: unknown numbers get a message, the code opens the same session", async () => {
  const { vault } = secureStore();
  const sentTo: string[] = [];
  const transport = vi.fn(async (request: unknown, options?: RequestInit) => {
    const path = new URL(String(request)).pathname;
    const headers = new Headers(options?.headers);
    const body = options?.body ? JSON.parse(String(options.body)) : null;
    if (path === "/v1/auth/otp/send") {
      sentTo.push(body.phone);
      if (body.phone === "+919800000000")
        return Response.json({ code: "not_found", details: { reason: "not_registered" } }, { status: 404 });
      return Response.json({ expires_in: 300, resend_in: 60 });
    }
    if (path === "/v1/auth/otp/verify") {
      if (body.code !== "246810")
        return Response.json(
          { code: "validation", details: { fields: ["body/code"], keys: ["otp_invalid"] } },
          { status: 400 },
        );
      expect(body).toEqual({ phone: "+919876543210", code: "246810" });
      return Response.json({ token: "secret" }, { headers: { "set-auth-token": "secret" } });
    }
    expect(headers.get("authorization")).toBe("Bearer secret");
    if (path.endsWith("/register")) return Response.json({ id: device.id, code: device.code, blocks: [] });
    if (path === "/v1/me") return Response.json(me);
    throw new Error(path);
  });
  const service = sessionService(
    device.origin,
    vault,
    { open: () => ({ db: db(), close: vi.fn() }), wipe: vi.fn() },
    transport,
  );
  await expect(service.sendOtp("12345")).rejects.toThrow("login.mobileInvalid");
  await expect(service.sendOtp("98000 00000")).rejects.toThrow("login.notRegistered");
  await expect(service.sendOtp("098765 43210")).resolves.toEqual({ phone: "+919876543210", resendIn: 60 });
  expect(sentTo).toEqual(["+919800000000", "+919876543210"]);
  await expect(service.verifyOtp("+919876543210", "12")).rejects.toThrow("login.otpInvalid");
  await expect(service.verifyOtp("+919876543210", "111111")).rejects.toThrow("login.otpInvalid");
  const result = await service.verifyOtp("+919876543210", "246810");
  expect(result.kind).toBe("ready");
  expect(result.kind === "ready" && result.session.device).toEqual(device);
  expect(await service.resume()).toMatchObject({ me, device });
});

it("an OTP login of an owner with an authenticator app finishes with TOTP", async () => {
  const { vault } = secureStore();
  const transport = vi.fn(async (request: unknown) => {
    const path = new URL(String(request)).pathname;
    if (path === "/v1/auth/otp/verify") return Response.json({ twoFactorRedirect: true });
    throw new Error(path);
  });
  const service = sessionService(
    device.origin,
    vault,
    { open: () => ({ db: db(), close: vi.fn() }), wipe: vi.fn() },
    transport,
  );
  await expect(service.verifyOtp("+919876543210", "246810")).resolves.toEqual({ kind: "totp" });
});

it("asks which company to open when the phone belongs to several, then keeps the choice on the device", async () => {
  const { vault } = secureStore();
  const seen: (string | null)[] = [];
  const transport = vi.fn(async (request: unknown, options?: RequestInit) => {
    const path = new URL(String(request)).pathname;
    const headers = new Headers(options?.headers);
    if (path.endsWith("/sign-in/email"))
      return Response.json({}, { headers: { "set-auth-token": "secret" } });
    if (path === "/v1/me") {
      seen.push(headers.get("x-company-code"));
      if (!headers.get("x-company-code"))
        return Response.json(
          {
            code: "forbidden",
            details: { reason: "company_code_required", company_codes: ["AB1", "ZZ9"] },
          },
          { status: 403 },
        );
      return Response.json(me);
    }
    if (path.endsWith("/register")) {
      expect(headers.get("x-company-code")).toBe("ZZ9");
      return Response.json({ id: device.id, code: device.code, blocks: [] });
    }
    throw new Error(path);
  });
  const service = sessionService(
    device.origin,
    vault,
    { open: () => ({ db: db(), close: vi.fn() }), wipe: vi.fn() },
    transport,
  );
  await expect(service.chooseCompany("ZZ9")).rejects.toThrow("cabin.authFailed");
  const failure = await service.signIn("owner@example.com", "password-1").catch((error: unknown) => error);
  expect(failure).toBeInstanceOf(CompanyRequired);
  expect((failure as CompanyRequired).codes).toEqual(["AB1", "ZZ9"]);
  const session = await service.chooseCompany("ZZ9");
  expect(seen).toEqual([null, "ZZ9"]);
  expect(session.device.company).toBe("ZZ9");
  expect((await service.resume())?.device.company).toBe("ZZ9");
});

it("replaces the handed-over password and refreshes the stored identity", async () => {
  const { vault } = secureStore();
  const forced: Me = { ...me, user: { ...me.user, mustChangePassword: true } };
  let calls: unknown[] = [];
  const transport = vi.fn(async (request: unknown, options?: RequestInit) => {
    const path = new URL(String(request)).pathname;
    if (path.endsWith("/change-password")) {
      calls = [JSON.parse(String(options?.body))];
      return Response.json({});
    }
    if (path === "/v1/me") return Response.json(me);
    throw new Error(path);
  });
  await vault.set("cabin.login", JSON.stringify({ token: "secret", device }));
  db().setState("cabin.identity", JSON.stringify(forced));
  const service = sessionService(
    device.origin,
    vault,
    { open: () => ({ db: db(), close: vi.fn() }), wipe: vi.fn() },
    transport,
  );
  const saved = (await service.resume())!;
  expect(saved.me.user.mustChangePassword).toBe(true);
  await expect(service.changePassword(saved, "old-password", "short")).rejects.toThrow("cabin.passwordShort");
  expect(transport).not.toHaveBeenCalled();
  const next = await service.changePassword(saved, "old-password", "a-new-password");
  expect(calls).toEqual([
    { currentPassword: "old-password", newPassword: "a-new-password", revokeOtherSessions: false },
  ]);
  expect(next.me.user.mustChangePassword).toBe(false);
  expect(JSON.parse(db().state("cabin.identity")!).user.mustChangePassword).toBe(false);
});

it("recognises the company-code-required answer only", () => {
  const make = (status: number, details: Record<string, unknown>) =>
    new ApiError(status, "forbidden", "x", details, "", null);
  expect(companyCodesRequired(make(403, { reason: "company_code_required", company_codes: ["A1"] }))).toEqual(
    ["A1"],
  );
  expect(companyCodesRequired(make(403, { reason: "other" }))).toBeNull();
  expect(
    companyCodesRequired(make(401, { reason: "company_code_required", company_codes: ["A1"] })),
  ).toBeNull();
  expect(companyCodesRequired(new Error("x"))).toBeNull();
});

it("stops syncing after revocation, clears access immediately and retries interrupted local wipe", async () => {
  const { secrets, vault } = secureStore();
  secrets.set(PIN_KEY, "{}");
  secrets.set("cabin.login", JSON.stringify({ token: "secret", device }));
  secrets.set("cabin.device", JSON.stringify(device));
  const wipe = vi
    .fn<(id: string) => Promise<void>>()
    .mockRejectedValueOnce(new Error("device storage busy"))
    .mockResolvedValue(undefined);
  const close = vi.fn();
  const service = sessionService(device.origin, vault, { open: () => ({ db: db(), close }), wipe }, vi.fn());
  db().setState("cabin.identity", JSON.stringify(me));
  const saved = (await service.resume())!;
  const api = {
    ...saved.api,
    me: vi.fn(async () => {
      throw new ApiError(403, "device_revoked", "revoked", {}, "", null);
    }),
  };
  const current: CabinSession = { ...saved, api };
  const onExit = vi.fn(async () => {
    await expect(service.leave(current, true)).rejects.toThrow("device storage busy");
  });
  const engine = cabinEngine({
    session: current,
    files: silentFiles,
    onChange: vi.fn(),
    onIdentity: vi.fn(),
    onExit,
  });
  try {
    engine.network(true);
    await engine.tick();
    await vi.waitFor(() => expect(onExit).toHaveResolved());
    expect(onExit).toHaveBeenCalledWith("revoked");
    expect(engine.active).toBe(false);
    expect(close).toHaveBeenCalledOnce();
    expect(secrets.has("cabin.login")).toBe(false);
    await expect(service.resume()).resolves.toBeNull();
    expect(secrets.size).toBe(0);
    expect(wipe.mock.calls).toEqual([[device.id], [device.id]]);
    await engine.tick();
    expect(api.me).toHaveBeenCalledOnce();
  } finally {
    await engine.stop();
  }
});

it("rebuilds on a permission change while retaining staged work across a failed network retry", async () => {
  const { vault } = secureStore();
  const before: Me = { ...me, membership: { ...me.membership, role: "operator" } };
  const after: Me = { ...before, membership: { ...before.membership, permissions: { "day.close": true } } };
  expect(replicaScope(before)).not.toBe(replicaScope(after));
  expect(replicaScope(before)).toBe(
    replicaScope({
      ...before,
      membership: {
        ...before.membership,
        permissions: { "trip.create": true },
      },
    }),
  );
  db().setState("cursor", "81");
  db().replace("rates", { id: "old-rate", ratePaise: 999 });
  db().run("INSERT INTO cached_files VALUES ('old-file', 'old-path')");
  addBlock();
  const receipt = saveTrip(db(), device.code, input());
  const queued = db().one<{ op_id: string }>("SELECT op_id FROM outbox")!;
  const service = sessionService(
    device.origin,
    vault,
    { open: () => ({ db: db(), close: vi.fn() }), wipe: vi.fn() },
    vi.fn(),
  );
  await vault.set("cabin.login", JSON.stringify({ token: "secret", device }));
  db().setState("cabin.identity", JSON.stringify(before));
  const saved = (await service.resume())!;
  const push = vi.fn(async (_ops: SyncOperation[]) => {
    throw new TypeError("offline");
  });
  const changed = { ...after, membership: { ...after.membership, hideMoney: true } };
  const api = { ...saved.api, me: async () => changed, push };
  const onExit = vi.fn(async (reason: string, scope?: Me) => {
    expect(reason).toBe("scope");
    resetReplica(db(), scope!);
  });
  const engine = cabinEngine({
    session: { ...saved, api },
    files: silentFiles,
    onChange: vi.fn(),
    onIdentity: vi.fn(),
    onExit,
  });
  try {
    engine.network(true);
    await engine.tick();
    await vi.waitFor(() => expect(onExit).toHaveResolved());
    expect(db().state("cursor")).toBeUndefined();
    expect(db().row("rates", "old-rate")).toBeUndefined();
    expect(db().one("SELECT * FROM file_cleanup")).toMatchObject({ attachment_id: "old-file" });
    expect(receiptOf(db(), receipt.id)).toBeNull();
    expect(pendingCount(db())).toBe(1);
    await expect(pushBatch(db(), api)).rejects.toThrow("offline");
    expect(push.mock.calls[0]?.[0][0]).toMatchObject({ op_id: queued.op_id, entity_id: receipt.id });
    expect(JSON.stringify(push.mock.calls[0]?.[0][0]?.payload)).not.toContain("rate_paise");
    expect(pendingCount(db())).toBe(1);
  } finally {
    await engine.stop();
  }
});

it("finishes a pending secure-store PIN write before completing a revoked wipe", async () => {
  const { vault, secrets } = secureStore();
  await vault.set("cabin.login", JSON.stringify({ token: "secret", device }));
  await vault.set(PIN_KEY, "old");
  db().setState("cabin.identity", JSON.stringify(me));
  const wipe = vi.fn(async () => {});
  const service = sessionService(
    device.origin,
    vault,
    { open: () => ({ db: db(), close: vi.fn() }), wipe },
    vi.fn(),
  );
  const session = (await service.resume())!;
  const allowWrite = Promise.withResolvers<void>();
  const write = writePin(vault, async () => {
    await allowWrite.promise;
    await vault.set(PIN_KEY, "pending");
  });
  const finish = service.leave(session, true);
  await vi.waitFor(() => expect(wipe).toHaveBeenCalledWith(device.id));
  expect(secrets.get(PIN_KEY)).toBe("old");
  allowWrite.resolve();
  await Promise.all([write, finish]);
  expect(secrets.has(PIN_KEY)).toBe(false);
});

it("keeps unbilled ton-kilometre freight out of the customer total and queues the transporter", () => {
  const billed = saveTrip(db(), "001", {
    ...input(),
    draft: { ...draft(), freight: "5", freightBasis: "per_ton_km", freightKm: "12.5", freightPayee: "own" },
  });
  const unbilled = saveTrip(db(), "001", {
    ...input(),
    draft: {
      ...draft(),
      freight: "5",
      freightBasis: "per_ton_km",
      freightKm: "12.5",
      freightBilled: false,
      freightPayee: "transporter",
      transporter: "carrier",
    },
  });
  expect(unbilled.payload.freight).toMatchObject({
    basis: "per_ton_km",
    rate_paise: 500,
    km_x10: 125,
    billed: false,
    payee: "transporter",
    transporter_id: "carrier",
  });
  expect(unbilled.slip.totalPaise).toBe(240000);
  expect(billed.slip.totalPaise).toBe(296250);
});

it("unlocks a PIN saved with the old 120k rounds and re-saves it with the fast rounds", async () => {
  const hash = async (pin: string, salt: string, rounds: number) => `${salt}:${rounds}:${pin}`;
  const legacy = { salt: "s", digest: "s:120000:1234", failures: 2 };
  const result = await checkPin("1234", legacy, hash);
  expect(result).toMatchObject({
    unlocked: true,
    record: { digest: `s:${PIN_ROUNDS}:1234`, rounds: PIN_ROUNDS, failures: 0 },
  });
  expect(await checkPin("4321", legacy, hash)).toMatchObject({
    unlocked: false,
    record: { digest: legacy.digest, failures: 3 },
  });
  expect((await checkPin("1234", result.record, hash)).unlocked).toBe(true);
});

it("hashes a PIN with the phone's real PBKDF2 in a fraction of the old cost", async () => {
  const { pbkdf2Async } = await import("@noble/hashes/pbkdf2.js");
  const { sha256 } = await import("@noble/hashes/sha2.js");
  const { bytesToHex } = await import("@noble/hashes/utils.js");
  const hash = async (pin: string, salt: string, c: number) =>
    bytesToHex(await pbkdf2Async(sha256, pin, salt, { c, dkLen: 32 }));
  const record = await createPin("4821", "00ff", hash);
  expect(PIN_ROUNDS).toBeLessThanOrEqual(120_000 / 100);
  expect((await checkPin("4821", record, hash)).unlocked).toBe(true);
  expect((await checkPin("4822", record, hash)).unlocked).toBe(false);
});

it("sends a typed email in lowercase without stray spaces", () => {
  expect(authCredentials(" Owner@Plant.IN ", "secret123")).toEqual({
    path: "sign-in/email",
    body: { email: "owner@plant.in", password: "secret123" },
  });
});
