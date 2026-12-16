import { assertSafeInt, BUSINESS_TZ } from "@crusherdesk/shared";
import en from "./en.json" with { type: "json" };
import hi from "./hi.json" with { type: "json" };
import mr from "./mr.json" with { type: "json" };

export type Language = "en" | "hi" | "mr";
export type Labels = Readonly<Record<string, string>>;
export const operatorLanguage: Language = "mr";
export const dictionaries: Readonly<Record<Language, Labels>> = { en, hi, mr };
const locale = { en: "en-IN", hi: "hi-IN-u-nu-latn", mr: "mr-IN-u-nu-latn" };
const whole = new Intl.NumberFormat("en-IN");
const quantity = new Intl.NumberFormat("en-IN", { maximumFractionDigits: 3 });

export function translate(lang: Language, key: string, vars: Readonly<Record<string, string | number>> = {}) {
  if (lang === "en" && Number(vars.n) === 1) {
    if (key === "common.trips") return "1 trip";
    if (key === "mobile.customers") return "1 customer";
    if (key === "dashboard.customersOwe") return "1 customer owes";
  }
  const dict = dictionaries[lang];
  const value = Object.hasOwn(dict, key) ? dict[key]! : Object.hasOwn(en, key) ? dictionaries.en[key]! : key;
  return value.replace(/\{(\w+)\}/g, (token, name: string) =>
    Object.hasOwn(vars, name) ? String(vars[name]) : token,
  );
}

export const translator =
  (lang: Language) => (key: string, vars?: Readonly<Record<string, string | number>>) =>
    translate(lang, key, vars);

export const formatNumber = (value: number) => quantity.format(value);
export const formatQuantity = (milli: number) => quantity.format(assertSafeInt(milli, "quantity") / 1000);

export function formatPaise(value: number) {
  const exact = BigInt(assertSafeInt(value, "paise"));
  const magnitude = exact < 0n ? -exact : exact;
  const remainder = magnitude % 100n;
  const decimal = remainder === 0n ? "" : `.${String(remainder).padStart(2, "0")}`;
  // Intl gets a Number: Android's Hermes engine throws on a BigInt there, which crashed every screen
  // showing rupees. A safe integer of paise divided by 100 is still exact as a Number.
  return `${exact < 0n ? "-" : ""}₹${whole.format(Number(magnitude / 100n))}${decimal}`;
}

export function formatIST(
  value: Date | string | number,
  lang: Language = "en",
  options: Intl.DateTimeFormatOptions = { day: "numeric", month: "short", year: "numeric" },
) {
  return new Intl.DateTimeFormat(locale[lang], { ...options, timeZone: BUSINESS_TZ }).format(new Date(value));
}

export const formatISTTime = (value: Date | string | number, lang: Language = "en") =>
  formatIST(value, lang, { hour: "numeric", minute: "2-digit" });

export const formatISTDateTime = (value: Date | string | number, lang: Language = "en") =>
  formatIST(value, lang, {
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
