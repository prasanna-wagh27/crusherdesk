import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { dictionaries } from "@crusherdesk/i18n";
import { ERROR_HTTP_STATUS } from "@crusherdesk/shared";
import { expect, it } from "vitest";
import { toPhoneE164 } from "../src/lib/auth.ts";
import { attentionCategories, paymentSplit } from "../src/lib/dashboard.ts";
import { type Identity, IdentityCollector } from "../src/lib/identity.ts";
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

it("builds an identity from pulled rows and keeps paging until plants and settings arrive", () => {
  const c = new IdentityCollector("u");
  c.add({ memberships: [{ userId: "u", role: "partner", plantIds: [P1], hideMoney: true }] });
  expect(c.found).toBe(true);
  expect(c.complete).toBe(false);
  c.add({
    plants: [{ id: P1, name: "Chakan", code: "A1", mode: "brass_only" }],
    plant_settings: [{ plantId: P1, paper: "a4", copies: 2, printAmounts: true }],
  });
  expect(c.complete).toBe(true);
  const id = c.build()!;
  expect(id).toMatchObject({ role: "partner", hideMoney: true, plantIds: [P1] });
  expect(id.plants[0]).toMatchObject({ name: "Chakan", mode: "brass_only" });
  expect(id.settings[P1]).toMatchObject({ paper: "a4", copies: 2, printAmounts: true });
  expect(new IdentityCollector("u").build()).toBeNull();
});

it("treats an unknown role as operator", () => {
  const c = new IdentityCollector("u");
  c.add({ memberships: [{ userId: "u", role: "wizard", plantIds: [] }] });
  expect(c.build()!.role).toBe("operator");
});

it("shows each role its own menu and hides money screens from Hide Money logins", () => {
  const ids = (i: Identity) => navFor(i).map((n) => n.id);
  expect(ids(identity({ role: "owner" }))).toContain("dashboard");
  expect(ids(identity({ role: "partner" }))).not.toContain("settings"); // "if_allowed" off by default
  expect(ids(identity({ role: "partner", permissions: { settings: true } }))).toContain("settings");
  expect(ids(identity({ role: "accountant" }))).toEqual(expect.arrayContaining(["cashbook", "reports"]));
  expect(ids(identity({ role: "accountant" }))).not.toContain("dashboard");
  expect(ids(identity({ role: "operator" }))).toEqual(["trips", "customers", "royalty"]);
  expect(canSee(navItem("dashboard"), identity({ role: "owner", hideMoney: true }))).toBe(false);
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
  for (const lang of ["en", "hi", "mr"] as const)
    expect([...used].filter((k) => !(k in dictionaries[lang]))).toEqual([]);
});
