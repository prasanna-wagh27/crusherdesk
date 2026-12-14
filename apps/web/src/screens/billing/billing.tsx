import { type ApiClient, ApiError } from "@crusherdesk/api-client";
import { apiQuery, apiQueryKey } from "@crusherdesk/api-client/query";
import { addDays, businessDateIST, safeSum } from "@crusherdesk/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useRef, useState } from "react";
import {
  Button,
  DataTable,
  EmptyState,
  Field,
  FormDrawer,
  Input,
  KpiCard,
  Money,
  Page,
  PageHeader,
  StatusBadge,
} from "@/components/ui/index.ts";
import { errorText } from "@/lib/errors.ts";
import { useFormat, useT } from "@/lib/i18n.tsx";
import { allowed } from "@/lib/identity.ts";
import { usePlant } from "@/lib/plant.tsx";
import { useReady } from "@/lib/session.tsx";
import { type Choice, MasterPicker, namedChoice, PlantField, QueryFailure, savePdf } from "../operations.tsx";

type Preview = Awaited<ReturnType<ApiClient["previewInvoice"]>>;
const LIMIT = 30;

export function BillingScreen() {
  const t = useT();
  const f = useFormat();
  const { api, identity } = useReady();
  const { choice, plants: selectedPlants } = usePlant();
  const plants = selectedPlants.filter((p) => allowed(identity, "invoice.create", p.id));
  const [offset, setOffset] = useState(0);
  const [partyId, setPartyId] = useState<string>();
  const [writing, setWriting] = useState(false);
  const [invoiceId, setInvoiceId] = useState<string>();
  const filter = { plant: choice === "all" ? undefined : choice, party_id: partyId, offset, limit: LIMIT };
  const list = useQuery(apiQuery(api, ["invoices", filter], (a, opts) => a.invoices(filter, opts)));
  return (
    <Page>
      <PageHeader
        title={t("web.billing.title")}
        actions={
          <Button size="lg" onClick={() => setWriting(true)} disabled={plants.length === 0}>
            {t("web.billing.previewTitle")}
          </Button>
        }
      />
      {list.isError ? (
        <QueryFailure
          error={list.error}
          retry={() => {
            void list.refetch();
          }}
        />
      ) : (
        <div className="rounded-2xl border bg-card">
          <DataTable
            stacked
            loading={list.isPending}
            rows={list.data?.invoices ?? []}
            rowKey={(row) => row.id}
            empty={<EmptyState title={t("web.billing.empty")} />}
            columns={[
              {
                key: "invoice",
                header: t("web.billing.number"),
                cell: (r) => (
                  <Button size="sm" variant="ghost" onClick={() => setInvoiceId(r.id)}>
                    {r.invoice_no}
                  </Button>
                ),
              },
              { key: "customer", header: t("web.trips.customer"), cell: (r) => r.party_name },
              { key: "date", header: t("challan.date"), cell: (r) => f.date(r.invoice_date) },
              { key: "kind", header: t("web.billing.kind"), cell: (r) => t(`web.billing.kind.${r.kind}`) },
              {
                key: "status",
                header: t("web.ops.status"),
                cell: (r) => (
                  <StatusBadge tone={r.status === "cancelled" ? "danger" : "success"}>
                    {t(`web.billing.status.${r.status}`)}
                  </StatusBadge>
                ),
              },
              {
                key: "total",
                header: t("challan.total"),
                align: "right",
                cell: (r) => <Money paise={r.total_paise} />,
              },
            ]}
          />
        </div>
      )}
      {(offset > 0 || list.data?.has_more) && (
        <div className="flex justify-end gap-2">
          <Button variant="outline" disabled={offset === 0} onClick={() => setOffset(offset - LIMIT)}>
            {t("web.ops.previous")}
          </Button>
          <Button variant="outline" disabled={!list.data?.has_more} onClick={() => setOffset(offset + LIMIT)}>
            {t("web.ops.next")}
          </Button>
        </div>
      )}
      {partyId && (
        <Button
          variant="outline"
          className="self-start"
          onClick={() => {
            setPartyId(undefined);
            setOffset(0);
          }}
        >
          {t("web.billing.allInvoices")}
        </Button>
      )}
      {writing && (
        <BillPreview
          onClose={() => setWriting(false)}
          onIssued={(invoice) => {
            setPartyId(invoice.party_id);
            setOffset(0);
            setInvoiceId(invoice.id);
            setWriting(false);
          }}
        />
      )}
      {invoiceId && <InvoiceDetails key={invoiceId} id={invoiceId} onClose={() => setInvoiceId(undefined)} />}
    </Page>
  );
}

/**
 * Trips ticked after a preview. A trip already shown keeps the person's choice; a new one is ticked,
 * up to the first 500 of its group (the most one invoice takes).
 */
export function tickedTrips(
  groups: readonly { trips: readonly { id: string }[] }[],
  previouslyShown: readonly string[],
  ticked: readonly string[],
): string[] {
  const seen = new Set(previouslyShown);
  const kept = new Set(ticked);
  return groups.flatMap((g) =>
    g.trips.filter((trip, i) => (seen.has(trip.id) ? kept.has(trip.id) : i < 500)).map((trip) => trip.id),
  );
}

/** A trip's tick in the bill preview: the whole 44px cell is the tap target, not just the box. */
export function TripTick({
  label,
  checked,
  disabled,
  onChange,
}: {
  label: string;
  checked: boolean;
  disabled?: boolean;
  onChange: (checked: boolean) => void;
}) {
  return (
    <label className="-my-2 -ml-2 flex size-11 cursor-pointer items-center justify-center rounded-lg hover:bg-surface">
      <input
        type="checkbox"
        className="size-5 cursor-pointer accent-primary"
        checked={checked}
        aria-label={label}
        disabled={disabled}
        onChange={(e) => onChange(e.target.checked)}
      />
    </label>
  );
}

function BillPreview({
  onClose,
  onIssued,
}: {
  onClose: () => void;
  onIssued: (invoice: Awaited<ReturnType<ApiClient["issueInvoice"]>>) => void;
}) {
  const t = useT();
  const f = useFormat();
  const { api, identity } = useReady();
  const { plants: selectedPlants } = usePlant();
  const plants = selectedPlants.filter((p) => allowed(identity, "invoice.create", p.id));
  const cache = useQueryClient();
  const today = businessDateIST(new Date());
  const [rawPlant, setPlant] = useState(plants[0]?.id ?? "");
  const plantId = plants.some((p) => p.id === rawPlant) ? rawPlant : plants[0]?.id;
  const [party, setParty] = useState<Choice | null>(null);
  const [from, setFrom] = useState(addDays(today, -29));
  const [to, setTo] = useState(today);
  const [issued, setIssued] = useState(today);
  // Issuing takes an invoice number for good, so it asks once more (scenario 37: same-day cancel only).
  const [confirming, setConfirming] = useState<string | null>(null);
  const [included, setIncluded] = useState<string[]>([]);
  // Trips of the last preview, so a re-run (stale preview) keeps what the person unticked.
  const shown = useRef<string[]>([]);
  const preview = useMutation({
    mutationFn: (input: Parameters<ApiClient["previewInvoice"]>[0]) => api.previewInvoice(input),
    onSuccess: (response) => {
      const previous = shown.current;
      shown.current = response.groups.flatMap((g) => g.trips.map((trip) => trip.id));
      setIncluded((ticked) => tickedTrips(response.groups, previous, ticked));
    },
  });
  const issue = useMutation({
    mutationFn: (input: Parameters<ApiClient["issueInvoice"]>[0]) => api.issueInvoice(input),
    onSuccess: (invoice) => {
      void cache.invalidateQueries({ queryKey: apiQueryKey(api, ["invoices"]) });
      void cache.invalidateQueries({ queryKey: apiQueryKey(api, ["trips"]) });
      onIssued(invoice);
    },
    onError: (error) => {
      if (
        error instanceof ApiError &&
        (error.code === "stale_preview" || error.code === "locked") &&
        party &&
        plantId
      )
        preview.mutate({ plant_id: plantId, party_id: party.id, from, to });
    },
  });
  const busy = preview.isPending || issue.isPending;
  const reset = () => {
    preview.reset();
    issue.reset();
    shown.current = [];
    setIncluded([]);
    setConfirming(null);
  };
  function create(group: Preview["groups"][number]) {
    const selected = group.trips.filter((trip) => included.includes(trip.id));
    if (!preview.data || !issued || issued > today || !selected.length || selected.length > 500) return;
    setConfirming(null);
    issue.mutate({
      party_id: preview.data.party_id,
      plant_id: preview.data.plant_id,
      invoice_date: issued,
      trip_ids: selected.map((trip) => trip.id),
      expected_total_paise: safeSum(selected.map((trip) => trip.total_paise)),
      period_from: from,
      period_to: to,
    });
  }

  return (
    <FormDrawer
      open
      title={t("web.billing.previewTitle")}
      onOpenChange={(open) => {
        if (!open && !busy) onClose();
      }}
    >
      <form
        className="grid gap-3"
        onSubmit={(event) => {
          event.preventDefault();
          if (party && plantId && from && to && from <= to && !busy) {
            issue.reset();
            preview.mutate({ plant_id: plantId, party_id: party.id, from, to });
          }
        }}
      >
        <PlantField
          plants={plants}
          value={plantId ?? ""}
          onChange={(id) => {
            setPlant(id);
            reset();
          }}
        />
        <MasterPicker
          entity="parties"
          label={t("web.trips.customer")}
          selected={party}
          filters={{ type: "customer" }}
          option={namedChoice}
          onSelect={(row) => {
            setParty(row ? namedChoice(row) : null);
            reset();
          }}
        />
        <div className="grid grid-cols-2 gap-2">
          <Field label={t("web.ops.from")} htmlFor="billing-from">
            <Input
              type="date"
              id="billing-from"
              value={from}
              max={to}
              required
              disabled={busy}
              onChange={(e) => {
                setFrom(e.target.value);
                reset();
              }}
            />
          </Field>
          <Field label={t("web.ops.to")} htmlFor="billing-to">
            <Input
              type="date"
              id="billing-to"
              value={to}
              min={from}
              required
              disabled={busy}
              onChange={(e) => {
                setTo(e.target.value);
                reset();
              }}
            />
          </Field>
        </div>
        <Button type="submit" disabled={!party || !plantId || !from || !to || from > to || busy}>
          {preview.isPending ? t("web.working") : t("web.billing.preview")}
        </Button>
      </form>
      {preview.isError && (
        <p role="alert" className="mt-4">
          {errorText(t, preview.error)}
        </p>
      )}
      {issue.isError && (
        <p role="alert" className="mt-4">
          {errorText(t, issue.error)}
        </p>
      )}
      {preview.data && (
        <div className="mt-4 grid gap-3">
          {preview.data.groups.length === 0 ? (
            <EmptyState title={t("web.billing.noUnbilled")} />
          ) : (
            <Field label={t("web.billing.invoiceDate")} htmlFor="invoice-date">
              <Input
                id="invoice-date"
                type="date"
                value={issued}
                max={today}
                onChange={(event) => {
                  setIssued(event.target.value);
                  setConfirming(null);
                }}
              />
            </Field>
          )}
          {preview.data.groups.map((group) => {
            const selected = group.trips.filter((trip) => included.includes(trip.id));
            return (
              <section key={group.kind} className="grid gap-3 border-t pt-4">
                <KpiCard
                  label={t(`web.billing.kind.${group.kind}`)}
                  value={f.paise(safeSum(selected.map((r) => r.total_paise)))}
                  sub={t("web.billing.selected", { count: selected.length })}
                />
                {group.warnings.includes("recipient_gstin_missing") && (
                  <p role="status">{t("web.billing.gstinMissing")}</p>
                )}
                <DataTable
                  rows={group.trips}
                  rowKey={(r) => r.id}
                  columns={[
                    {
                      key: "select",
                      header: t("web.ops.select"),
                      cell: (r) => (
                        <TripTick
                          label={t("web.billing.includeTrip", { challan: r.challan_no ?? "—" })}
                          checked={included.includes(r.id)}
                          disabled={busy}
                          onChange={(checked) =>
                            setIncluded((ids) => (checked ? [...ids, r.id] : ids.filter((id) => id !== r.id)))
                          }
                        />
                      ),
                    },
                    { key: "challan", header: t("challan.challanNo"), cell: (r) => r.challan_no },
                    { key: "date", header: t("challan.date"), cell: (r) => f.date(r.business_date) },
                    {
                      key: "amount",
                      header: t("challan.total"),
                      cell: (r) => <Money paise={r.total_paise} />,
                    },
                  ]}
                />
                {selected.length > 500 && <p role="alert">{t("web.billing.limit")}</p>}
                {confirming === group.kind ? (
                  <div className="grid gap-2" role="alertdialog" aria-label={t("web.billing.issue")}>
                    <p role="alert">{t("web.billing.confirmIssue")}</p>
                    <div className="flex flex-wrap gap-2">
                      <Button
                        disabled={
                          busy || !issued || issued > today || selected.length === 0 || selected.length > 500
                        }
                        onClick={() => create(group)}
                      >
                        {issue.isPending ? t("web.working") : t("web.billing.confirmIssueYes")}
                      </Button>
                      <Button variant="outline" onClick={() => setConfirming(null)}>
                        {t("common.back")}
                      </Button>
                    </div>
                  </div>
                ) : (
                  <Button
                    disabled={
                      busy || !issued || issued > today || selected.length === 0 || selected.length > 500
                    }
                    onClick={() => setConfirming(group.kind)}
                  >
                    {issue.isPending ? t("web.working") : t("web.billing.issue")}
                  </Button>
                )}
              </section>
            );
          })}
        </div>
      )}
    </FormDrawer>
  );
}

function InvoiceDetails({ id, onClose }: { id: string; onClose: () => void }) {
  const t = useT();
  const f = useFormat();
  const { api, identity } = useReady();
  const cache = useQueryClient();
  const [cancelling, setCancelling] = useState(false);
  const [reason, setReason] = useState("");
  const [pdfRequested, setPdfRequested] = useState(false);
  const details = useQuery(apiQuery(api, ["invoices", id], (a, opts) => a.invoice(id, opts)));
  const row = details.data;
  const pdf = useQuery({
    ...apiQuery(api, ["invoices", "pdf", id], (a, opts) => a.invoicePdf(id, opts)),
    enabled: pdfRequested,
    refetchInterval: (q) => (q.state.data?.status === "queued" ? 2000 : false),
  });
  const download = useMutation({
    mutationFn: async (path: string) => savePdf(await api.downloadFile(path), row?.invoice_no ?? id),
    onError: () => {
      void pdf.refetch();
    },
  });
  const cancel = useMutation({
    mutationFn: () => api.cancelInvoice(id, { reason: reason.trim() }),
    onSuccess: async () => {
      setCancelling(false);
      setPdfRequested(false);
      await Promise.all([
        cache.invalidateQueries({ queryKey: apiQueryKey(api, ["invoices"]) }),
        cache.invalidateQueries({ queryKey: apiQueryKey(api, ["trips"]) }),
      ]);
    },
  });
  const canceled = row?.status === "cancelled";
  const sameDay = row?.invoice_date === businessDateIST(new Date());
  const late = cancel.error instanceof ApiError && cancel.error.details.reason === "credit_note_needed";
  return (
    <FormDrawer
      open
      title={row?.invoice_no ?? t("web.billing.title")}
      onOpenChange={(open) => {
        if (!open && !cancel.isPending) onClose();
      }}
    >
      {details.isError ? (
        <QueryFailure
          error={details.error}
          retry={() => {
            void details.refetch();
          }}
        />
      ) : row ? (
        <div className="grid gap-4">
          <div className="flex flex-wrap gap-2">
            <StatusBadge>{t(`web.billing.kind.${row.kind}`)}</StatusBadge>
            <StatusBadge tone={canceled ? "danger" : "success"}>
              {t(`web.billing.status.${row.status}`)}
            </StatusBadge>
          </div>
          <KpiCard
            label={t("challan.total")}
            value={f.paise(row.total_paise)}
            sub={f.date(row.invoice_date)}
          />
          <DataTable
            rows={row.lines}
            rowKey={(line) => line.id}
            columns={[
              { key: "line", header: t("web.billing.line"), cell: (line) => line.description },
              {
                key: "amount",
                header: t("challan.amount"),
                cell: (line) => (
                  <Money
                    paise={safeSum([line.taxable_paise, line.cgst_paise, line.sgst_paise, line.igst_paise])}
                  />
                ),
              },
            ]}
          />
          <div className="flex flex-wrap gap-2">
            <Button
              variant="outline"
              disabled={
                download.isPending || (pdfRequested && (pdf.isFetching || pdf.data?.status === "queued"))
              }
              onClick={() => {
                if (!pdfRequested) {
                  setPdfRequested(true);
                  void pdf.refetch();
                } else if (pdf.data?.status === "ready") download.mutate(pdf.data.url);
                else void pdf.refetch();
              }}
            >
              {pdfRequested && pdf.data?.status === "queued"
                ? t("web.ops.preparingPdf")
                : pdfRequested && pdf.data?.status === "ready"
                  ? t("web.billing.download")
                  : t("web.billing.preparePdf")}
            </Button>
            {!canceled && sameDay && !late && allowed(identity, "invoice.cancel", row?.plant_id) && (
              <Button variant="outline" onClick={() => setCancelling(true)}>
                {t("web.billing.cancel")}
              </Button>
            )}
          </div>
          {!canceled && (!sameDay || late) && <p role="status">{t("web.billing.creditNote")}</p>}
          {row.cancelled_reason && <p>{row.cancelled_reason}</p>}
          {cancelling && !late && (
            <form
              className="grid gap-2"
              onSubmit={(e) => {
                e.preventDefault();
                if (reason.trim() && !cancel.isPending) cancel.mutate();
              }}
            >
              <Field label={t("web.ops.reason")} htmlFor="invoice-reason">
                <Input
                  id="invoice-reason"
                  value={reason}
                  maxLength={200}
                  onChange={(e) => setReason(e.target.value)}
                />
              </Field>
              <Button variant="destructive" type="submit" disabled={!reason.trim() || cancel.isPending}>
                {t("web.billing.cancel")}
              </Button>
            </form>
          )}
          {(pdf.isError || download.isError || (cancel.isError && !late)) && (
            <p role="alert">{errorText(t, pdf.error ?? download.error ?? cancel.error)}</p>
          )}
        </div>
      ) : (
        <p role="status">{t("web.working")}</p>
      )}
    </FormDrawer>
  );
}
