import { ErrorLine } from "@admin/components/common.tsx";
import { sa, saDownload } from "@admin/lib/api.ts";
import { selectClass } from "@admin/lib/labels.ts";
import type { AuditEntry, TeamMember } from "@admin/lib/ops.ts";
import { ScrollIcon } from "@phosphor-icons/react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { Button } from "@/components/ui/button.tsx";
import { Card } from "@/components/ui/card.tsx";
import { type Column, DataTable } from "@/components/ui/data-table.tsx";
import { EmptyState } from "@/components/ui/empty-state.tsx";
import { Input } from "@/components/ui/input.tsx";
import { Page, PageHeader } from "@/components/ui/page-header.tsx";

const PAGE = 50;

interface Filters {
  super_admin_id: string;
  action: string;
  target_company_code: string;
  trace_id: string;
  from: string;
  to: string;
}
const EMPTY: Filters = {
  super_admin_id: "",
  action: "",
  target_company_code: "",
  trace_id: "",
  from: "",
  to: "",
};

/** `YYYY-MM-DD` in India as the start / end of that IST day, for the API's ISO range. */
const istStart = (d: string) => new Date(`${d}T00:00:00+05:30`).toISOString();
const istEndExclusive = (d: string) =>
  new Date(new Date(`${d}T00:00:00+05:30`).getTime() + 86_400_000).toISOString();

function query(f: Filters, page?: number): string {
  const p = new URLSearchParams();
  if (f.super_admin_id) p.set("super_admin_id", f.super_admin_id);
  if (f.action.trim()) p.set("action", f.action.trim());
  if (/^[A-Za-z0-9]{3,6}$/.test(f.target_company_code.trim()))
    p.set("target_company_code", f.target_company_code.trim());
  if (/^[0-9a-f-]{36}$/i.test(f.trace_id.trim())) p.set("trace_id", f.trace_id.trim());
  if (f.from) p.set("from", istStart(f.from));
  if (f.to) p.set("to", istEndExclusive(f.to));
  if (page) {
    p.set("page", String(page));
    p.set("limit", String(PAGE));
  }
  return p.toString();
}

/** The immutable audit trail (owner only): filters, pages and CSV export. */
export function AuditScreen() {
  const [filters, setFilters] = useState<Filters>(EMPTY);
  const [applied, setApplied] = useState<Filters>(EMPTY);
  const [page, setPage] = useState(1);
  const team = useQuery({
    queryKey: ["team", "all"],
    queryFn: () => sa<{ team: TeamMember[] }>("GET", "/team?include_inactive=true"),
  });
  const log = useQuery({
    queryKey: ["audit", applied, page],
    queryFn: () => sa<{ entries: AuditEntry[]; total: number }>("GET", `/audit-logs?${query(applied, page)}`),
  });
  const csv = useMutation({ mutationFn: () => saDownload(`/audit-logs/export.csv?${query(applied)}`) });
  const set = (k: keyof Filters) => (e: { target: { value: string } }) =>
    setFilters((f) => ({ ...f, [k]: e.target.value }));
  const total = log.data?.total ?? 0;
  const pages = Math.max(1, Math.ceil(total / PAGE));

  const columns: Column<AuditEntry>[] = [
    {
      key: "at",
      header: "When",
      cell: (e) => (
        <span className="tnum whitespace-nowrap">{new Date(e.created_at).toLocaleString("en-IN")}</span>
      ),
    },
    { key: "who", header: "Admin", cell: (e) => e.admin_name ?? e.admin_email ?? "—" },
    {
      key: "action",
      header: "Action",
      cell: (e) => <span className="font-mono text-sm font-semibold">{e.action}</span>,
    },
    {
      key: "co",
      header: "Company",
      cell: (e) => <span className="font-mono">{e.target_company_code ?? "—"}</span>,
    },
    { key: "why", header: "Reason", cell: (e) => e.reason_note ?? e.reason_code ?? "—" },
    {
      key: "trace",
      header: "Trace",
      cell: (e) => <span className="font-mono text-xs">{e.trace_id?.slice(0, 8) ?? "—"}</span>,
    },
  ];
  return (
    <Page>
      <PageHeader
        title="Audit log"
        sub="Append-only record of every console action"
        actions={
          <Button variant="outline" disabled={csv.isPending} onClick={() => csv.mutate()}>
            Export CSV
          </Button>
        }
      />
      <form
        className="grid gap-3 md:grid-cols-3"
        aria-label="Audit filters"
        onSubmit={(e) => {
          e.preventDefault();
          setApplied(filters);
          setPage(1);
        }}
      >
        <select
          aria-label="Admin"
          className={selectClass}
          value={filters.super_admin_id}
          onChange={set("super_admin_id")}
        >
          <option value="">Any admin</option>
          {team.data?.team.map((m) => (
            <option key={m.id} value={m.id}>
              {m.name}
            </option>
          ))}
        </select>
        <Input
          aria-label="Action"
          placeholder="Action (account.* or exact)"
          value={filters.action}
          onChange={set("action")}
        />
        <Input
          aria-label="Company code"
          placeholder="Company code"
          maxLength={6}
          value={filters.target_company_code}
          onChange={set("target_company_code")}
        />
        <Input
          aria-label="Trace ID"
          placeholder="Trace ID"
          value={filters.trace_id}
          onChange={set("trace_id")}
        />
        <Input aria-label="From date" type="date" value={filters.from} onChange={set("from")} />
        <Input aria-label="To date" type="date" value={filters.to} onChange={set("to")} />
        <div className="flex gap-2 md:col-span-3">
          <Button type="submit">Apply filters</Button>
          <Button
            type="button"
            variant="ghost"
            onClick={() => {
              setFilters(EMPTY);
              setApplied(EMPTY);
              setPage(1);
            }}
          >
            Clear
          </Button>
        </div>
      </form>
      <ErrorLine error={log.error ?? csv.error} />
      <Card>
        <DataTable
          columns={columns}
          rows={log.data?.entries ?? []}
          rowKey={(e) => e.id}
          loading={log.isPending}
          empty={<EmptyState icon={ScrollIcon} title="No entries match" />}
        />
      </Card>
      <div className="flex items-center justify-between text-sm">
        <span className="tnum">{total} entries</span>
        <div className="flex items-center gap-2">
          <Button size="sm" variant="outline" disabled={page <= 1} onClick={() => setPage((p) => p - 1)}>
            Previous
          </Button>
          <span className="tnum">
            Page {page} of {pages}
          </span>
          <Button size="sm" variant="outline" disabled={page >= pages} onClick={() => setPage((p) => p + 1)}>
            Next
          </Button>
        </div>
      </div>
    </Page>
  );
}
