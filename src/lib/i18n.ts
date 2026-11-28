"use client";

import en from "@locales/en.json";
import { useCallback } from "react";
import type { Lang } from "./types";

/*
 * English only for now. All UI strings live in /locales/en.json so more
 * languages can be added later by dropping in another dictionary file.
 */
type Dict = { [k: string]: string | Dict };
const DICT: Dict = en;

function lookup(dict: Dict, key: string): string | undefined {
  let cur: string | Dict | undefined = dict;
  for (const part of key.split(".")) {
    if (cur === undefined || typeof cur === "string") return undefined;
    cur = cur[part];
  }
  return typeof cur === "string" ? cur : undefined;
}

export type TFn = (key: string, vars?: Record<string, string | number>) => string;

export function translate(key: string, vars?: Record<string, string | number>) {
  let s = lookup(DICT, key) ?? key;
  if (vars) for (const [k, v] of Object.entries(vars)) s = s.replaceAll(`{${k}}`, String(v));
  return s;
}

export function useLang(): Lang {
  return "en";
}

export function useT(): TFn {
  return useCallback((key, vars) => translate(key, vars), []);
}
