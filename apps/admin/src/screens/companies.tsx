import { type Dealer, type DirectoryRow, errorMessage, type Status, sa } from "@admin/lib/api.ts";
import { STATUS, selectClass, stageLabel } from "@admin/lib/labels.ts";
import { can, useAdmin } from "@admin/lib/session.tsx";
import { BuildingsIcon, PlusIcon } from "@phosphor-icons/react";
import { useQuery } from "@tanstack/react-query";
import { useDeferredValue, useState } from "react";
import { Link, useNavigate } from "react-router";
import { Badge } from "@/components/ui/badge.tsx";
import { Button } from "@/components/ui/button.tsx";
import { Card } from "@/components/ui/card.tsx";
import { ChipFilter, SearchField } from "@/components/ui/controls.tsx";
import { type Column, DataTable } from "@/components/ui/data-table.tsx";
import { EmptyState } from "@/components/ui/empty-state.tsx";
import { Page, PageHeader } from "@/components/ui/page-header.tsx";
import { StatusBadge } from "@/components/ui/status-badge.tsx";

type Filter = "all" | Status;

/** Companies directory: search by company code, business name or phone; filter by status and dealer. */
export function CompaniesScreen() {
  const role = useAdmin().data?.role;
  const navigate = useNavigate();
  const [q, setQ] = useState("");
  const [status, setStatus] = useState<Filter>("all");
  const [dealer, setDealer] = useState("");
  const query = useDeferredValue(q.trim());

  const params = new URLSearchParams();
  if (query) params.set("q", query);
  if (status !== "all") params.set("status", status);
  if (dealer) params.set("dealer_id", dealer);
  const list = useQuery({
    queryKey: ["accounts", params.toString()],
    queryFn: () => sa<{ accounts: DirectoryRow[] }>("GET", `/accounts?${params}`),
  });
  const dealers = useQuery({
    queryKey: ["dealers"],
    queryFn: () => sa<{ dealers: Dealer[] }>("GET", "/dealers"),
    enabled: can(role, "onboarding", "billing"),
  });
  const dealerName = new Map((dealers.data?.dealers ?? []).map((d) => [d.id, d.name]));

  const columns: Column<DirectoryRow>[] = [
    {
      key: "code",
      header: "Code",
      cell: (r) => <span className="font-mono font-semibold">{r.company_code}</span>,
    },
    {
      key: "name",
      header: "Company",
      cell: (r) => (
        <div>
          <div className="font-semibold">{r.name}</div>
          {r.city && <div className="text-sm text-muted-foreground">{r.city}</div>}
        </div>
      ),
    },
    {
      key: "phone",
      header: "Owner phone",
      cell: (r) => <span className="tnum">{r.owner_phone ?? r.contact_phone ?? "—"}</span>,
    },
    {
      key: "status",
      header: "Status",
      cell: (r) => <StatusBadge tone={STATUS[r.status].tone}>{STATUS[r.status].label}</StatusBadge>,
    },
    {
      key: "stage",
      header: "Onboarding",
      cell: (r) => (
        <Badge variant={r.onboarding_stage === "live" ? "success" : "default"}>
          {stageLabel(r.onboarding_stage)}
        </Badge>
      ),
    },
    {
      key: "dealer",
      header: "Dealer",
      cell: (r) => (r.dealer_id ? (dealerName.get(r.dealer_id) ?? "—") : "—"),
    },
    {
      key: "renews",
      header: "Renews",
      cell: (r) => <span className="tnum">{r.renews_on ?? r.trial_ends_at ?? "—"}</span>,
    },
  ];

  return (
    <Page>
      <PageHeader
        title="Companies"
        sub="Every crusher company on CrusherDesk"
        actions={
          can(role, "onboarding", "billing") && (
            <Button asChild>
              <Link to="/companies/new">
                <PlusIcon weight="bold" /> New company
              </Link>
            </Button>
          )
        }
      />
      <div className="flex flex-col gap-3 md:flex-row md:items-center">
        <SearchField
          value={q}
          onChange={setQ}
          placeholder="Code, company name or phone"
          className="md:w-96"
        />
        {dealers.data && (
          <select
            aria-label="Dealer"
            className={`${selectClass} md:w-56`}
            value={dealer}
            onChange={(e) => setDealer(e.target.value)}
          >
            <option value="">All dealers</option>
            {dealers.data.dealers.map((d) => (
              <option key={d.id} value={d.id}>
                {d.name}
              </option>
            ))}
          </select>
        )}
      </div>
      <ChipFilter<Filter>
        value={status}
        onChange={setStatus}
        options={[
          { value: "all", label: "All" },
          ...(["trial", "active", "grace", "read_only", "suspended"] as const).map((s) => ({
            value: s,
            label: STATUS[s].label,
          })),
        ]}
      />
      <Card>
        {list.error ? (
          <p className="p-5 text-danger-strong">{errorMessage(list.error)}</p>
        ) : (
          <DataTable
            columns={columns.map((c) => ({
              ...c,
              cell: (r: DirectoryRow) => (
                <button
                  type="button"
                  className="w-full text-left"
                  onClick={() => navigate(`/companies/${r.id}`)}
                >
                  {c.cell(r)}
                </button>
              ),
            }))}
            rows={list.data?.accounts ?? []}
            rowKey={(r) => r.id}
            loading={list.isPending}
            empty={<EmptyState icon={BuildingsIcon} title="No companies match" />}
            mobileRow={(r) => (
              <Link to={`/companies/${r.id}`} className="flex items-center justify-between gap-3 px-4 py-3">
                <div className="min-w-0">
                  <div className="font-semibold">
                    <span className="font-mono">{r.company_code}</span> · {r.name}
                  </div>
                  <div className="tnum text-sm text-muted-foreground">
                    {r.owner_phone ?? r.contact_phone ?? ""}
                  </div>
                </div>
                <StatusBadge tone={STATUS[r.status].tone}>{STATUS[r.status].label}</StatusBadge>
              </Link>
            )}
          />
        )}
      </Card>
    </Page>
  );
}
