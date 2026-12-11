import { ErrorLine, Section, today } from "@admin/components/common.tsx";
import { type CompanyDetail, sa, saDownload } from "@admin/lib/api.ts";
import { selectClass } from "@admin/lib/labels.ts";
import { useMutation, useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { Badge } from "@/components/ui/badge.tsx";
import { Button } from "@/components/ui/button.tsx";
import { Field } from "@/components/ui/controls.tsx";
import { Input } from "@/components/ui/input.tsx";

const REPORTS = [
  { value: "daily-sales", label: "Daily sales" },
  { value: "material-sales", label: "Material-wise sales" },
  { value: "dues-ageing", label: "Dues ageing" },
  { value: "boulder-stock", label: "Boulder stock" },
  { value: "boulder-yield", label: "Boulder intake vs dispatch" },
  { value: "expenses", label: "Expenses" },
  { value: "vehicle-freight", label: "Vehicle freight" },
  { value: "royalty-register", label: "Royalty register" },
] as const;

const EXPORTS = [
  { value: "ca_export", label: "CA workbook (XLSX)" },
  { value: "daily_sales", label: "Daily sales (PDF)" },
  { value: "dues_ageing", label: "Dues ageing (PDF)" },
] as const;

const first = (d: string) => `${d.slice(0, 8)}01`;

/** Every live report as the company's owner sees it, then the downloads (named {company_code}_…). */
export function ReportsTab({ data }: { data: CompanyDetail }) {
  const id = data.account.id;
  const [plant, setPlant] = useState(data.plants[0]?.id ?? "");
  const [range, setRange] = useState({ from: first(today()), to: today() });
  const [report, setReport] = useState<(typeof REPORTS)[number]["value"]>("daily-sales");
  const run = useQuery({
    queryKey: ["ws-report", id, report, plant, range.from, range.to],
    enabled: Boolean(plant),
    queryFn: () => {
      const p = new URLSearchParams({ plant });
      if (report !== "dues-ageing") {
        p.set("from", range.from);
        p.set("to", range.to);
      }
      return sa<Record<string, unknown>>("GET", `/accounts/${id}/workspace/reports/${report}?${p}`);
    },
  });
  const rows = tableOf(run.data);
  return (
    <>
      <Section title="Live reports">
        <div className="grid gap-4 p-5">
          <div className="flex flex-wrap items-end gap-3">
            <Field label="Report" htmlFor="r-report">
              <select
                id="r-report"
                className={selectClass}
                value={report}
                onChange={(e) => setReport(e.target.value as typeof report)}
              >
                {REPORTS.map((r) => (
                  <option key={r.value} value={r.value}>
                    {r.label}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Plant" htmlFor="r-plant">
              <select
                id="r-plant"
                className={selectClass}
                value={plant}
                onChange={(e) => setPlant(e.target.value)}
              >
                {data.plants.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.code}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="From" htmlFor="r-from">
              <Input
                id="r-from"
                type="date"
                value={range.from}
                onChange={(e) => setRange({ ...range, from: e.target.value })}
              />
            </Field>
            <Field label="To" htmlFor="r-to">
              <Input
                id="r-to"
                type="date"
                value={range.to}
                onChange={(e) => setRange({ ...range, to: e.target.value })}
              />
            </Field>
          </div>
          <ErrorLine error={run.error} />
          {rows.length > 0 ? (
            <div className="overflow-x-auto rounded-xl border">
              <table className="w-full text-left text-sm">
                <thead className="bg-surface text-muted-foreground">
                  <tr>
                    {Object.keys(rows[0] ?? {}).map((k) => (
                      <th key={k} className="px-3 py-2 font-semibold">
                        {k.replace(/_/g, " ")}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {rows.slice(0, 200).map((r, i) => (
                    // biome-ignore lint/suspicious/noArrayIndexKey: report rows have no id
                    <tr key={i} className="border-t">
                      {Object.keys(rows[0] ?? {}).map((k) => (
                        <td key={k} className="tnum px-3 py-1.5">
                          {cell(r[k])}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            !run.isPending && <p className="text-sm text-muted-foreground">No rows for this selection.</p>
          )}
        </div>
      </Section>
      <Exports accountId={id} company={data.account.company_code} plant={plant} range={range} />
    </>
  );
}

/** The first array of objects in a report response (reports differ in their wrapper keys). */
function tableOf(data: Record<string, unknown> | undefined): Record<string, unknown>[] {
  if (!data) return [];
  for (const v of Object.values(data))
    if (Array.isArray(v) && v.length > 0 && typeof v[0] === "object" && v[0] !== null)
      return v as Record<string, unknown>[];
  return [];
}

const cell = (v: unknown) =>
  v === null || v === undefined ? "" : typeof v === "object" ? JSON.stringify(v) : String(v);

interface ExportStatus {
  id: string;
  status: "queued" | "running" | "done" | "failed";
}

function Exports({
  accountId,
  company,
  plant,
  range,
}: {
  accountId: string;
  company: string;
  plant: string;
  range: { from: string; to: string };
}) {
  const [kind, setKind] = useState<(typeof EXPORTS)[number]["value"]>("ca_export");
  const [job, setJob] = useState<string | null>(null);
  const create = useMutation({
    mutationFn: () =>
      sa<{ job_id: string }>("POST", `/accounts/${accountId}/workspace/exports`, {
        report: kind,
        plant,
        ...range,
      }),
    onSuccess: (r) => setJob(r.job_id),
  });
  const status = useQuery({
    queryKey: ["ws-export", accountId, job],
    enabled: Boolean(job),
    queryFn: () => sa<ExportStatus>("GET", `/accounts/${accountId}/workspace/exports/${job}`),
    refetchInterval: (q) =>
      q.state.data?.status === "done" || q.state.data?.status === "failed" ? false : 3000,
  });
  const download = useMutation({
    mutationFn: () => saDownload(`/accounts/${accountId}/workspace/exports/${job}/download`),
  });
  return (
    <Section title="Exports">
      <div className="grid gap-3 p-5">
        <div className="flex flex-wrap items-end gap-3">
          <Field label="Export" htmlFor="e-kind">
            <select
              id="e-kind"
              className={selectClass}
              value={kind}
              onChange={(e) => {
                setKind(e.target.value as typeof kind);
                setJob(null);
              }}
            >
              {EXPORTS.map((x) => (
                <option key={x.value} value={x.value}>
                  {x.label}
                </option>
              ))}
            </select>
          </Field>
          <Button disabled={!plant || create.isPending} onClick={() => create.mutate()}>
            Prepare export
          </Button>
          {status.data && (
            <Badge
              variant={
                status.data.status === "done"
                  ? "success"
                  : status.data.status === "failed"
                    ? "danger"
                    : "muted"
              }
            >
              {status.data.status}
            </Badge>
          )}
          {status.data?.status === "done" && (
            <Button variant="outline" disabled={download.isPending} onClick={() => download.mutate()}>
              Download
            </Button>
          )}
        </div>
        <p className="text-sm text-muted-foreground">
          Files are named <span className="font-mono">{company}_…</span>. PDFs follow the plant's challan
          language (Marathi or English).
        </p>
        <ErrorLine error={create.error ?? status.error ?? download.error} />
      </div>
    </Section>
  );
}
