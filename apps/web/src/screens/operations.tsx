import { type ApiClient, ApiError } from "@crusherdesk/api-client";
import { apiQuery } from "@crusherdesk/api-client/query";
import { CaretDownIcon } from "@phosphor-icons/react";
import { useQuery } from "@tanstack/react-query";
import { useId, useState } from "react";
import {
  Button,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
  EmptyState,
  Field,
  Input,
} from "@/components/ui/index.ts";
import { errorText } from "@/lib/errors.ts";
import { useT } from "@/lib/i18n.tsx";
import type { PlantInfo } from "@/lib/identity.ts";
import { useReady } from "@/lib/session.tsx";

type Master = Parameters<ApiClient["searchMasters"]>[0];
type Filter = Parameters<ApiClient["searchMasters"]>[1];
export type Choice = { id: string; label: string };

export function Select({
  label,
  value,
  options,
  onChange,
  placeholder,
}: {
  label: string;
  value: string;
  options: readonly Choice[];
  onChange: (id: string) => void;
  placeholder?: string;
}) {
  const id = useId();
  return (
    <Field label={label} htmlFor={id}>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button id={id} variant="outline" size="lg" className="w-full justify-between">
            {options.find((option) => option.id === value)?.label ?? placeholder}
            <CaretDownIcon aria-hidden="true" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start">
          <DropdownMenuRadioGroup value={value} onValueChange={onChange}>
            {placeholder && <DropdownMenuRadioItem value="">{placeholder}</DropdownMenuRadioItem>}
            {options.map((option) => (
              <DropdownMenuRadioItem key={option.id} value={option.id}>
                {option.label}
              </DropdownMenuRadioItem>
            ))}
          </DropdownMenuRadioGroup>
        </DropdownMenuContent>
      </DropdownMenu>
    </Field>
  );
}

export function PlantField({
  plants,
  value,
  onChange,
}: {
  plants: PlantInfo[];
  value: string;
  onChange: (id: string) => void;
}) {
  const t = useT();
  if (plants.length < 2) return null;
  return (
    <Select
      label={t("plant.label")}
      value={value}
      onChange={onChange}
      options={plants.map((p) => ({ id: p.id, label: p.name }))}
    />
  );
}

export function MasterPicker({
  entity,
  label,
  selected,
  filters,
  option,
  onSelect,
}: {
  entity: Master;
  label: string;
  selected: Choice | null;
  filters?: Filter;
  option: (row: Record<string, unknown>) => Choice;
  onSelect: (row: Record<string, unknown> | null) => void;
}) {
  const id = useId();
  const t = useT();
  const { api } = useReady();
  const [search, setSearch] = useState("");
  const q = search.trim() || undefined;
  const result = useQuery({
    ...apiQuery(api, ["masters", entity, filters, q], (a, opts) =>
      a.searchMasters(entity, { ...filters, q, limit: 12 }, opts),
    ),
    enabled: !selected,
  });
  if (selected)
    return (
      <Field label={label} htmlFor={id}>
        <Button
          id={id}
          type="button"
          variant="outline"
          size="xl"
          onClick={() => {
            setSearch("");
            onSelect(null);
          }}
        >
          {selected.label} <span className="sr-only">{t("web.ops.change")}</span>
        </Button>
      </Field>
    );
  return (
    <Field label={label} htmlFor={id}>
      <Input
        id={id}
        className="h-14"
        value={search}
        maxLength={60}
        onChange={(e) => setSearch(e.target.value)}
      />
      <div className="mt-2 flex flex-wrap gap-2">
        {result.data?.rows.map((row) => {
          const item = option(row);
          return (
            <Button key={item.id} type="button" variant="outline" size="xl" onClick={() => onSelect(row)}>
              {item.label}
            </Button>
          );
        })}
      </div>
      {result.isPending && <p role="status">{t("web.working")}</p>}
      {result.isError && <p role="alert">{errorText(t, result.error)}</p>}
      {result.data?.rows.length === 0 && (
        <p className="text-sm text-muted-foreground">{t("web.ops.noMatches")}</p>
      )}
    </Field>
  );
}

export const namedChoice = (row: Record<string, unknown>): Choice => ({
  id: String(row.id),
  label: String(row.name),
});

export function QueryFailure({ error, retry }: { error: unknown; retry?: () => void }) {
  const t = useT();
  return (
    <EmptyState
      title={errorText(t, error)}
      action={
        retry && (
          <Button type="button" variant="outline" onClick={retry}>
            {t("web.ops.retry")}
          </Button>
        )
      }
    />
  );
}

/** Convert form decimals to exact integer paise or milli-units without floating point rounding. */
export function scaled(value: string, decimals: 0 | 1 | 2 | 3): number | undefined {
  if (!/^\d+(\.\d+)?$/.test(value)) return undefined;
  const [whole, fraction = ""] = value.split(".");
  if (fraction.length > decimals) return undefined;
  const integer = Number(whole + fraction.padEnd(decimals, "0"));
  return Number.isSafeInteger(integer) ? integer : undefined;
}

export const invalidInput = () => new ApiError(422, "validation", "errors.validation", {}, "", null);

export function savePdf(bytes: ArrayBuffer, name: string) {
  const url = URL.createObjectURL(new Blob([bytes], { type: "application/pdf" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = `${name}.pdf`;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
