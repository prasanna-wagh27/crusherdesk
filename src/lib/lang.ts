import type { Lang } from "./types";

/*
 * The language currently shown. Kept outside React so plain helpers
 * (date formatting, toasts, CSV export) can read it. The store is the
 * source of truth; `useLang()` mirrors it here on every render.
 */
let current: Lang = "en";

export function getLang(): Lang {
  return current;
}

export function setCurrentLang(lang: Lang) {
  current = lang === "mr" ? "mr" : "en";
}
