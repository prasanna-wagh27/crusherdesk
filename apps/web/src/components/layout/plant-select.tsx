import { CaretDownIcon, FactoryIcon } from "@phosphor-icons/react";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu.tsx";
import { useT } from "@/lib/i18n.tsx";
import { usePlant } from "@/lib/plant.tsx";
import { useReady } from "@/lib/session.tsx";
import { cn } from "@/lib/utils.ts";

/** All plants of the login, or one. A login with a single plant just sees its name. */
export function PlantSelect({ className }: { className?: string }) {
  const t = useT();
  const { identity } = useReady();
  const { choice, setChoice, plants } = usePlant();
  const label =
    choice === "all"
      ? identity.plants.length > 1
        ? t("plant.all")
        : (plants[0]?.name ?? "")
      : (plants[0]?.name ?? "");
  const pill = cn(
    "inline-flex h-11 min-w-0 items-center gap-2 rounded-xl border border-input bg-card px-3 text-[15px] font-semibold",
    className,
  );
  if (identity.plants.length <= 1) {
    return (
      <span className={pill}>
        <FactoryIcon weight="duotone" className="size-5 shrink-0 text-primary" />
        <span className="truncate">{label}</span>
      </span>
    );
  }
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        aria-label={t("plant.label")}
        className={cn(pill, "outline-none hover:bg-surface focus-visible:ring-2 focus-visible:ring-ring/50")}
      >
        <FactoryIcon weight="duotone" className="size-5 shrink-0 text-primary" />
        <span className="truncate">{label}</span>
        <CaretDownIcon weight="bold" className="ml-auto size-3.5 shrink-0 text-muted-foreground" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-60">
        <DropdownMenuLabel>{t("plant.label")}</DropdownMenuLabel>
        <DropdownMenuRadioGroup value={choice} onValueChange={setChoice}>
          <DropdownMenuRadioItem value="all">{t("plant.all")}</DropdownMenuRadioItem>
          {identity.plants.map((p) => (
            <DropdownMenuRadioItem key={p.id} value={p.id}>
              {p.name}
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
