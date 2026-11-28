"use client";
import { FlaskConical, RotateCcw, UserCog, WifiOff } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Switch } from "@/components/ui/switch";
import { useT } from "@/lib/i18n";
import { useApp } from "@/lib/store";
import type { Role } from "@/lib/types";
import { cn } from "@/lib/utils";

export function DemoPill({ raised }: { raised?: boolean }) {
  const t = useT();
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
          "no-print fixed right-3 z-40 inline-flex h-8 items-center gap-1.5 rounded-md border border-input bg-card px-2.5 text-xs font-semibold text-muted-foreground shadow-sm hover:bg-muted md:right-5 md:bottom-5",
          raised ? "bottom-[calc(96px+env(safe-area-inset-bottom))]" : "bottom-[calc(84px+env(safe-area-inset-bottom))]",
        )}
      >
        <FlaskConical className="size-3.5" />
        {t("demo.pill")}
        {offline && <span className="size-2 rounded-full bg-warning animate-pulse-dot" />}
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
                <UserCog className="size-4 text-muted-foreground" />
                {t("demo.role")}
              </p>
              <div className="grid grid-cols-2 gap-2">
                {(["owner", "operator"] as Role[]).map((r) => (
                  <button
                    key={r}
                    type="button"
                    onClick={() => setRole(r)}
                    className={cn(
                      "h-11 rounded-md border text-sm font-medium",
                      role === r ? "border-primary bg-primary-soft text-primary" : "bg-card",
                    )}
                  >
                    {t(`role.${r}`)}
                  </button>
                ))}
              </div>
            </div>
            <label className="flex min-h-14 items-center justify-between gap-3 rounded-md border bg-card px-4">
              <span className="flex items-center gap-3">
                <WifiOff className="size-5 text-muted-foreground" />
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
              <RotateCcw />
              {t("demo.reset")}
            </Button>
          </div>
        </SheetContent>
      </Sheet>
    </>
  );
}
