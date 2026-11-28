"use client";
import { ChevronDown, Factory } from "lucide-react";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { useT } from "@/lib/i18n";
import { useApp } from "@/lib/store";
import type { PlantFilter } from "@/lib/types";
import { cn } from "@/lib/utils";

export function PlantSwitcher({ compact, className }: { compact?: boolean; className?: string }) {
  const t = useT();
  const plant = useApp((s) => s.ui.plant);
  const role = useApp((s) => s.ui.role);
  const setPlant = useApp((s) => s.setPlant);
  const options: PlantFilter[] = role === "operator" ? ["p1", "p2"] : ["all", "p1", "p2"];
  const label = (p: PlantFilter) => (p === "all" ? t("plant.all") : t(`plant.${p}`));
  const short = (p: PlantFilter) => (p === "all" ? t("plant.all") : t(`plant.${p}Short`));
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        className={cn(
          "inline-flex h-9 min-w-0 items-center gap-2 rounded-md border border-input bg-card px-2.5 text-sm font-medium outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring/50",
          className,
        )}
        aria-label={t("plant.label")}
      >
        <Factory className="size-4 shrink-0 text-muted-foreground" />
        <span className="truncate">{compact ? short(plant) : label(plant)}</span>
        <ChevronDown className="ml-auto size-4 shrink-0 text-muted-foreground" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-56">
        <DropdownMenuLabel>{t("plant.label")}</DropdownMenuLabel>
        <DropdownMenuRadioGroup value={plant} onValueChange={(v) => setPlant(v as PlantFilter)}>
          {options.map((p) => (
            <DropdownMenuRadioItem key={p} value={p}>
              {label(p)}
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
