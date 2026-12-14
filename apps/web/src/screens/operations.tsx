import { type ApiClient, ApiError, type RequestOptions } from "@crusherdesk/api-client";
import { apiQuery, apiQueryKey } from "@crusherdesk/api-client/query";
import { CaretDownIcon } from "@phosphor-icons/react";
import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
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
  useFieldError,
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
  name,
  value,
  options,
  onChange,
  placeholder,
}: {
  label: string;
  /** Matched against the fields a validation error names. */
  name?: string;
  value: string;
  options: readonly Choice[];
  onChange: (id: string) => void;
  placeholder?: string;
}) {
  const id = useId();
  const invalid = Boolean(useFieldError(name));
  return (
    <Field label={label} htmlFor={id} name={name}>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button
            id={id}
            variant="outline"
            size="lg"
            className="w-full justify-between"
            aria-invalid={invalid || undefined}
          >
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
  name,
  selected,
  filters,
  option,
  onSelect,
}: {
  entity: Master;
  label: string;
  /** Matched against the fields a validation error names. */
  name?: string;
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
      <Field label={label} htmlFor={id} name={name}>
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
    <Field label={label} htmlFor={id} name={name}>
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

/** Offset of the page after `loaded` full pages, or undefined when the server said there is no more. */
export const nextOffset = (last: { has_more: boolean }, loaded: number, limit: number) =>
  last.has_more ? loaded * limit : undefined;

/** A list read page by page ("Load more"); pages stay in one cache entry so totals cover all loaded rows. */
export function usePagedList<P extends { has_more: boolean }>(
  key: readonly unknown[],
  limit: number,
  page: (api: ApiClient, offset: number, options: RequestOptions) => Promise<P>,
  enabled = true,
) {
  const { api } = useReady();
  return useInfiniteQuery({
    queryKey: apiQueryKey(api, key),
    queryFn: ({ pageParam, signal }) => page(api, pageParam, { signal }),
    initialPageParam: 0,
    getNextPageParam: (last, pages) => nextOffset(last, pages.length, limit),
    enabled,
  });
}

export function LoadMore({
  list,
}: {
  list: { hasNextPage: boolean; isFetchingNextPage: boolean; fetchNextPage: () => unknown };
}) {
  const t = useT();
  if (!list.hasNextPage) return null;
  return (
    <Button
      type="button"
      variant="outline"
      className="w-full sm:w-auto sm:justify-self-start"
      disabled={list.isFetchingNextPage}
      onClick={() => list.fetchNextPage()}
    >
      {t(list.isFetchingNextPage ? "web.working" : "web.ops.loadMore")}
    </Button>
  );
}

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

/** Exact inverse of `scaled`: 1800 with 2 decimals → "18", 250 → "2.5", 5 → "0.05". */
export function unscaled(value: number, decimals: 0 | 1 | 2 | 3): string {
  if (!Number.isSafeInteger(value)) return "";
  const digits = String(Math.abs(value)).padStart(decimals + 1, "0");
  const whole = digits.slice(0, digits.length - decimals);
  const fraction = digits.slice(digits.length - decimals).replace(/0+$/, "");
  return `${value < 0 ? "-" : ""}${whole}${fraction ? `.${fraction}` : ""}`;
}

/**
 * A typed amount (a percent, brass) as an exact integer in its stored unit, within [min, max] of that
 * unit: "18" % → 1800 basis points, "2.5" brass → 2500 milli-brass. Spaces and a trailing % are ignored.
 */
export function scaledIn(
  text: string,
  decimals: 0 | 1 | 2 | 3,
  min: number,
  max = Number.MAX_SAFE_INTEGER,
): number | undefined {
  const result = scaled(text.replace(/\s|%$/g, ""), decimals);
  return result !== undefined && result >= min && result <= max ? result : undefined;
}

/**
 * A form refused before it reaches the server, in the server's validation shape. `fields` are the
 * form names to highlight, either a list or a map of field → its own reason; `keys` are reasons with
 * a sentence of their own (see errors.ts).
 */
export function invalidInput(
  fields: readonly string[] | Readonly<Record<string, string>> = [],
  keys: readonly string[] = [],
) {
  const perField = Array.isArray(fields) ? {} : (fields as Readonly<Record<string, string>>);
  const names = Array.isArray(fields) ? [...fields] : Object.keys(fields);
  const reasons = [...new Set([...keys, ...Object.values(perField).filter(Boolean)])];
  return new ApiError(
    422,
    "validation",
    "errors.validation",
    { fields: names, keys: reasons, fieldKeys: { ...perField } },
    "",
    null,
  );
}

export function savePdf(bytes: ArrayBuffer, name: string) {
  const url = URL.createObjectURL(new Blob([bytes], { type: "application/pdf" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = `${name}.pdf`;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
