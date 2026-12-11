import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { ApiError, companyCodesRequired } from "@crusherdesk/api-client";
import { dictionaries, translator } from "@crusherdesk/i18n";
import { ERROR_HTTP_STATUS } from "@crusherdesk/shared";
import { expect, it } from "vitest";
import { toPhoneE164 } from "../src/lib/auth.ts";
import { attentionCategories, paymentSplit } from "../src/lib/dashboard.ts";
import { errorText } from "../src/lib/errors.ts";
import { type Identity, identityFromMe } from "../src/lib/identity.ts";
import { canSee, homePath, isActivePath, navFor, navItem } from "../src/lib/nav.ts";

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
  expect(ids(identity({ role: "operator" }))).toEqual(["trips", "customers", "royalty", "stock", "support"]);
  expect(canSee(navItem("dashboard"), identity({ role: "owner", hideMoney: true }))).toBe(false);
  expect(canSee(navItem("billing"), identity({ role: "partner", hideMoney: true }))).toBe(false);
  expect(canSee(navItem("billing"), identity({ role: "accountant" }))).toBe(true);
  expect(canSee(navItem("new-trip"), identity({ role: "accountant" }))).toBe(false);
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
