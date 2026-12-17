import { ApiError, type SyncOperation } from "@crusherdesk/api-client";
import { apiQuery, apiQueryKey } from "@crusherdesk/api-client/query";
import {
  addDays,
  businessDateIST,
  ERROR_HTTP_STATUS,
  newId,
  PARTY_TYPES,
  PAY_METHODS,
  type PartyType,
  type PayDirection,
  type PayMethod,
} from "@crusherdesk/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { useSearchParams } from "react-router";
import {
  Button,
  DataTable,
  EmptyState,
  Field,
  FieldErrors,
  FormDrawer,
  Input,
  KpiCard,
  Money,
  NumberInput,
  Page,
  PageHeader,
  SearchField,
  StatusBadge,
  useToast,
} from "@/components/ui/index.ts";
import { errorText } from "@/lib/errors.ts";
import { useFormat, useT } from "@/lib/i18n.tsx";
import { allowed, type PlantInfo } from "@/lib/identity.ts";
import { usePlant } from "@/lib/plant.tsx";
import { useReady } from "@/lib/session.tsx";
import {
  invalidInput,
  LoadMore,
  PlantField,
  QueryFailure,
  Select,
  savePdf,
  scaled,
  usePagedList,
} from "../operations.tsx";
import { ProofInput, uploadProof } from "../proof.tsx";

type CreditState = "ok" | "warn" | "block";
type Party = { id: string; name: string; type: PartyType; creditState: CreditState };
const creditTones = { ok: "success", warn: "warning", block: "danger" } as const;
const PAGE = 100;

export function CustomersScreen() {
  const t = useT();
  const { identity } = useReady();
  const [search, setSearch] = useState("");
  const [type, setType] = useState<PartyType>("customer");
  const [opened, setOpened] = useState<Party | null>(null);
  const q = search.trim() || undefined;
  // Read page by page so an account with more than one page of parties can still reach them all.
  const parties = usePagedList(["masters", "party-list", q, type], PAGE, (a, offset, opts) =>
    a.searchMasters("parties", { q, type, limit: PAGE, offset }, opts),
  );
  const partyRows = (parties.data?.pages.flatMap((p) => p.rows) ?? []) as Party[];
  const money = !identity.hideMoney && allowed(identity, "reports.view");

  return (
    <Page>
      <PageHeader title={t("nav.customers")} />
      <div className="flex flex-wrap items-end gap-3">
        <SearchField
          placeholder={t("web.ledger.search")}
          value={search}
          onChange={(s) => setSearch(s.slice(0, 60))}
        />
        <Select
          label={t("web.ledger.partyType")}
          value={type}
          onChange={(id) => setType(id as PartyType)}
          options={PARTY_TYPES.map((id) => ({ id, label: t(`web.ledger.party.${id}`) }))}
        />
      </div>
      {parties.isError ? (
        <QueryFailure
          error={parties.error}
          retry={() => {
            void parties.refetch();
          }}
        />
      ) : (
        <div className="rounded-2xl border bg-card">
          <DataTable
            rows={partyRows}
            loading={parties.isPending}
            rowKey={(row) => row.id}
            empty={<EmptyState title={t("web.ledger.empty")} />}
            mobileRow={(row) => {
              const badge = (
                <StatusBadge tone={creditTones[row.creditState]}>
                  {t(`web.ledger.credit.${row.creditState}`)}
                </StatusBadge>
              );
              const body = (
                <>
                  <span className="min-w-0 font-semibold break-words">{row.name}</span>
                  <span className="shrink-0">{badge}</span>
                </>
              );
              const layout = "flex min-h-14 w-full items-center justify-between gap-3 px-4 py-3 text-left";
              return money ? (
                <button type="button" className={`${layout} hover:bg-surface`} onClick={() => setOpened(row)}>
                  {body}
                </button>
              ) : (
                <div className={layout}>{body}</div>
              );
            }}
            columns={[
              {
                key: "party",
                header: t("web.ledger.partyName"),
                cell: (row) =>
                  money ? (
                    <Button size="sm" variant="ghost" onClick={() => setOpened(row)}>
                      {row.name}
                    </Button>
                  ) : (
                    row.name
                  ),
              },
              {
                key: "credit",
                header: t("web.ledger.creditState"),
                cell: (row) => (
                  <StatusBadge tone={creditTones[row.creditState]}>
                    {t(`web.ledger.credit.${row.creditState}`)}
                  </StatusBadge>
                ),
              },
            ]}
          />
          <LoadMore list={parties} />
        </div>
      )}
      {opened && money && <LedgerDrawer key={opened.id} party={opened} onClose={() => setOpened(null)} />}
    </Page>
  );
}

/** `?entry=payment` from the dashboard shortcut: whether to open the payment form, and the URL without it. */
export function paymentShortcut(params: URLSearchParams) {
  const rest = new URLSearchParams(params);
  rest.delete("entry");
  return { open: params.get("entry") === "payment", rest };
}

function LedgerDrawer({ party, onClose }: { party: Party; onClose: () => void }) {
  const t = useT();
  const f = useFormat();
  const { api, identity } = useReady();
  const { choice, plants } = usePlant();
  const plant = choice === "all" ? undefined : choice;
  const today = businessDateIST(new Date());
  const [from, setFrom] = useState(addDays(today, -29));
  const [to, setTo] = useState(today);
  const [params, setParams] = useSearchParams();
  const [payment, setPayment] = useState<PayDirection | undefined>(() =>
    paymentShortcut(params).open && plants.some((p) => allowed(identity, "payment.in.create", p.id))
      ? "in"
      : undefined,
  );
  // The dashboard's "Payment received" shortcut applies to this one customer, not to every one after it.
  useEffect(() => {
    const shortcut = paymentShortcut(params);
    if (shortcut.open) setParams(shortcut.rest, { replace: true });
  }, [params, setParams]);
  const [statement, setStatement] = useState(false);
  const [showTrips, setShowTrips] = useState(false);
  const [shareTrips, setShareTrips] = useState(false);
  const [offset, setOffset] = useState(0);
  const rangeIsValid = Boolean(from && to && from <= to);
  const trips = useQuery({
    ...apiQuery(api, ["customer-trips", party.id, plant, from, to, offset], (a, opts) =>
      a.trips({ party: party.id, plant, from, to, offset, limit: 30 }, opts),
    ),
    enabled: showTrips && rangeIsValid,
  });
  const ledger = useQuery({
    ...apiQuery(api, ["ledger", party.id, plant, from, to], (a, opts) =>
      a.partyLedger(party.id, { from, to, plant }, opts),
    ),
    enabled: rangeIsValid,
  });
  const ageing = useQuery({
    ...apiQuery(api, ["ageing", party.id, plant, to], (a, opts) =>
      a.duesAgeing({ party: party.id, plant, as_of: to }, opts),
    ),
    enabled: party.type === "customer" && rangeIsValid,
  });
  const buckets = ageing.data?.bucket_labels.map((label, index) => ({
    label: label.replace("-", "–"),
    amount: ageing.data.rows[0]?.buckets_paise[index] ?? 0,
  }));
  const eligible = {
    in: plants.filter((p) => allowed(identity, "payment.in.create", p.id)),
    out: plants.filter((p) => allowed(identity, "payment.out.create", p.id)),
  };
  const canIn = eligible.in.length > 0;
  const canOut = eligible.out.length > 0;

  return (
    <>
      <FormDrawer
        open
        title={party.name}
        description={t("web.ledger.title")}
        onOpenChange={(open) => {
          if (!open) onClose();
        }}
      >
        <div className="grid gap-4">
          <div className="grid grid-cols-2 gap-2">
            <Field label={t("web.ops.from")} htmlFor="ledger-from">
              <Input
                type="date"
                id="ledger-from"
                value={from}
                max={to}
                onChange={(e) => {
                  setFrom(e.target.value);
                  setStatement(false);
                  setShareTrips(false);
                  setOffset(0);
                }}
              />
            </Field>
            <Field label={t("web.ops.to")} htmlFor="ledger-to">
              <Input
                type="date"
                id="ledger-to"
                value={to}
                min={from}
                onChange={(e) => {
                  setTo(e.target.value);
                  setStatement(false);
                  setShareTrips(false);
                  setOffset(0);
                }}
              />
            </Field>
          </div>
          <div className="flex flex-wrap gap-2">
            {canIn && (
              <Button variant="outline" disabled={!plants.length} onClick={() => setPayment("in")}>
                {t("web.ledger.payment.in")}
              </Button>
            )}
            {canOut && (
              <Button variant="outline" disabled={!plants.length} onClick={() => setPayment("out")}>
                {t("web.ledger.payment.out")}
              </Button>
            )}
            {party.type === "customer" && (
              <Button
                variant="outline"
                disabled={!rangeIsValid}
                onClick={() => setShowTrips((open) => !open)}
              >
                {t("web.ledger.customerTrips")}
              </Button>
            )}
            {showTrips && allowed(identity, "exports") && (
              <Button variant="outline" disabled={!rangeIsValid} onClick={() => setShareTrips(true)}>
                {t("web.ledger.tripListPdf")}
              </Button>
            )}
            {allowed(identity, "exports") && (
              <Button disabled={!rangeIsValid} onClick={() => setStatement(true)}>
                {t("web.ledger.statement")}
              </Button>
            )}
          </div>
          {shareTrips && (
            <StatementPdf
              key={`trips:${plant}:${from}:${to}`}
              party={party}
              from={from}
              to={to}
              plant={plant}
              tripList
            />
          )}
          {showTrips && (
            <section className="grid gap-3 border-y py-3">
              {trips.isError && <p role="alert">{errorText(t, trips.error)}</p>}
              <DataTable
                rows={trips.data?.trips.flatMap((trip) => trip.items.map((item) => ({ trip, item }))) ?? []}
                loading={trips.isPending && rangeIsValid}
                rowKey={({ item }) => item.id}
                columns={[
                  { key: "date", header: t("challan.date"), cell: ({ trip }) => f.date(trip.businessDate) },
                  {
                    key: "vehicle",
                    header: t("challan.vehicle"),
                    cell: ({ trip }) => trip.vehicleReg ?? t("challan.customerVehicle"),
                  },
                  { key: "material", header: t("web.trips.material"), cell: ({ item }) => item.materialName },
                  {
                    key: "qty",
                    header: t("challan.qty"),
                    cell: ({ item }) => `${f.qty(item.qtyMilli)} ${t(`units.${item.unit}`)}`,
                  },
                  {
                    key: "rate",
                    header: t("web.trips.rate"),
                    cell: ({ item }) => (item.ratePaise == null ? "—" : f.paise(item.ratePaise)),
                  },
                ]}
              />
              <div className="flex gap-2">
                <Button variant="outline" disabled={!offset} onClick={() => setOffset((n) => n - 30)}>
                  {t("web.ops.previous")}
                </Button>
                <Button
                  variant="outline"
                  disabled={!trips.data?.has_more}
                  onClick={() => setOffset((n) => n + 30)}
                >
                  {t("web.ops.next")}
                </Button>
              </div>
            </section>
          )}
          {statement && (
            <StatementPdf key={`${plant}:${from}:${to}`} party={party} from={from} to={to} plant={plant} />
          )}
          {!rangeIsValid ? (
            <EmptyState title={t("web.ops.dateRange")} />
          ) : (
            <>
              {ledger.isError ? (
                <QueryFailure
                  error={ledger.error}
                  retry={() => {
                    void ledger.refetch();
                  }}
                />
              ) : (
                <>
                  {ledger.data && (
                    <div className="grid grid-cols-2 gap-2">
                      <KpiCard label={t("web.ledger.opening")} value={f.paise(ledger.data.opening_paise)} />
                      <KpiCard label={t("web.ledger.balance")} value={f.paise(ledger.data.closing_paise)} />
                    </div>
                  )}
                  <DataTable
                    rows={ledger.data?.rows ?? []}
                    loading={ledger.isPending}
                    rowKey={(row) => `${row.source_type}:${row.source_id}`}
                    empty={<EmptyState title={t("web.ledger.noEntries")} />}
                    columns={[
                      { key: "date", header: t("challan.date"), cell: (r) => f.date(r.business_date) },
                      {
                        key: "entry",
                        header: t("web.ledger.entry"),
                        cell: (r) => (
                          <div>
                            {t(`web.ledger.source.${r.source_type}`)}
                            {r.challan_no && <span> · {r.challan_no}</span>}
                            {r.method && <span> · {t(`payment.${r.method}`)}</span>}
                          </div>
                        ),
                      },
                      {
                        key: "debit",
                        header: t("web.ledger.debit"),
                        align: "right",
                        cell: (r) => <Money paise={r.debit_paise || null} />,
                      },
                      {
                        key: "credit",
                        header: t("web.ledger.credit"),
                        align: "right",
                        cell: (r) => <Money paise={r.credit_paise || null} />,
                      },
                      {
                        key: "balance",
                        header: t("web.ledger.balance"),
                        align: "right",
                        cell: (r) => <Money paise={r.balance_paise} />,
                      },
                    ]}
                  />
                </>
              )}
              {party.type === "customer" &&
                (ageing.isError ? (
                  <QueryFailure
                    error={ageing.error}
                    retry={() => {
                      void ageing.refetch();
                    }}
                  />
                ) : (
                  <section className="grid gap-2 border-t pt-3">
                    <h2 className="text-lg font-bold">{t("web.ledger.ageing")}</h2>
                    <DataTable
                      rows={buckets ?? []}
                      loading={ageing.isPending}
                      rowKey={(r) => r.label}
                      columns={[
                        { key: "bucket", header: t("web.ledger.ageBucket"), cell: (r) => r.label },
                        {
                          key: "balance",
                          header: t("web.ledger.balance"),
                          align: "right",
                          cell: (r) => <Money paise={r.amount} />,
                        },
                      ]}
                    />
                  </section>
                ))}
            </>
          )}
        </div>
      </FormDrawer>
      {payment && (
        <PaymentDrawer
          party={party}
          direction={payment}
          plants={eligible[payment]}
          onClose={() => setPayment(undefined)}
        />
      )}
    </>
  );
}

function PaymentDrawer({
  party,
  direction,
  plants,
  onClose,
}: {
  party: Party;
  direction: PayDirection;
  plants: PlantInfo[];
  onClose: () => void;
}) {
  const t = useT();
  const { api, identity } = useReady();
  const [proof, setProof] = useState<File>();
  const cache = useQueryClient();
  const toast = useToast();
  const [plantId, setPlant] = useState(plants[0]?.id ?? "");
  const [amount, setAmount] = useState("");
  const [method, setMethod] = useState<PayMethod>("cash");
  const [reference, setReference] = useState("");
  const attempt = useRef<SyncOperation | null>(null);
  const paise = scaled(amount, 2);
  const save = useMutation({
    mutationFn: async () => {
      if (!paise || !plantId) throw invalidInput(paise ? [] : ["amount"], paise ? [] : ["amount_required"]);
      if (identity.settings[plantId]?.photoRequired?.payment && !proof)
        throw invalidInput(["proof"], ["photo_required"]);
      attempt.current ??= {
        op_id: newId(),
        entity_id: newId(),
        entity: "payments",
        action: "upsert",
        payload: {
          plant_id: plantId,
          party_id: party.id,
          amount_paise: paise,
          direction,
          method,
          reference: reference.trim() || null,
          device_at: new Date().toISOString(),
        },
      };
      if (proof)
        await uploadProof(api, proof, "payment", attempt.current.entity_id, plantId, attempt.current.op_id);
      const response = (await api.push([attempt.current])).results[0];
      if (!response) throw new Error("Missing payment sync result");
      if (response.status === "rejected") {
        attempt.current = null;
        const code = response.code ?? "internal";
        throw new ApiError(ERROR_HTTP_STATUS[code], code, `errors.${code}`, {}, "", null);
      }
    },
    onSuccess: () => {
      for (const key of [
        ["ledger", party.id],
        ["ageing", party.id],
        ["masters", "party-list"],
      ])
        void cache.invalidateQueries({ queryKey: apiQueryKey(api, key) });
      toast.show(t("web.ledger.paymentSaved"));
      onClose();
    },
  });
  const lockedToRetry = attempt.current !== null;
  return (
    <FormDrawer
      open
      title={t(`web.ledger.payment.${direction}`)}
      description={party.name}
      onOpenChange={(open) => {
        if (!open && !save.isPending && !lockedToRetry) onClose();
      }}
      footer={
        <Button type="submit" size="lg" form="ledger-payment" disabled={!paise || !plantId || save.isPending}>
          {save.isPending ? t("web.working") : lockedToRetry ? t("web.ops.retry") : t("web.ledger.record")}
        </Button>
      }
    >
      <form
        id="ledger-payment"
        className="grid gap-3"
        onSubmit={(e) => {
          e.preventDefault();
          if (!save.isPending) save.mutate();
        }}
      >
        <FieldErrors error={save.error}>
          <fieldset disabled={save.isPending || lockedToRetry} className="grid gap-3">
            <ProofInput
              onChange={setProof}
              required={identity.settings[plantId]?.photoRequired?.payment && !lockedToRetry}
            />
            <PlantField plants={plants} value={plantId} onChange={setPlant} />
            <Field
              label={t("common.amount")}
              htmlFor="ledger-pay-amount"
              name="amount"
              error={amount && !paise ? t("web.error.amountRequired") : undefined}
            >
              <NumberInput id="ledger-pay-amount" value={amount} onChange={setAmount} decimal prefix="₹" />
            </Field>
            <Select
              label={t("web.ops.method")}
              value={method}
              onChange={(id) => setMethod(id as PayMethod)}
              options={PAY_METHODS.map((id) => ({ id, label: t(`payment.${id}`) }))}
            />
            <Field label={t("web.ledger.reference")} htmlFor="ledger-pay-reference">
              <Input
                id="ledger-pay-reference"
                value={reference}
                maxLength={60}
                onChange={(e) => setReference(e.target.value)}
              />
            </Field>
          </fieldset>
        </FieldErrors>
        {save.isError && <p role="alert">{errorText(t, save.error)}</p>}
        {save.isError && lockedToRetry && (
          <Button variant="outline" onClick={onClose}>
            {t("common.close")}
          </Button>
        )}
      </form>
    </FormDrawer>
  );
}

function StatementPdf({
  party,
  from,
  to,
  plant,
  tripList = false,
}: {
  party: Party;
  from: string;
  to: string;
  plant?: string;
  tripList?: boolean;
}) {
  const t = useT();
  const { api } = useReady();
  const [jobId, setJob] = useState<string>();
  const [sharingError, setSharingError] = useState<unknown>();
  const start = useMutation({
    mutationFn: () =>
      tripList
        ? api.createExport({ report: "customer_trips", party_id: party.id, from, to, plant })
        : api.requestStatement(party.id, { from, to, plant }),
    onSuccess: ({ job_id }) => setJob(job_id),
  });
  const status = useQuery({
    ...apiQuery(api, ["statement", jobId], (a, opts) => a.exportStatus(jobId!, opts)),
    enabled: Boolean(jobId),
    refetchInterval: (q) => {
      const current = q.state.data?.status;
      return current === "done" || current === "failed" || q.state.status === "error" ? false : 2000;
    },
  });
  const file = useQuery({
    ...apiQuery(api, ["statement", jobId, "pdf"], async (a, opts) => {
      const link = await a.exportDownload(jobId!, opts);
      return a.downloadFile(link.url, opts);
    }),
    enabled: status.data?.status === "done",
  });
  const bytes = file.data;
  const filename = `${party.name}-${from}-${to}`;
  const isWaiting =
    start.isPending ||
    Boolean(jobId && !bytes && status.data?.status !== "failed" && !status.isError && !file.isError);
  const shareable = typeof navigator.share === "function" && typeof navigator.canShare === "function";

  async function share(data: ArrayBuffer) {
    const files = [new File([data], `${filename}.pdf`, { type: "application/pdf" })];
    try {
      if (navigator.canShare({ files })) await navigator.share({ files });
      else savePdf(data, filename);
    } catch (err) {
      if (!(err instanceof DOMException && err.name === "AbortError")) setSharingError(err);
    }
  }

  return (
    <div className="grid gap-2 border-y py-3">
      {!jobId && (
        <Button
          className="justify-self-start"
          variant="outline"
          disabled={start.isPending}
          onClick={() => start.mutate()}
        >
          {t("web.billing.preparePdf")}
        </Button>
      )}
      {isWaiting && <p role="status">{t("web.ops.preparingPdf")}</p>}
      {bytes && (
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" onClick={() => savePdf(bytes, filename)}>
            {t("web.billing.download")}
          </Button>
          {shareable && (
            <Button
              onClick={() => {
                void share(bytes);
              }}
            >
              {t("web.ledger.sharePdf")}
            </Button>
          )}
        </div>
      )}
      {status.data?.status === "failed" && (
        <div>
          <p role="alert">{t("web.ops.pdfFailed")}</p>
          <Button variant="outline" onClick={() => setJob(undefined)}>
            {t("web.ops.retry")}
          </Button>
        </div>
      )}
      {(start.isError || status.isError || file.isError || Boolean(sharingError)) && (
        <p role="alert">{errorText(t, start.error ?? status.error ?? file.error ?? sharingError)}</p>
      )}
      {status.isError && (
        <Button
          variant="outline"
          onClick={() => {
            void status.refetch();
          }}
        >
          {t("web.ops.retry")}
        </Button>
      )}
      {file.isError && (
        <Button
          variant="outline"
          onClick={() => {
            void file.refetch();
          }}
        >
          {t("web.ops.retry")}
        </Button>
      )}
    </div>
  );
}
