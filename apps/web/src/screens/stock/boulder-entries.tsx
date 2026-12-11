import { apiQuery, apiQueryKey } from "@crusherdesk/api-client/query";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Button, Money, StatusBadge } from "@/components/ui/index.ts";
import { useFormat, useT } from "@/lib/i18n.tsx";
import { useReady } from "@/lib/session.tsx";
import { invalidInput, Select, scaled } from "../operations.tsx";
import { RecordDrawer, Rows, TextField, value } from "../records.tsx";

type Row = Record<string, unknown> & { id: string; version: number };

const num = (v: unknown) => (typeof v === "number" ? v : null);
const rupees = (paise: unknown) => (typeof paise === "number" && paise > 0 ? String(paise / 100) : "");

/** Boulder entries of the period with edit and cancel (spec §3: same rules as trips; cancel keeps the payment). */
export function BoulderEntries({ plant, from, to }: { plant?: string; from: string; to: string }) {
  const t = useT();
  const f = useFormat();
  const { api, identity } = useReady();
  const [editing, setEditing] = useState<Row>();
  const [cancelling, setCancelling] = useState<Row>();
  const list = useQuery({
    ...apiQuery(api, ["boulder", "entries", plant, from, to], (a, o) =>
      a.boulderEntries({ plant, from, to, limit: 100 }, o),
    ),
    enabled: from !== "" && to !== "" && from <= to,
  });
  const rows = (list.data?.entries ?? []) as Row[];
  return (
    <>
      <h2 className="font-bold">{t("web.boulder.entries")}</h2>
      <Rows
        rows={rows}
        rowKey={(r) => r.id}
        loading={list.isPending}
        error={list.error}
        columns={[
          { key: "date", header: t("challan.date"), cell: (r) => f.date(String(r.businessDate)) },
          { key: "no", header: t("web.boulder.entryNo"), cell: (r) => String(r.entryNo ?? r.slipNo ?? "—") },
          { key: "vehicle", header: t("web.trips.vehicle"), cell: (r) => String(r.vehicleReg) },
          {
            key: "qty",
            header: t("units.ton"),
            cell: (r) => (num(r.tonsMilli) === null ? "—" : f.qty(num(r.tonsMilli)!)),
          },
          ...(identity.hideMoney
            ? []
            : [
                {
                  key: "amount",
                  header: t("common.amount"),
                  cell: (r: Row) => <Money paise={Number(r.amountPaise)} />,
                },
              ]),
          {
            key: "status",
            header: "",
            cell: (r) =>
              r.status === "cancelled" ? (
                <StatusBadge tone="danger">{t("web.boulder.status.cancelled")}</StatusBadge>
              ) : r.pricingSource === "rate_missing" ? (
                <StatusBadge tone="warning">{t("web.boulder.rateMissing")}</StatusBadge>
              ) : null,
          },
          {
            key: "actions",
            header: t("web.work.actions"),
            cell: (r) =>
              r.status === "cancelled" ? null : (
                <div className="flex gap-2">
                  <Button size="sm" variant="outline" onClick={() => setEditing(r)}>
                    {t("web.work.edit")}
                  </Button>
                  <Button size="sm" variant="outline" onClick={() => setCancelling(r)}>
                    {t("web.boulder.cancel")}
                  </Button>
                </div>
              ),
          },
        ]}
      />
      {editing && <EditDrawer row={editing} onClose={() => setEditing(undefined)} />}
      {cancelling && <CancelDrawer row={cancelling} onClose={() => setCancelling(undefined)} />}
    </>
  );
}

function useRefresh() {
  const { api } = useReady();
  const cache = useQueryClient();
  return () =>
    Promise.all(
      ["boulder", "reports", "dashboard", "ledger", "attention", "cashbook"].map((key) =>
        cache.invalidateQueries({ queryKey: apiQueryKey(api, [key]) }),
      ),
    );
}

function EditDrawer({ row, onClose }: { row: Row; onClose: () => void }) {
  const t = useT();
  const { api, identity } = useReady();
  const refresh = useRefresh();
  const [error, setError] = useState<unknown>();
  const weighed = num(row.grossKg) !== null;
  const [measure, setMeasure] = useState(weighed ? "weighed" : "typed");
  const [method, setMethod] = useState("cash");
  const save = useMutation({
    mutationFn: (body: Parameters<typeof api.patchBoulderEntry>[1]) => api.patchBoulderEntry(row.id, body),
    onSuccess: async () => {
      await refresh();
      onClose();
    },
  });
  const hasSupplier = typeof row.supplierId === "string";
  return (
    <RecordDrawer
      title={t("web.boulder.edit")}
      onClose={onClose}
      busy={save.isPending}
      error={error ?? save.error}
      onSave={(form) => {
        const slip = value(form, "slip");
        const tons = value(form, "tons");
        const gross = value(form, "gross");
        const tare = value(form, "tare");
        const rate = value(form, "rate");
        const transport = value(form, "transport");
        const paid = value(form, "paid");
        const body: Parameters<typeof api.patchBoulderEntry>[1] = {
          slip_no: slip || null,
          base_version: row.version,
        };
        if (measure === "weighed") {
          const g = scaled(gross, 0);
          const tr = scaled(tare, 0);
          if (g === undefined || tr === undefined || g <= tr) return setError(invalidInput());
          body.gross_kg = g;
          body.tare_kg = tr;
        } else if (tons) {
          const ton = scaled(tons, 3);
          if (!ton) return setError(invalidInput());
          body.tons_milli = ton;
        }
        if (!identity.hideMoney) {
          const r = rate ? scaled(rate, 2) : undefined;
          const tp = transport ? scaled(transport, 2) : undefined;
          if ((rate && r === undefined) || (transport && tp === undefined)) return setError(invalidInput());
          if (r !== undefined) body.rate_paise = r;
          if (tp !== undefined) body.transport_paise = tp;
        }
        if (paid && hasSupplier) {
          const p = scaled(paid, 2);
          if (!p) return setError(invalidInput());
          body.paid_now = { method: method as "cash" | "upi", amount_paise: p };
        }
        setError(undefined);
        save.mutate(body);
      }}
    >
      <fieldset className="grid gap-4" disabled={save.isPending}>
        <TextField
          name="slip"
          label={t("web.ledger.reference")}
          maxLength={40}
          defaultValue={String(row.slipNo ?? "")}
        />
        <Select
          label={t("web.stock.measure")}
          value={measure}
          onChange={setMeasure}
          options={["typed", "weighed"].map((id) => ({ id, label: t(`web.stock.measure.${id}`) }))}
        />
        {measure === "weighed" ? (
          <>
            <TextField
              name="gross"
              label={t("web.stock.gross")}
              inputMode="numeric"
              defaultValue={String(num(row.grossKg) ?? "")}
            />
            <TextField
              name="tare"
              label={t("web.stock.tare")}
              inputMode="numeric"
              defaultValue={String(num(row.tareKg) ?? "")}
            />
          </>
        ) : (
          <TextField
            name="tons"
            label={t("units.ton")}
            inputMode="decimal"
            defaultValue={num(row.tonsMilli) === null ? "" : String(num(row.tonsMilli)! / 1000)}
          />
        )}
        {!identity.hideMoney && (
          <>
            <TextField
              name="rate"
              label={t("web.trips.rate")}
              inputMode="decimal"
              defaultValue={rupees(row.ratePaise)}
            />
            <TextField
              name="transport"
              label={t("web.stock.transportAmount")}
              inputMode="decimal"
              defaultValue={rupees(row.transportPaise)}
            />
          </>
        )}
        {hasSupplier && (
          <>
            <Select
              label={t("web.stock.paidMethod")}
              value={method}
              onChange={setMethod}
              options={["cash", "upi"].map((id) => ({ id, label: t(`payment.${id}`) }))}
            />
            <TextField
              name="paid"
              label={t("web.stock.paidAmount")}
              inputMode="decimal"
              defaultValue={rupees(row.paidNowPaise)}
            />
          </>
        )}
      </fieldset>
    </RecordDrawer>
  );
}

function CancelDrawer({ row, onClose }: { row: Row; onClose: () => void }) {
  const t = useT();
  const { api } = useReady();
  const refresh = useRefresh();
  const [error, setError] = useState<unknown>();
  const cancel = useMutation({
    mutationFn: (reason: string) => api.cancelBoulderEntry(row.id, { reason }),
    onSuccess: async () => {
      await refresh();
      onClose();
    },
  });
  return (
    <RecordDrawer
      title={t("web.boulder.cancel")}
      onClose={onClose}
      busy={cancel.isPending}
      error={error ?? cancel.error}
      action={t("web.boulder.cancel")}
      onSave={(form) => {
        const reason = value(form, "reason");
        if (!reason) return setError(invalidInput());
        setError(undefined);
        cancel.mutate(reason);
      }}
    >
      <p>{t("web.boulder.cancelNote")}</p>
      <TextField name="reason" label={t("web.boulder.cancelReason")} maxLength={200} required />
    </RecordDrawer>
  );
}
