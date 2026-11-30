"use client";
import {
  ArrowCounterClockwiseIcon,
  FlaskIcon,
  TranslateIcon,
  UserGearIcon,
  WifiSlashIcon,
} from "@phosphor-icons/react";
import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Switch } from "@/components/ui/switch";
import { useLang, useT } from "@/lib/i18n";
import { useApp } from "@/lib/store";
import type { Role } from "@/lib/types";
import { cn } from "@/lib/utils";

export function DemoPill({ inline }: { inline?: boolean }) {
  const t = useT();
  const lang = useLang();
  const setLang = useApp((s) => s.setLang);
  const [open, setOpen] = useState(false);
  const role = useApp((s) => s.ui.role);
  const offline = useApp((s) => s.ui.offline);
  const setRole = useApp((s) => s.setRole);
  const setOffline = useApp((s) => s.setOffline);
  const resetDemo = useApp((s) => s.resetDemo);

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className={cn(
          "no-print inline-flex items-center gap-1.5 rounded-xl border border-input bg-card font-semibold text-body hover:bg-surface",
          inline
            ? "relative size-11 justify-center md:hidden"
            : "fixed right-6 bottom-6 z-40 hidden h-10 px-3.5 text-sm shadow-[0_4px_12px_rgba(0,0,0,0.08)] md:inline-flex",
        )}
      >
        <FlaskIcon className={inline ? "size-5" : "size-4"} />
        {inline ? <span className="sr-only">{t("demo.pill")}</span> : t("demo.pill")}
        {offline && (
          <span
            className={cn(
              "size-2 rounded-full bg-warning animate-pulse-dot",
              inline && "absolute top-1.5 right-1.5",
            )}
          />
        )}
      </button>
      <Sheet open={open} onOpenChange={setOpen}>
        <SheetContent side="bottom">
          <SheetHeader>
            <SheetTitle>{t("demo.title")}</SheetTitle>
            <SheetDescription>{t("demo.note")}</SheetDescription>
          </SheetHeader>
          <div className="flex flex-col gap-5 overflow-y-auto px-4 pb-6 md:px-5">
            <div className="flex flex-col gap-2">
              <p className="flex items-center gap-2 text-sm font-semibold">
                <UserGearIcon className="size-4 text-muted-foreground" />
                {t("demo.role")}
              </p>
              <div className="grid grid-cols-2 gap-2">
                {(["owner", "operator"] as Role[]).map((r) => (
                  <button
                    key={r}
                    type="button"
                    onClick={() => setRole(r)}
                    className={cn(
                      "h-12 rounded-xl border text-[15px] font-semibold",
                      role === r ? "border-primary bg-primary-soft text-primary" : "bg-card",
                    )}
                  >
                    {t(`role.${r}`)}
                  </button>
                ))}
              </div>
            </div>
            <div className="flex flex-col gap-2">
              <p className="flex items-center gap-2 text-sm font-semibold">
                <TranslateIcon className="size-4 text-muted-foreground" />
                {t("demo.language")}
              </p>
              <div className="grid grid-cols-2 gap-2">
                {(
                  [
                    ["en", "English"],
                    ["mr", "मराठी"],
                  ] as const
                ).map(([l, name]) => (
                  <button
                    key={l}
                    type="button"
                    onClick={() => setLang(l)}
                    className={cn(
                      "h-12 rounded-xl border text-[15px] font-semibold",
                      lang === l ? "border-primary bg-primary-soft text-primary" : "bg-card",
                    )}
                  >
                    {name}
                  </button>
                ))}
              </div>
            </div>
            <label className="flex min-h-16 items-center justify-between gap-3 rounded-2xl bg-surface px-4">
              <span className="flex items-center gap-3">
                <WifiSlashIcon className="size-5 text-muted-foreground" />
                <span>
                  <span className="block text-sm font-semibold">{t("demo.offline")}</span>
                  <span className="block text-xs text-muted-foreground">{t("demo.offlineSub")}</span>
                </span>
              </span>
              <Switch checked={offline} onCheckedChange={setOffline} />
            </label>
            <Button
              variant="outline"
              size="lg"
              onClick={() => {
                if (window.confirm(t("demo.resetConfirm"))) {
                  resetDemo();
                  setOpen(false);
                  toast.success(t("demo.resetDone"));
                }
              }}
            >
              <ArrowCounterClockwiseIcon />
              {t("demo.reset")}
            </Button>
          </div>
        </SheetContent>
      </Sheet>
    </>
  );
}
