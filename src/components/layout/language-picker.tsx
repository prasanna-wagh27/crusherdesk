"use client";
import { CheckCircleIcon, TranslateIcon } from "@phosphor-icons/react";
import { useEffect, useState } from "react";
import { Logo } from "@/components/logo";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useLang } from "@/lib/i18n";
import { useApp } from "@/lib/store";
import type { Lang } from "@/lib/types";
import { cn } from "@/lib/utils";

const ASKED_KEY = "crusherdesk-lang-asked";

const OPTIONS: { lang: Lang; name: string; sub: string }[] = [
  { lang: "en", name: "English", sub: "Continue in English" },
  { lang: "mr", name: "मराठी", sub: "मराठीत सुरू ठेवा" },
];

function wasAsked() {
  try {
    return sessionStorage.getItem(ASKED_KEY) === "1";
  } catch {
    return false;
  }
}

/**
 * Asks for a language every time the demo is opened (once per browser tab
 * session, so moving between screens or reloading does not ask again).
 * Shown in both languages because the person has not chosen one yet.
 */
export function LanguagePicker() {
  const lang = useLang();
  const setLang = useApp((s) => s.setLang);
  const [open, setOpen] = useState(false);

  useEffect(() => {
    if (!wasAsked()) setOpen(true);
  }, []);

  const choose = (l: Lang) => {
    setLang(l);
    try {
      sessionStorage.setItem(ASKED_KEY, "1");
    } catch {}
    setOpen(false);
  };

  return (
    <Dialog open={open}>
      <DialogContent
        hideClose
        className="max-w-md"
        onEscapeKeyDown={(e) => e.preventDefault()}
        onInteractOutside={(e) => e.preventDefault()}
      >
        <DialogHeader className="items-center gap-3 pr-0 text-center">
          <Logo />
          <DialogTitle className="mt-1 text-xl">
            Choose your language <span className="text-muted-foreground">·</span> भाषा निवडा
          </DialogTitle>
          <DialogDescription className="text-[15px]">
            You can change this any time from the demo menu.
            <br />
            हे तुम्ही डेमो मेनूमधून केव्हाही बदलू शकता.
          </DialogDescription>
        </DialogHeader>
        <div className="grid gap-3">
          {OPTIONS.map((o) => {
            const selected = o.lang === lang;
            return (
              <button
                key={o.lang}
                type="button"
                onClick={() => choose(o.lang)}
                className={cn(
                  "flex min-h-[72px] items-center gap-3 rounded-2xl border px-4 text-left outline-none focus-visible:ring-2 focus-visible:ring-ring/50",
                  selected ? "border-primary bg-primary-soft" : "bg-card hover:bg-surface",
                )}
              >
                <span
                  className={cn(
                    "grid size-11 shrink-0 place-items-center rounded-xl",
                    selected ? "bg-primary text-primary-foreground" : "bg-muted text-muted-foreground",
                  )}
                >
                  <TranslateIcon weight="bold" className="size-5" />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block text-lg leading-snug font-semibold">{o.name}</span>
                  <span className="block text-sm leading-snug text-muted-foreground">{o.sub}</span>
                </span>
                {selected && <CheckCircleIcon weight="fill" className="size-6 shrink-0 text-primary" />}
              </button>
            );
          })}
        </div>
      </DialogContent>
    </Dialog>
  );
}
