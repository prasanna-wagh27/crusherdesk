import { expect, it } from "vitest";
import {
  dictionaries,
  formatIST,
  formatISTDateTime,
  formatISTTime,
  formatNumber,
  formatPaise,
  formatQuantity,
  operatorLanguage,
  translate,
  translator,
} from "../src/index.ts";

it("keeps the demo wording and localizes cabins in the three languages", () => {
  expect(operatorLanguage).toBe("mr");
  expect(dictionaries.en["nav.newTrip"]).toBe("New trip");
  expect(translate("mr", "cabin.chip.discount")).toBe("+ सवलत");
  expect(translate("mr", "cabin.waiting", { count: 5 })).toBe("इंटरनेटची वाट पाहत आहे (5)");
  expect(translator("hi")("cabin.waiting", { count: 2 })).toBe("इंटरनेट का इंतज़ार है (2)");
  expect(translate("hi", "untranslated")).toBe("untranslated");
  expect(translate("mr", "cabin.waiting")).toContain("{count}");
  expect(translate("hi", "toString")).toBe("toString");
});

it("names the gate amount without implying cash, since both Cash and UPI are offered", () => {
  expect(translate("mr", "cabin.number.gate")).toBe("रक्कम जमा");
  expect(translate("hi", "cabin.number.gate")).toBe("रकम जमा");
  expect(translate("mr", "cabin.number.gate")).not.toContain("रोख");
});

it("formats exact paise and Indian quantities", () => {
  expect(formatPaise(10_000_000)).toBe("₹1,00,000");
  expect(formatPaise(-5)).toBe("-₹0.05");
  expect(formatPaise(Number.MAX_SAFE_INTEGER)).toBe("₹9,00,71,99,25,47,409.91");
  expect(() => formatPaise(1.5)).toThrow();
  expect(formatNumber(123456)).toBe("1,23,456");
  expect(formatQuantity(3505)).toBe("3.505");
});

it("keeps date and time in IST at a day boundary", () => {
  const instant = "2026-03-31T18:30:00Z";
  expect(formatIST(instant)).toBe("1 Apr 2026");
  expect(formatISTTime(instant)).toMatch(/12:00\s*am/i);
  expect(formatISTDateTime(instant, "hi")).toContain("1 अप्रैल 2026");
  expect(formatIST(instant, "en", { day: "numeric", timeZone: "UTC" })).toBe("1");
});

it("preserves demo catalog keys and formatting placeholders in all three locales", () => {
  const keys = Object.keys(dictionaries.en).sort();
  const tokens = (value: string) => (value.match(/\{\w+\}/g) ?? []).sort();
  for (const language of ["mr", "hi"] as const) {
    expect(Object.keys(dictionaries[language]).sort()).toEqual(keys);
    for (const key of keys)
      expect(tokens(dictionaries[language][key]!), `${language}/${key}`).toEqual(
        tokens(dictionaries.en[key]!),
      );
  }
});

it("ships no demo-only strings in the shared catalogs (apps/demo keeps its own)", () => {
  for (const language of ["en", "mr", "hi"] as const) {
    const keys = Object.keys(dictionaries[language]);
    expect(
      keys.filter((k) => k.startsWith("demo.")),
      language,
    ).toEqual([]);
    for (const k of [
      "trips.pinHint",
      "trips.pinWrong",
      "common.notInDemo",
      "scan.sample",
      "scan.demoMismatch",
    ])
      expect(keys).not.toContain(k);
    const text = Object.values(dictionaries[language]).join("\n");
    expect(text).not.toMatch(/\bdemo\b|डेमो/i);
  }
});

it("formats rupees without handing a BigInt to Intl (Android's Hermes throws on it)", () => {
  // `format` is a getter on the prototype; swap in one that refuses a BigInt, like Hermes does.
  const proto = Intl.NumberFormat.prototype;
  const original = Object.getOwnPropertyDescriptor(proto, "format")!;
  Object.defineProperty(proto, "format", {
    configurable: true,
    get(this: Intl.NumberFormat) {
      const real = original.get!.call(this) as (value: number) => string;
      return (value: unknown) => {
        if (typeof value !== "number") throw new TypeError("Cannot convert BigInt to number");
        return real(value);
      };
    },
  });
  try {
    expect(formatPaise(262650100)).toBe("₹26,26,501");
    expect(formatPaise(-12345)).toBe("-₹123.45");
    expect(formatPaise(Number.MAX_SAFE_INTEGER)).toBe("₹9,00,71,99,25,47,409.91");
  } finally {
    Object.defineProperty(proto, "format", original);
  }
});

it("uses singular counts for a single trip or customer", () => {
  expect(translate("en", "common.trips", { n: 1 })).toBe("1 trip");
  expect(translate("en", "mobile.customers", { n: 1 })).toBe("1 customer");
  expect(translate("en", "common.trips", { n: 0 })).toBe("0 trips");
  expect(translate("en", "mobile.customers", { n: 2 })).toBe("2 customers");
});

it("names every trip edit, Bin and restore reason in all three languages", async () => {
  const { TRIP_BIN_REASONS, TRIP_EDIT_REASONS, TRIP_RESTORE_REASONS } = await import("@crusherdesk/shared");
  const codes = [
    ...TRIP_EDIT_REASONS,
    ...TRIP_BIN_REASONS,
    ...TRIP_RESTORE_REASONS,
    "not_given",
    "rate_filled",
  ];
  for (const lang of ["mr", "hi", "en"] as const)
    for (const code of codes)
      expect(translate(lang, `tripChange.reason.${code}`), `${lang} ${code}`).not.toContain(".");
  expect(translate("mr", "tripChange.reason.duplicate_entry")).toBe("दुहेरी नोंद");
  expect(translate("hi", "tripChange.binConfirm")).toBe("बिन में डालें");
});
