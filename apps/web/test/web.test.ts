import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { ApiError, companyCodesRequired, createApiClient } from "@crusherdesk/api-client";
import { dictionaries, translator } from "@crusherdesk/i18n";
import { ERROR_HTTP_STATUS } from "@crusherdesk/shared";
import { expect, it } from "vitest";
import { sendLoginOtp, toPhoneE164, verifyLoginOtp } from "../src/lib/auth.ts";
import { attentionCategories, paymentSplit } from "../src/lib/dashboard.ts";
import { errorText } from "../src/lib/errors.ts";
import { type Identity, identityFromMe } from "../src/lib/identity.ts";
import { canSee, homePath, isActivePath, navFor, navItem } from "../src/lib/nav.ts";
import { dieselSheets, reportCsv } from "../src/screens/reports/report-files.ts";

const P1 = "11111111-1111-1111-1111-111111111111";
const identity = (over: Partial<Identity>): Identity => ({
  userId: "u",
  role: "owner",
  plantIds: [P1],
  hideMoney: false,
  historyDays: null,
  permissions: {},
  plants: [],
  settings: {},
  ...over,
});

it("explains trip edit refusals using localized reasons without operator jargon", () => {
  const message = (reason?: string, lang: "mr" | "hi" | "en" = "en") =>
    errorText(translator(lang), new ApiError(409, "locked", "", { reason }, "", null));
  expect(message("day_closed")).toContain("already closed");
  expect(message("already_billed")).toContain("already been billed");
  expect(message("history_window")).toContain("older than");
  expect(message("number_pending")).toContain("challan number");
  expect(message("trip_ended")).toContain("load was returned");
  expect(message()).toBe("You can no longer change this record.");
  expect(message("already_billed", "mr")).toContain("बिल");
  expect(message("already_billed", "hi")).toContain("बिल");
});

it("maps an authenticated membership and its accessible plants from /me", () => {
  const result = identityFromMe({
    twoFactorEnabled: false,
    company: { name: "Shree Stone", code: "SHREE" },
    appPolicy: { recommendedApkVersion: null, minSupportedApkVersion: null },
    user: { id: "u", name: "User", phone: null, language: "mr", mustChangePassword: false },
    membership: { plantIds: [P1], role: "partner", hideMoney: true, historyDays: 7, permissions: {} },
    plants: [
      {
        id: P1,
        name: "Chakan",
        code: "A1",
        mode: "brass_only",
        address: null,
        stateCode: "27",
        handoverRecipients: [],
        settings: {
          dayCloseRoles: ["owner"],
          defaultUnit: "brass",
          defaultGstBp: 500,
          photoRequired: {},
          rejectedLoadTracking: false,
          boulderIntake: true,
          boulderTonsPerBrassMilli: 4500,
          boulderSlipPrint: false,
          challanLang: "hi",
          paper: "a4",
          copies: 2,
          gstEnabled: true,
          royaltyMode: "per_trip",
          signedSlipTracking: true,
          royaltyAsBillLine: false,
          printAmounts: true,
        },
      },
    ],
  });
  expect(result).toMatchObject({ userId: "u", role: "partner", hideMoney: true, plantIds: [P1] });
  expect(result.company).toEqual({ name: "Shree Stone", code: "SHREE" });
  expect(result.plants[0]).toMatchObject({ name: "Chakan", mode: "brass_only" });
  expect(result.settings[P1]).toMatchObject({
    paper: "a4",
    copies: 2,
    challanLang: "hi",
    printAmounts: true,
  });
});

it("shows each role its own menu and hides money screens from Hide Money logins", () => {
  const ids = (i: Identity) => navFor(i).map((n) => n.id);
  expect(ids(identity({ role: "owner" }))).toContain("dashboard");
  expect(ids(identity({ role: "partner" }))).not.toContain("settings"); // "if_allowed" off by default
  expect(ids(identity({ role: "partner", permissions: { settings: true } }))).toContain("settings");
  expect(ids(identity({ role: "accountant" }))).toEqual(expect.arrayContaining(["cashbook", "reports"]));
  expect(ids(identity({ role: "accountant" }))).not.toContain("dashboard");
  expect(ids(identity({ role: "operator" }))).toEqual([
    "trips",
    "customers",
    "royalty",
    "diesel",
    "stock",
    "support",
  ]);
  expect(canSee(navItem("dashboard"), identity({ role: "owner", hideMoney: true }))).toBe(false);
  expect(canSee(navItem("billing"), identity({ role: "partner", hideMoney: true }))).toBe(false);
  expect(canSee(navItem("billing"), identity({ role: "accountant" }))).toBe(true);
  expect(canSee(navItem("new-trip"), identity({ role: "accountant" }))).toBe(false);
  // third pass #4: the accountant sets sale rates in Masters; operators never do
  expect(canSee(navItem("masters"), identity({ role: "accountant" }))).toBe(true);
  expect(canSee(navItem("masters"), identity({ role: "accountant", hideMoney: true }))).toBe(false);
  expect(canSee(navItem("masters"), identity({ role: "operator" }))).toBe(false);
  expect(homePath(identity({ role: "operator" }))).toBe("/trips");
  expect(homePath(identity({ role: "owner" }))).toBe("/");
});

it("matches active paths on whole segments", () => {
  expect(isActivePath("/trips/new", "/trips")).toBe(true);
  expect(isActivePath("/tripsy", "/trips")).toBe(false);
  expect(isActivePath("/trips", "/")).toBe(false);
});

it("normalises Indian phone numbers", () => {
  expect(toPhoneE164("98220 12345")).toBe("+919822012345");
  expect(toPhoneE164("+919822012345")).toBe("+919822012345");
  expect(toPhoneE164("919822012345")).toBe("+919822012345");
  expect(toPhoneE164("12345")).toBeNull();
});

it("splits cash and UPI by whole percent and orders the attention feed", () => {
  expect(paymentSplit(0, 0)).toBeNull();
  expect(paymentSplit(1, 2)).toEqual({ cash: 33, upi: 67 });
  expect(attentionCategories({ low_stock: 1, edit: 2, zzz: 1, delete: 0 }).map((c) => c.category)).toEqual([
    "edit",
    "low_stock",
    "zzz",
  ]);
});

it("has a translation in every language for each key the screens use", () => {
  const files: string[] = [];
  const walk = (d: string) => {
    for (const f of readdirSync(d)) {
      const p = join(d, f);
      if (statSync(p).isDirectory()) walk(p);
      else if (/\.tsx?$/.test(p)) files.push(p);
    }
  };
  walk(join(import.meta.dirname, "../src"));
  const used = new Set<string>();
  for (const f of files)
    for (const m of readFileSync(f, "utf8").matchAll(/\bt\(\s*"([^"]+)"/g)) used.add(m[1]!);
  for (const code of [...Object.keys(ERROR_HTTP_STATUS), "http_error", "network"])
    used.add(`web.error.${code}`);
  const dynamic = Object.keys(dictionaries.en).filter((key) =>
    /^(web\.(trips|billing|ledger|ops|work|cash|bin|stock|reports|settings|master|admin|support|entity)\.|payment\.bank$)/.test(
      key,
    ),
  );
  for (const key of dynamic) used.add(key);
  for (const lang of ["en", "hi", "mr"] as const)
    expect([...used].filter((k) => !(k in dictionaries[lang]))).toEqual([]);
});

it("shows Day Closing only when an assigned plant allows the operator", () => {
  const operator = identity({ role: "operator" });
  const plantSettings = {
    paper: "80mm",
    challanLang: "mr",
    copies: 1,
    printAmounts: false,
    gstEnabled: false,
    royaltyMode: "off",
    royaltyAsBillLine: false,
    signedSlipTracking: false,
    dayCloseRoles: ["owner", "operator"],
  } as const;
  const settings: Identity["settings"] = { [P1]: { ...plantSettings, dayCloseRoles: ["owner", "operator"] } };
  expect(canSee(navItem("day-closing"), operator)).toBe(false);
  expect(canSee(navItem("day-closing"), { ...operator, settings })).toBe(true);
  expect(canSee(navItem("day-closing"), { ...operator, settings, hideMoney: true })).toBe(false);
  expect(
    canSee(navItem("day-closing"), {
      ...operator,
      settings,
      permissions: {
        plants: {
          [P1]: { "day.close": false },
        },
      },
    }),
  ).toBe(false);
});

it("flags a handed-over password and recognises the multi-company login answer", () => {
  const me = (mustChangePassword = false) =>
    identityFromMe({
      twoFactorEnabled: false,
      company: { name: "Shree Stone", code: "SHREE" },
      appPolicy: { recommendedApkVersion: null, minSupportedApkVersion: null },
      user: { id: "u", name: "User", phone: null, language: "mr", mustChangePassword },
      membership: { plantIds: [], role: "owner", hideMoney: false, historyDays: 15, permissions: {} },
      plants: [],
    });
  expect(me(true).mustChangePassword).toBe(true);
  expect(me(false).mustChangePassword).toBe(false);
  expect(me().mustChangePassword).toBe(false);

  const forbidden = (details: Record<string, unknown>, status = 403) =>
    new ApiError(status, "forbidden", "x", details, "", null);
  expect(
    companyCodesRequired(forbidden({ reason: "company_code_required", company_codes: ["A1", "B2"] })),
  ).toEqual(["A1", "B2"]);
  expect(companyCodesRequired(forbidden({ reason: "company_code_required", company_codes: [1] }))).toBeNull();
  expect(companyCodesRequired(forbidden({ reason: "nope" }))).toBeNull();
  expect(
    companyCodesRequired(forbidden({ reason: "company_code_required", company_codes: ["A1"] }, 401)),
  ).toBeNull();
});

it("puts a missing boulder rate right after overrides on the attention feed, with a label in every language", () => {
  const order = attentionCategories({ edit: 1, rate_missing: 2, override: 1, tons_unknown: 1 }).map(
    (c) => c.category,
  );
  expect(order).toEqual(["override", "rate_missing", "edit", "tons_unknown"]);
  for (const lang of ["mr", "hi", "en"] as const) {
    expect(dictionaries[lang]["web.attn.cat.rate_missing"]).toBeTruthy();
    expect(dictionaries[lang]["web.settings.boulder_slip_print"]).toBeTruthy();
    expect(dictionaries[lang]["web.entity.boulder_rates"]).toBeTruthy();
  }
});

it("shows the Diesel log to everyone who may enter diesel, Hide Money logins included, and not to the accountant", () => {
  const ids = (i: Identity) => navFor(i).map((n) => n.id);
  expect(ids(identity({ role: "owner" }))).toContain("diesel");
  expect(ids(identity({ role: "partner" }))).toContain("diesel");
  expect(ids(identity({ role: "operator", hideMoney: true }))).toContain("diesel");
  expect(ids(identity({ role: "accountant" }))).not.toContain("diesel");
  expect(
    ids(
      identity({
        role: "operator",
        plantIds: [P1],
        permissions: { "fuel.create": false },
      }),
    ),
  ).not.toContain("diesel");
});

it("puts diesel efficiency and meter rollback alerts on the attention feed, labelled in every language", () => {
  const order = attentionCategories({ low_stock: 1, meter_rollback: 1, diesel_efficiency: 2, edit: 1 }).map(
    (c) => c.category,
  );
  expect(order).toEqual(["edit", "low_stock", "diesel_efficiency", "meter_rollback"]);
  for (const lang of ["mr", "hi", "en"] as const)
    for (const key of [
      "web.attn.cat.diesel_efficiency",
      "web.attn.cat.meter_rollback",
      "web.attn.code.truck_low_efficiency",
      "web.attn.code.machine_high_consumption",
      "web.attn.code.meter_rollback",
      "web.attn.entity.fuel_entries",
      "web.settings.photo.fuel",
      "web.admin.permission.fuel.create",
      "web.dash.diesel",
      "web.reports.diesel",
      "web.entity.machinery",
    ])
      expect(dictionaries[lang][key], `${lang}/${key}`).toBeTruthy();
});

it("builds the Diesel report workbook with localized headers, plain numbers and blanks for figures that do not exist", () => {
  const data = {
    rows: [
      {
        name: "MH12AB1234",
        kind: "truck" as const,
        litres_milli: 320_000,
        amount_paise: 1_130_000,
        km: 690,
        hours_tenth: null,
        km_per_litre_milli: 2760,
        litres_per_hour_milli: null,
        trips: 4,
        litres_per_trip_milli: 80_000,
        cost_per_trip_paise: 282_500,
      },
      {
        name: "JCB 3DX",
        kind: "machine" as const,
        litres_milli: 200_000,
        amount_paise: 0,
        km: null,
        hours_tenth: 300,
        km_per_litre_milli: null,
        litres_per_hour_milli: 6667,
        trips: 0,
        litres_per_trip_milli: null,
        cost_per_trip_paise: null,
      },
    ],
    totals: { litres_milli: 520_000, amount_paise: 1_130_000 },
  };
  for (const lang of ["en", "mr", "hi"] as const) {
    const [sheet] = dieselSheets(data, translator(lang));
    expect(sheet!.header).toHaveLength(11);
    expect(sheet!.header[0]).toBe(dictionaries[lang]["web.diesel.target"]);
    expect(sheet!.header[2]).toBe(dictionaries[lang]["web.diesel.litres"]);
    expect(sheet!.name).toBe(dictionaries[lang]["web.reports.diesel"]);
    expect(sheet!.rows[0]).toEqual([
      "MH12AB1234",
      dictionaries[lang]["web.diesel.target.truck"],
      320,
      11_300,
      690,
      null,
      2.76,
      null,
      4,
      80,
      2825,
    ]);
    // a machine has no km/L, no trips and no cost per trip; its hours are in hours, not tenths
    expect(sheet!.rows[1]).toEqual([
      "JCB 3DX",
      dictionaries[lang]["web.diesel.target.machine"],
      200,
      0,
      null,
      30,
      null,
      6.667,
      null,
      null,
      null,
    ]);
    expect(sheet!.rows[2]!.slice(0, 4)).toEqual([dictionaries[lang]["challan.total"], null, 520, 11_300]);
  }
  expect(reportCsv(dieselSheets(data, translator("en")))).toContain("MH12AB1234");
});

it("logs in with OTP through /v1/auth/otp/*, with the Mobile Number label in every language", async () => {
  const seen: { path: string; body: unknown }[] = [];
  let verifyAnswer: Record<string, unknown> = { token: "t" };
  const api = createApiClient({
    baseUrl: "https://crusherdesk.example",
    cacheScope: "anonymous",
    fetch: async (url, init) => {
      const path = new URL(String(url)).pathname;
      seen.push({ path, body: JSON.parse(String(init?.body)) });
      return Response.json(path.endsWith("/send") ? { expires_in: 300, resend_in: 60 } : verifyAnswer);
    },
  });
  await expect(sendLoginOtp(api, "+919822012345")).resolves.toEqual({ resendIn: 60 });
  await expect(verifyLoginOtp(api, "+919822012345", "123456")).resolves.toBe("ok");
  verifyAnswer = { twoFactorRedirect: true };
  await expect(verifyLoginOtp(api, "+919822012345", "123456")).resolves.toBe("totp");
  expect(seen[0]).toEqual({ path: "/v1/auth/otp/send", body: { phone: "+919822012345" } });
  expect(seen[1]).toEqual({ path: "/v1/auth/otp/verify", body: { phone: "+919822012345", code: "123456" } });
  expect(dictionaries.mr["login.mobile"]).toBe("मोबाईल नंबर");
  expect(dictionaries.hi["login.mobile"]).toBe("मोबाइल नंबर");
  expect(dictionaries.en["login.mobile"]).toBe("Mobile Number");
  for (const lang of ["mr", "hi", "en"] as const)
    for (const key of ["login.sendOtp", "login.withPassword", "login.withOtp", "login.notRegistered"])
      expect(dictionaries[lang][key], `${lang} ${key}`).toBeTruthy();
});
