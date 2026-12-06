import {
  formatIST,
  formatISTDateTime,
  formatISTTime,
  formatNumber,
  formatPaise,
  formatQuantity,
  type Language,
  translate,
} from "@crusherdesk/i18n";
import { createContext, type ReactNode, useCallback, useContext, useEffect, useMemo, useState } from "react";

const STORAGE_KEY = "crusherdesk.lang";
export const LANGUAGES: readonly Language[] = ["mr", "hi", "en"];

const isLanguage = (v: unknown): v is Language =>
  typeof v === "string" && (LANGUAGES as readonly string[]).includes(v);

function stored(): Language | null {
  try {
    const v = localStorage.getItem(STORAGE_KEY);
    return isLanguage(v) ? v : null;
  } catch {
    return null;
  }
}

/** First visit: the browser's language when it is Marathi or Hindi, otherwise English. */
function browserLanguage(): Language {
  const first = navigator.language.slice(0, 2);
  return first === "mr" || first === "hi" ? first : "en";
}

export type TFunction = (key: string, vars?: Record<string, string | number>) => string;

interface LangContextValue {
  lang: Language;
  setLang: (lang: Language) => void;
  t: TFunction;
  /** What the person picked, or null while the default (Marathi for operators, else the browser) applies. */
  chosen: Language | null;
  /** The language to use until the person picks one; the signed-in session sets it (operators: Marathi). */
  setFallback: (lang: Language | undefined) => void;
}

const LangContext = createContext<LangContextValue | null>(null);

export function LangProvider({ children }: { children: ReactNode }) {
  const [chosen, setChosen] = useState<Language | null>(stored);
  const [fallback, setFallback] = useState<Language | undefined>(undefined);
  const lang = fallback ?? chosen ?? browserLanguage();
  const setLang = useCallback((next: Language) => {
    setChosen(next);
    try {
      localStorage.setItem(STORAGE_KEY, next);
    } catch {
      // private mode: the choice lasts for this tab only
    }
  }, []);
  useEffect(() => {
    document.documentElement.lang = lang === "en" ? "en-IN" : lang;
  }, [lang]);
  const value = useMemo<LangContextValue>(
    () => ({ lang, chosen, setLang, setFallback, t: (key, vars) => translate(lang, key, vars) }),
    [lang, chosen, setLang],
  );
  return <LangContext.Provider value={value}>{children}</LangContext.Provider>;
}

export function useLang(): LangContextValue {
  const ctx = useContext(LangContext);
  if (!ctx) throw new Error("useLang outside LangProvider");
  return ctx;
}

export const useT = (): TFunction => useLang().t;

/** Indian grouping (₹1,00,000), IST dates, brass with up to three decimals. */
export function useFormat() {
  const { lang } = useLang();
  return useMemo(
    () => ({
      paise: formatPaise,
      qty: formatQuantity,
      number: formatNumber,
      date: (v: Date | string | number) => formatIST(v, lang),
      time: (v: Date | string | number) => formatISTTime(v, lang),
      dateTime: (v: Date | string | number) => formatISTDateTime(v, lang),
    }),
    [lang],
  );
}

/** Each language written in its own script, whichever language the screen is in. */
export const languageName = (lang: Language) => translate("en", `lang.${lang}`);
