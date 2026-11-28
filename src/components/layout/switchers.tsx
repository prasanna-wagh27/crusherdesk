"use client";
import { CaretDownIcon, FactoryIcon } from "@phosphor-icons/react";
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
          "inline-flex h-11 min-w-0 items-center gap-2 rounded-xl border border-input bg-card px-3 text-[15px] font-semibold outline-none hover:bg-surface focus-visible:ring-2 focus-visible:ring-ring/50",
          className,
        )}
        aria-label={t("plant.label")}
      >
        <FactoryIcon weight="duotone" className="size-5 shrink-0 text-primary" />
        <span className="truncate">{compact ? short(plant) : label(plant)}</span>
        <CaretDownIcon weight="bold" className="ml-auto size-3.5 shrink-0 text-muted-foreground" />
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
