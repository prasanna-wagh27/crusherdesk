"use client";
import type * as React from "react";
import { useEffect } from "react";
import { Logo } from "@/components/logo";
import { Toaster } from "@/components/ui/sonner";
import { useLang, useT } from "@/lib/i18n";
import { useApp } from "@/lib/store";
import { BASE_PATH } from "@/lib/utils";
import { AppShell } from "./layout/app-shell";
import { DataLocalizer } from "./layout/data-localizer";
import { LanguagePicker } from "./layout/language-picker";

function Splash() {
  return (
    <div className="grid min-h-dvh place-items-center bg-background">
      <div className="flex flex-col items-center gap-4">
        <Logo className="scale-125" />
        <div className="h-1 w-28 overflow-hidden rounded-full bg-muted">
          <div className="h-full w-1/2 animate-[shimmer_1s_ease-in-out_infinite] rounded-full bg-primary/70" />
        </div>
      </div>
    </div>
  );
}

function LangEffect() {
  const lang = useLang();
  const t = useT();
  useEffect(() => {
    document.documentElement.lang = lang === "en" ? "en-IN" : "mr-IN";
    // Next streams its own <title> in after hydration, so keep ours in place.
    const apply = () => {
      const title = `${t("app.name")} – ${t("app.tagline")}`;
      if (document.title !== title) document.title = title;
    };
    apply();
    const mo = new MutationObserver(apply);
    mo.observe(document.head, { childList: true, subtree: true, characterData: true });
    return () => mo.disconnect();
  }, [lang, t]);
  return null;
}

export function Providers({ children }: { children: React.ReactNode }) {
  const ready = useApp((s) => s.ready);
  useEffect(() => {
    const done = () => useApp.getState().ensureSeeded();
    const r = useApp.persist.rehydrate();
    if (r && typeof (r as Promise<void>).then === "function") (r as Promise<void>).then(done);
    else done();
    if ("serviceWorker" in navigator && process.env.NODE_ENV === "production") {
      navigator.serviceWorker.register(`${BASE_PATH}/sw.js`, { scope: `${BASE_PATH}/` }).catch(() => {});
    }
  }, []);
  if (!ready) return <Splash />;
  return (
    <>
      <LangEffect />
      <AppShell>{children}</AppShell>
      <Toaster />
      <LanguagePicker />
      <DataLocalizer />
    </>
  );
}
