import type { ApiClient, RequestOptions } from "@crusherdesk/api-client";
import { apiQuery } from "@crusherdesk/api-client/query";
import { addDays, businessDateIST, UNIT_CODES, type UnitCode } from "@crusherdesk/shared";
import { useMutation, useQuery } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { Button, EmptyState, KpiCard, Money, Page, PageHeader } from "@/components/ui/index.ts";
import { errorText } from "@/lib/errors.ts";
import { useFormat, useT } from "@/lib/i18n.tsx";
import { allowed } from "@/lib/identity.ts";
import { usePlant } from "@/lib/plant.tsx";
import { useReady } from "@/lib/session.tsx";
import { CashRows } from "../cash/cash.tsx";
import { type Choice, MasterPicker, namedChoice, PlantField, Select } from "../operations.tsx";
import { Period, Rows } from "../records.tsx";
import { RoyaltyResults, StockResults } from "../stock/stock.tsx";

import { dieselSheets, saveReportFile } from "./report-files.ts";

const reports = [
  "daily_sales",
  "material_sales",
  "dues_ageing",
  "customer_statement",
  "cashbook",
  "boulder_stock",
  "expenses",
  "vehicle_freight",
  "royalty",
  "diesel",
] as const;
type Report = (typeof reports)[number];
type Export = Parameters<ApiClient["createExport"]>[0]["report"];
type Range = { from: string; to: string; plant?: string };

async function loadReport(
  api: ApiClient,
  key: Report,
  range: Range,
  party: string | undefined,
  unit: UnitCode,
  options: RequestOptions,
) {
  switch (key) {
    case "daily_sales":
      return { key, data: await api.dailySales(range, options) };
    case "material_sales":
      return { key, data: await api.materialSales({ ...range, unit }, options) };
    case "dues_ageing":
      return { key, data: await api.duesAgeing({ plant: range.plant, as_of: range.to, party }, options) };
    case "customer_statement":
      return { key, data: await api.partyLedger(party!, range, options) };
    case "cashbook":
      return { key, data: await api.cashbook({ plant: range.plant!, date: range.to }, options) };
    case "boulder_stock":
      return { key, data: await api.boulderStock(range, options) };
    case "expenses":
      return { key, data: await api.expenses(range, options) };
    case "vehicle_freight":
      return { key, data: await api.vehicleFreight(range, options) };
    case "royalty":
      return { key, data: await api.royaltyRegister(range, options) };
    case "diesel":
      return { key, data: await api.fuelReport(range, options) };
  }
}

export function ReportsScreen() {
  const t = useT();
  const { api, identity } = useReady();
  const { choice, plants } = usePlant();
  const [key, setKey] = useState<Report>("daily_sales");
  const [unit, setUnit] = useState<UnitCode>("brass");
  const [party, setParty] = useState<Choice | null>(null);
  const [plantChoice, setPlant] = useState("");
  const [to, setTo] = useState(() => businessDateIST(new Date()));
  const [from, setFrom] = useState(() => addDays(businessDateIST(new Date()), -29));
  const plant =
    key === "cashbook"
      ? (plants.find((p) => p.id === plantChoice)?.id ?? plants[0]?.id)
      : choice === "all"
        ? undefined
        : choice;
  const range = { plant, from, to };
  const valid = Boolean(to && (key === "cashbook" || key === "dues_ageing" || (from && from <= to)));
  const enabled =
    valid && (key !== "cashbook" || Boolean(plant)) && (key !== "customer_statement" || Boolean(party));
  const query = useQuery({
    ...apiQuery(api, ["reports", key, range, party?.id, unit], (a, o) =>
      loadReport(a, key, range, party?.id, unit, o),
    ),
    enabled,
  });
  const exporter = allowed(identity, "exports");
  const downloadable =
    key === "daily_sales" || key === "dues_ageing" || key === "customer_statement" || key === "diesel";
  const jobKey = [key, plant, party?.id, from, to].join(":");
  return (
    <Page>
      <PageHeader title={t("nav.reports")} />
      <div className="no-print grid gap-3">
        <Select
          label={t("web.reports.type")}
          value={key}
          onChange={(id) => setKey(id as Report)}
          options={reports.map((id) => ({ id, label: t(`web.reports.${id}`) }))}
        />
        {(key === "customer_statement" || key === "dues_ageing") && (
          <MasterPicker
            entity="parties"
            label={t("web.trips.customer")}
            selected={party}
            option={namedChoice}
            filters={{ type: "customer" }}
            onSelect={(r) => setParty(r ? namedChoice(r) : null)}
          />
        )}
        {key === "material_sales" && (
          <Select
            label={t("web.stock.unit")}
            value={unit}
            onChange={(id) => setUnit(id as UnitCode)}
            options={UNIT_CODES.map((id) => ({ id, label: t(`units.${id}`) }))}
          />
        )}
        {key === "cashbook" && <PlantField plants={plants} value={plant ?? ""} onChange={setPlant} />}
        {key === "cashbook" || key === "dues_ageing" ? (
          <label className="grid gap-2 font-semibold">
            {t("challan.date")}
            <input
              type="date"
              value={to}
              onChange={(e) => setTo(e.target.value)}
              className="h-12 rounded-xl border bg-card px-3"
            />
          </label>
        ) : (
          <Period from={from} to={to} onFrom={setFrom} onTo={setTo} />
        )}
        <div key={jobKey} className="flex flex-wrap items-start gap-3">
          {exporter && (
            <ExportButton
              kind="ca_export"
              range={{ from: from && from <= to ? from : to, to, plant }}
              disabled={!to}
            />
          )}
          {exporter &&
            query.data &&
            (["xlsx", "csv"] as const).map((format) => (
              <Button
                key={format}
                variant="outline"
                onClick={() => {
                  if (!query.data) return;
                  // The diesel report is built from labels, so the file reads in the screen's language.
                  if (query.data.key === "diesel")
                    saveReportFile(query.data.key, {}, format, dieselSheets(query.data.data, t));
                  else saveReportFile(query.data.key, query.data.data, format);
                }}
              >
                {t(`web.reports.download.${format}`)}
              </Button>
            ))}
          {exporter && downloadable && enabled && (
            <ExportButton
              kind={key === "diesel" ? "diesel_report" : key}
              range={{ ...range, from: key === "dues_ageing" ? to : from }}
              party={party?.id}
            />
          )}
          {query.data && (
            <Button variant="outline" onClick={() => window.print()}>
              {t("web.work.print")}
            </Button>
          )}
        </div>
      </div>
      {!valid && <EmptyState title={t("web.ops.dateRange")} />}
      {query.isFetching && enabled && !query.data && <p role="status">{t("web.working")}</p>}
      {query.isError && <EmptyState title={errorText(t, query.error)} />}
      {query.data && (
        <section className="page-print-sheet grid gap-4">
          <h2 className="text-xl font-bold">{t(`web.reports.${query.data.key}`)}</h2>
          <p className="hidden print:block">
            {key === "cashbook" || key === "dues_ageing" ? to : `${from} – ${to}`}
          </p>
          <ReportRows result={query.data} />
        </section>
      )}
    </Page>
  );
}

function ExportButton({
  kind,
  range,
  party,
  disabled,
}: {
  kind: Export;
  range: Range;
  party?: string;
  disabled?: boolean;
}) {
  const t = useT();
  const { api } = useReady();
  const [id, setId] = useState<string>();
  const start = useMutation({
    mutationFn: () => api.createExport({ ...range, report: kind, party_id: party }),
    onSuccess: ({ job_id }) => setId(job_id),
  });
  const retrieve = useQuery({
    ...apiQuery(api, ["export-file", id], async (a, opts) => {
      const status = await a.exportStatus(id!, opts);
      if (status.status !== "done") return { status: status.status };
      const link = await a.exportDownload(id!, opts);
      return { status: status.status, bytes: await a.downloadFile(link.url, opts) };
    }),
    enabled: Boolean(id),
    refetchInterval: (q) =>
      q.state.data?.status === "done" || q.state.data?.status === "failed" || q.state.status === "error"
        ? false
        : 1200,
  });
  const download = useMutation({
    mutationFn: async () => {
      const data = retrieve.data?.bytes;
      if (!data) return;
      const xlsx = kind === "ca_export";
      const mime = xlsx
        ? "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
        : "application/pdf";
      const url = URL.createObjectURL(new Blob([data], { type: mime }));
      try {
        const link = document.createElement("a");
        link.download = `${kind}-${range.to}.${xlsx ? "xlsx" : "pdf"}`;
        link.href = url;
        link.click();
      } finally {
        setTimeout(() => URL.revokeObjectURL(url), 1000);
      }
    },
  });
  const autoDownloaded = useRef<string | undefined>(undefined);
  const bytes = retrieve.data?.bytes;
  const triggerDownload = download.mutate;
  useEffect(() => {
    if (id && bytes && autoDownloaded.current !== id) {
      autoDownloaded.current = id;
      triggerDownload();
    }
  }, [id, bytes, triggerDownload]);
  const status = retrieve.data?.status;
  const pending =
    start.isPending ||
    Boolean(id && !retrieve.isError && (!status || status === "queued" || status === "running"));
  return (
    <div className="grid gap-2">
      <Button
        variant="outline"
        disabled={pending || disabled}
        onClick={() => {
          if (retrieve.data?.bytes) download.mutate();
          else if (retrieve.isError) void retrieve.refetch();
          else start.mutate();
        }}
      >
        {t(pending ? "web.working" : kind === "ca_export" ? "web.reports.caExport" : "web.billing.download")}
      </Button>
      {status === "done" && retrieve.data?.bytes && (
        <p className="text-sm" role="status">
          {t("web.reports.ready")}
        </p>
      )}
      {status === "failed" && <p role="alert">{t("web.ops.pdfFailed")}</p>}
      {(start.isError || retrieve.isError) && (
        <p role="alert">{errorText(t, start.error ?? retrieve.error)}</p>
      )}
    </div>
  );
}

function ReportRows({ result }: { result: Awaited<ReturnType<typeof loadReport>> }) {
  const t = useT();
  const f = useFormat();
  const { identity } = useReady();
  const plantName = (id: string) => identity.plants.find((p) => p.id === id)?.name ?? "—";
  switch (result.key) {
    case "daily_sales":
      return (
        <>
          <KpiCard label={t("challan.total")} value={f.paise(result.data.totals.total_paise)} />
          <Rows
            rows={result.data.rows}
            rowKey={(r) => r.id}
            columns={[
              { key: "date", header: t("challan.date"), cell: (r) => f.date(r.business_date) },
              { key: "challan", header: t("challan.challanNo"), cell: (r) => r.challan_no },
              { key: "party", header: t("web.trips.customer"), cell: (r) => r.party_name },
              {
                key: "gst",
                header: t("web.billing.kind"),
                cell: (r) => t(r.gst ? "web.billing.kind.tax_invoice" : "web.billing.kind.non_gst_bill"),
              },
              { key: "qty", header: t("units.brass"), cell: (r) => f.qty(r.qty_brass_milli) },
              { key: "value", header: t("common.amount"), cell: (r) => <Money paise={r.total_paise} /> },
            ]}
          />
        </>
      );
    case "material_sales":
      return (
        <Rows
          rows={result.data.rows}
          rowKey={(r) => r.material_id}
          columns={[
            { key: "material", header: t("web.trips.material"), cell: (r) => r.material_name },
            { key: "qty", header: t(`units.${result.data.unit}`), cell: (r) => f.qty(r.qty_milli) },
            { key: "value", header: t("common.amount"), cell: (r) => <Money paise={r.total_paise} /> },
          ]}
        />
      );
    case "dues_ageing":
      return (
        <Rows
          rows={result.data.rows}
          rowKey={(r) => r.party_id}
          columns={[
            { key: "party", header: t("web.trips.customer"), cell: (r) => r.party_name },
            ...result.data.bucket_labels.map((label, i) => ({
              key: label,
              header: label.replace("-", "–"),
              cell: (r: (typeof result.data.rows)[number]) => <Money paise={r.buckets_paise[i]} />,
            })),
            {
              key: "balance",
              header: t("web.ledger.balance"),
              cell: (r) => <Money paise={r.balance_paise} />,
            },
          ]}
        />
      );
    case "customer_statement":
      return (
        <>
          <KpiCard
            label={result.data.party.name}
            value={f.paise(result.data.closing_paise)}
            sub={t("web.ledger.balance")}
          />
          <Rows
            rows={result.data.rows}
            rowKey={(r) => `${r.source_type}:${r.source_id}`}
            columns={[
              { key: "date", header: t("challan.date"), cell: (r) => f.date(r.business_date) },
              {
                key: "ref",
                header: t("web.ledger.entry"),
                cell: (r) => r.challan_no ?? t(`web.ledger.source.${r.source_type}`),
              },
              { key: "debit", header: t("web.ledger.debit"), cell: (r) => <Money paise={r.debit_paise} /> },
              {
                key: "credit",
                header: t("web.ledger.credit"),
                cell: (r) => <Money paise={r.credit_paise} />,
              },
              {
                key: "balance",
                header: t("web.ledger.balance"),
                cell: (r) => <Money paise={r.balance_paise} />,
              },
            ]}
          />
        </>
      );
    case "cashbook":
      return <CashRows data={result.data} />;
    case "boulder_stock":
      return <StockResults data={result.data} plantName={plantName} />;
    case "royalty":
      return <RoyaltyResults data={result.data} plantName={plantName} />;
    case "expenses":
      return (
        <>
          <KpiCard label={t("challan.total")} value={f.paise(result.data.totals.total_paise)} />
          <Rows
            rows={result.data.rows}
            rowKey={(r) => r.category}
            columns={[
              { key: "category", header: t("web.cash.category"), cell: (r) => r.category },
              { key: "count", header: t("web.work.records"), cell: (r) => f.number(r.count) },
              { key: "total", header: t("common.amount"), cell: (r) => <Money paise={r.total_paise} /> },
            ]}
          />
        </>
      );
    case "diesel":
      return (
        <>
          <div className="grid gap-3 sm:grid-cols-2">
            <KpiCard label={t("web.diesel.litres")} value={`${f.qty(result.data.totals.litres_milli)} L`} />
            <KpiCard
              label={t("web.diesel.amount")}
              value={<Money paise={result.data.totals.amount_paise} />}
            />
          </div>
          <Rows
            rows={result.data.rows}
            rowKey={(r) => r.target_id}
            columns={[
              { key: "name", header: t("web.diesel.target"), cell: (r) => r.name },
              { key: "litres", header: t("web.diesel.litres"), cell: (r) => f.qty(r.litres_milli) },
              { key: "amount", header: t("common.amount"), cell: (r) => <Money paise={r.amount_paise} /> },
              {
                key: "km",
                header: t("web.diesel.kmPerLitre"),
                cell: (r) => (r.km_per_litre_milli === null ? "—" : f.qty(r.km_per_litre_milli)),
              },
              {
                key: "lph",
                header: t("web.diesel.litresPerHour"),
                cell: (r) => (r.litres_per_hour_milli === null ? "—" : f.qty(r.litres_per_hour_milli)),
              },
              {
                key: "perTrip",
                header: t("web.diesel.litresPerTrip"),
                cell: (r) => (r.litres_per_trip_milli === null ? "—" : f.qty(r.litres_per_trip_milli)),
              },
              {
                key: "cost",
                header: t("web.diesel.costPerTrip"),
                cell: (r) => (r.cost_per_trip_paise === null ? "—" : <Money paise={r.cost_per_trip_paise} />),
              },
            ]}
          />
        </>
      );
    case "vehicle_freight":
      return (
        <>
          <Rows
            rows={result.data.vehicles}
            rowKey={(r) => `${r.vehicle_id}:${r.vehicle_reg}`}
            columns={[
              {
                key: "vehicle",
                header: t("web.trips.vehicle"),
                cell: (r) => r.vehicle_reg ?? t("challan.customerVehicle"),
              },
              { key: "trips", header: t("nav.trips"), cell: (r) => f.number(r.trips) },
              {
                key: "freight",
                header: t("challan.freight"),
                cell: (r) => <Money paise={r.freight_paise} />,
              },
            ]}
          />
          <Rows
            rows={result.data.freight_by_payee}
            rowKey={(r) => `${r.payee}:${r.transporter_id}`}
            columns={[
              {
                key: "payee",
                header: t("web.reports.payee"),
                cell: (r) => (r.payee ? t(`web.reports.payee.${r.payee}`) : "—"),
              },
              { key: "trips", header: t("nav.trips"), cell: (r) => f.number(r.trips) },
              {
                key: "freight",
                header: t("challan.freight"),
                cell: (r) => <Money paise={r.freight_paise} />,
              },
            ]}
          />
        </>
      );
  }
}
