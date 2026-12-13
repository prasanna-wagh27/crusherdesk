import { ApiError, type SyncOperation } from "@crusherdesk/api-client";
import { apiQueryKey } from "@crusherdesk/api-client/query";
import { ERROR_HTTP_STATUS, newId } from "@crusherdesk/shared";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { type ReactNode, useEffect, useId, useRef } from "react";
import {
  Button,
  type Column,
  DataTable,
  EmptyState,
  Field,
  FieldErrors,
  FormDrawer,
  Input,
} from "@/components/ui/index.ts";
import { errorText } from "@/lib/errors.ts";
import { useT } from "@/lib/i18n.tsx";
import { useReady } from "@/lib/session.tsx";
import { QueryFailure } from "./operations.tsx";
import { uploadRecordProof } from "./proof.tsx";

/** A screen keeps one op ID across transport retries. Server refusals are final for that ID. */
export function useSaveRecords(keys: readonly (readonly unknown[])[], onSaved: () => void, proof?: File) {
  const { api } = useReady();
  const cache = useQueryClient();
  const pending = useRef<SyncOperation[] | undefined>(undefined);
  const refresh = () =>
    Promise.all(keys.map((key) => cache.invalidateQueries({ queryKey: apiQueryKey(api, key) })));
  const save = useMutation({
    mutationFn: async (ops: SyncOperation[]) => {
      pending.current ??= ops;
      if (proof) await uploadRecordProof(api, pending.current, proof);
      const { results } = await api.push(pending.current);
      if (results.length !== pending.current.length) throw new Error("Missing sync result");
      pending.current = undefined;
      const rejected = results.filter((row) => row.status === "rejected");
      if (rejected.length) {
        await refresh();
        const code = rejected[0]?.code ?? "internal";
        throw new ApiError(
          ERROR_HTTP_STATUS[code],
          code,
          `errors.${code}`,
          {
            applied: results.length - rejected.length,
            refused: rejected.length,
          },
          "",
          null,
        );
      }
    },
    onSuccess: async () => {
      await refresh();
      onSaved();
    },
  });
  const partial =
    save.error instanceof ApiError &&
    typeof save.error.details.applied === "number" &&
    save.error.details.applied > 0;
  return { ...save, retrying: pending.current !== undefined, partial };
}

export const upsert = (
  entity: string,
  payload: Record<string, unknown>,
  id = newId(),
  version?: number,
): SyncOperation => ({
  op_id: newId(),
  entity,
  entity_id: id,
  action: "upsert",
  payload,
  base_version: version,
});

export function RecordDrawer({
  title,
  action,
  busy,
  error,
  onClose,
  onSave,
  children,
}: {
  title: string;
  action?: string;
  busy?: boolean;
  error?: unknown;
  onClose: () => void;
  onSave?: (form: FormData) => void;
  children: ReactNode;
}) {
  const t = useT();
  const id = useId();
  const form = useRef<HTMLFormElement>(null);
  const partial =
    error instanceof ApiError && typeof error.details.applied === "number" && error.details.applied > 0;
  // Take the person to the first field the error names.
  useEffect(() => {
    if (error) form.current?.querySelector<HTMLElement>("[aria-invalid='true']")?.focus();
  }, [error]);
  return (
    <FormDrawer
      open
      title={title}
      onOpenChange={(open) => {
        if (!open && !busy) onClose();
      }}
      footer={
        onSave && (
          <Button type="submit" form={id} size="lg" className="w-full" disabled={busy}>
            {busy ? t("web.working") : (action ?? t("web.work.save"))}
          </Button>
        )
      }
    >
      {onSave ? (
        <form
          ref={form}
          id={id}
          className="grid gap-4"
          onSubmit={(event) => {
            event.preventDefault();
            if (!busy) onSave(new FormData(event.currentTarget));
          }}
        >
          <FieldErrors error={error}>{children}</FieldErrors>
        </form>
      ) : (
        children
      )}
      {Boolean(error) && (
        <p role="alert" className="mt-3 text-danger-strong">
          {partial
            ? t("web.work.partial", {
                saved: Number(error.details.applied),
                refused: Number(error.details.refused),
              })
            : errorText(t, error)}
        </p>
      )}
    </FormDrawer>
  );
}

export function TextField({
  name,
  label,
  error,
  ...props
}: {
  name: string;
  label: ReactNode;
  /** Shown under the field, which is then marked invalid (as is a field a FieldErrors error names). */
  error?: ReactNode;
} & Omit<React.ComponentProps<typeof Input>, "name" | "id">) {
  const id = useId();
  return (
    <Field label={label} htmlFor={id} error={error} name={name}>
      <Input id={id} name={name} {...props} />
    </Field>
  );
}

export const value = (form: FormData, key: string) => String(form.get(key) ?? "").trim();

export function Rows<T>({
  columns,
  rows,
  rowKey,
  loading,
  error,
  stacked,
  mobileRow,
}: {
  columns: Column<T>[];
  rows: readonly T[];
  rowKey: (row: T) => string;
  loading?: boolean;
  error?: unknown;
  /** Phone layout made from the columns (see stackedRow), so row buttons stay on screen. */
  stacked?: boolean;
  mobileRow?: (row: T) => ReactNode;
}) {
  const t = useT();
  if (error) return <QueryFailure error={error} />;
  return (
    <div className="rounded-2xl border bg-card">
      <DataTable
        columns={columns}
        rows={rows}
        rowKey={rowKey}
        loading={loading}
        stacked={stacked}
        mobileRow={mobileRow}
        empty={<EmptyState title={t("web.work.noRecords")} />}
      />
    </div>
  );
}

export function Period({
  from,
  to,
  onFrom,
  onTo,
}: {
  from: string;
  to: string;
  onFrom: (date: string) => void;
  onTo: (date: string) => void;
}) {
  const t = useT();
  return (
    <div className="no-print grid grid-cols-2 gap-3">
      <TextField
        name="from"
        type="date"
        label={t("web.ops.from")}
        value={from}
        max={to}
        onChange={(e) => onFrom(e.target.value)}
      />
      <TextField
        name="to"
        type="date"
        label={t("web.ops.to")}
        value={to}
        min={from}
        onChange={(e) => onTo(e.target.value)}
      />
    </div>
  );
}
