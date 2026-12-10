import { errorMessage, sa } from "@admin/lib/api.ts";
import { selectClass } from "@admin/lib/labels.ts";
import { PulseIcon } from "@phosphor-icons/react";
import { useQuery } from "@tanstack/react-query";
import { type FormEvent, useState } from "react";
import { Badge } from "@/components/ui/badge.tsx";
import { Button } from "@/components/ui/button.tsx";
import { Card } from "@/components/ui/card.tsx";
import { type Column, DataTable } from "@/components/ui/data-table.tsx";
import { EmptyState } from "@/components/ui/empty-state.tsx";
import { Input } from "@/components/ui/input.tsx";
import { Page, PageHeader } from "@/components/ui/page-header.tsx";

interface Line {
  id: string;
  received_at: string;
  company_code: string;
  device_id: string | null;
  src: string;
  lvl: "debug" | "info" | "warn" | "error";
  evt: string;
  trace_id: string | null;
  app_version: string | null;
  data: Record<string, unknown>;
}

const LEVEL: Record<Line["lvl"], "muted" | "default" | "warning" | "danger"> = {
  debug: "muted",
  info: "default",
  warn: "warning",
  error: "danger",
};

/** The pieces of a datetime-local value as an ISO instant, or undefined when blank. */
const iso = (v: string) => (v ? new Date(v).toISOString() : undefined);

/** diag_logs explorer: technical lines only, always inside a time window (max 7 days). */
export function DiagnosticsScreen() {
  const [f, setF] = useState({ from: "", to: "", company: "", device: "", trace: "", evt: "", lvl: "" });
  const [applied, setApplied] = useState<string | null>("");
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) =>
    setF({ ...f, [k]: e.target.value });

  function apply(e: FormEvent) {
    e.preventDefault();
    const p = new URLSearchParams();
    const add = (k: string, v: string | undefined) => v && p.set(k, v);
    add("from", iso(f.from));
    add("to", iso(f.to));
    add("company_code", f.company.trim().toUpperCase());
    add("device_id", f.device.trim());
    add("trace_id", f.trace.trim());
    add("event_type", f.evt.trim());
    add("level", f.lvl);
    setApplied(p.toString());
  }
  const logs = useQuery({
    queryKey: ["diag-logs", applied],
    enabled: applied !== null,
    queryFn: () => sa<{ lines: Line[] }>("GET", `/diag-logs?${applied}`),
  });

  const columns: Column<Line>[] = [
    {
      key: "at",
      header: "Received",
      cell: (l) => <span className="tnum">{new Date(l.received_at).toLocaleString("en-IN")}</span>,
    },
    { key: "co", header: "Company", cell: (l) => <span className="font-mono">{l.company_code}</span> },
    { key: "lvl", header: "Level", cell: (l) => <Badge variant={LEVEL[l.lvl]}>{l.lvl}</Badge> },
    { key: "evt", header: "Event", cell: (l) => <span className="font-mono">{l.evt}</span> },
    { key: "src", header: "Source", cell: (l) => `${l.src}${l.app_version ? ` ${l.app_version}` : ""}` },
    {
      key: "trace",
      header: "Trace",
      cell: (l) => <span className="font-mono text-xs">{l.trace_id?.slice(0, 8) ?? "—"}</span>,
    },
    {
      key: "data",
      header: "Data",
      cell: (l) => <span className="font-mono text-xs">{JSON.stringify(l.data)}</span>,
    },
  ];

  return (
    <Page>
      <PageHeader
        title="Diagnostics"
        sub="Technical lines from devices and the API. No names or amounts are stored."
      />
      <form onSubmit={apply} className="grid gap-3 md:grid-cols-4">
        <div className="grid gap-1 text-sm font-semibold">
          <label htmlFor="diag-from">From</label>
          <Input id="diag-from" type="datetime-local" value={f.from} onChange={set("from")} />
        </div>
        <div className="grid gap-1 text-sm font-semibold">
          <label htmlFor="diag-to">To</label>
          <Input id="diag-to" type="datetime-local" value={f.to} onChange={set("to")} />
        </div>
        <Input
          aria-label="Company code"
          placeholder="Company code"
          maxLength={6}
          value={f.company}
          onChange={set("company")}
        />
        <Input aria-label="Device id" placeholder="Device id" value={f.device} onChange={set("device")} />
        <Input aria-label="Trace id" placeholder="Trace id" value={f.trace} onChange={set("trace")} />
        <Input
          aria-label="Event type"
          placeholder="Event, e.g. sync.push"
          value={f.evt}
          onChange={set("evt")}
        />
        <select aria-label="Level" className={selectClass} value={f.lvl} onChange={set("lvl")}>
          <option value="">Any level</option>
          {(["error", "warn", "info", "debug"] as const).map((l) => (
            <option key={l} value={l}>
              {l}
            </option>
          ))}
        </select>
        <Button type="submit">Search</Button>
      </form>
      <p className="text-sm text-muted-foreground">
        Without a range the last 24 hours are searched; the longest range is 7 days.
      </p>
      <Card>
        {logs.error ? (
          <p className="p-5 text-danger-strong">{errorMessage(logs.error)}</p>
        ) : (
          <DataTable
            columns={columns}
            rows={logs.data?.lines ?? []}
            rowKey={(r) => r.id}
            loading={logs.isPending}
            empty={<EmptyState icon={PulseIcon} title="No lines in this window" />}
          />
        )}
      </Card>
    </Page>
  );
}
