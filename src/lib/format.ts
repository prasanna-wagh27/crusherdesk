import { getLang } from "./lang";
import type { Lang } from "./types";

const LOCALE: Record<Lang, string> = {
  en: "en-IN",
  mr: "mr-IN-u-nu-latn",
  hi: "hi-IN-u-nu-latn",
};

const inr = new Intl.NumberFormat("en-IN", { maximumFractionDigits: 0 });
const num2 = new Intl.NumberFormat("en-IN", { maximumFractionDigits: 2 });
const num2fixed = new Intl.NumberFormat("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

export function formatINR(n: number) {
  const sign = n < 0 ? "-" : "";
  return `${sign}₹${inr.format(Math.abs(Math.round(n)))}`;
}

/** ₹1.2L / ₹45.3K style for tight places */
export function formatINRShort(n: number) {
  const a = Math.abs(n);
  const sign = n < 0 ? "-" : "";
  if (a >= 1_00_00_000) return `${sign}₹${num2.format(a / 1_00_00_000)}Cr`;
  if (a >= 1_00_000) return `${sign}₹${num2.format(Math.round(a / 1000) / 100)}L`;
  if (a >= 1000) return `${sign}₹${num2.format(Math.round(a / 100) / 10)}K`;
  return formatINR(n);
}

export function formatNum(n: number) {
  return num2.format(n);
}

export function formatQty(n: number) {
  return num2fixed.format(n);
}

export function formatInt(n: number) {
  return inr.format(Math.round(n));
}

export function formatTime(d: string | Date, _lang?: Lang) {
  const date = new Date(d);
  if (getLang() === "mr") {
    // Marathi clock words: सकाळी / दुपारी / संध्याकाळी / रात्री
    const h = date.getHours();
    const part =
      h >= 4 && h < 12 ? "सकाळी" : h >= 12 && h < 16 ? "दुपारी" : h >= 16 && h < 20 ? "संध्याकाळी" : "रात्री";
    const h12 = h % 12 === 0 ? 12 : h % 12;
    return `${part} ${h12}:${String(date.getMinutes()).padStart(2, "0")}`;
  }
  return new Intl.DateTimeFormat(LOCALE[getLang()], { hour: "numeric", minute: "2-digit" }).format(date);
}

export function formatDate(d: string | Date, _lang?: Lang, opts: Intl.DateTimeFormatOptions = {}) {
  return new Intl.DateTimeFormat(LOCALE[getLang()], { day: "numeric", month: "short", ...opts }).format(
    new Date(d),
  );
}

export function formatDateLong(d: string | Date, _lang?: Lang) {
  return new Intl.DateTimeFormat(LOCALE[getLang()], {
    weekday: "long",
    day: "numeric",
    month: "long",
    year: "numeric",
  }).format(new Date(d));
}

export function formatDateTime(d: string | Date, _lang?: Lang) {
  return new Intl.DateTimeFormat(LOCALE[getLang()], {
    day: "numeric",
    month: "short",
    hour: "numeric",
    minute: "2-digit",
  }).format(new Date(d));
}

export function formatWeekday(d: string | Date, _lang?: Lang) {
  return new Intl.DateTimeFormat(LOCALE[getLang()], { weekday: "short" }).format(new Date(d));
}

export function fyLabel(d: Date) {
  const y = d.getFullYear();
  const start = d.getMonth() >= 3 ? y : y - 1;
  return `${String(start).slice(2)}-${String(start + 1).slice(2)}`;
}
