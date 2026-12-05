"use client";

import en from "@locales/en.json";
import mr from "@locales/mr.json";
import { useCallback } from "react";
import { getLang, setCurrentLang } from "./lang";
import { useApp } from "./store";
import type { Lang } from "./types";

/*
 * English and Marathi. Keys are either dotted paths into en.json
 * ("nav.trips") or the English sentence itself ("Add expense"). The English
 * sentence is always the fallback, so a missing Marathi entry shows English
 * rather than a blank. mr.json is flat: { "nav.trips": "ट्रिप्स", "Add expense": "खर्च नोंदवा" }.
 */
type Dict = { [k: string]: string | Dict };

function flatten(d: Dict, prefix = "", out: Record<string, string> = {}) {
  for (const [k, v] of Object.entries(d)) {
    const key = prefix ? `${prefix}.${k}` : k;
    if (typeof v === "string") out[key] = v;
    else flatten(v, key, out);
  }
  return out;
}

const EN = flatten(en as Dict);
const MR = mr as Record<string, string>;

export type TFn = (key: string, vars?: Record<string, string | number>) => string;

export function translate(key: string, vars?: Record<string, string | number>) {
  let s = (getLang() === "mr" ? MR[key] : undefined) ?? EN[key] ?? key;
  if (vars) for (const [k, v] of Object.entries(vars)) s = s.replaceAll(`{${k}}`, String(v));
  return s;
}

/** Current language. Also keeps the plain helpers (dates, toasts) in sync. */
export function useLang(): Lang {
  const lang = useApp((s) => s.ui.lang);
  const l: Lang = lang === "mr" ? "mr" : "en";
  setCurrentLang(l);
  return l;
}

export function useT(): TFn {
  const lang = useLang();
  // biome-ignore lint/correctness/useExhaustiveDependencies: new function identity on language change re-renders memoised children
  return useCallback((key, vars) => translate(key, vars), [lang]);
}
