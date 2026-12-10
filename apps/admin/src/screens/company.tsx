import { type Account, type CompanyDetail, errorMessage, sa, setReason } from "@admin/lib/api.ts";
import { STATUS, stageLabel } from "@admin/lib/labels.ts";
import { useAdmin } from "@admin/lib/session.tsx";
import { DevicesBinTab } from "@admin/screens/tabs/devices-bin.tsx";
import { MastersTab } from "@admin/screens/tabs/masters.tsx";
import { OperationsTab } from "@admin/screens/tabs/operations.tsx";
import { OverviewTab } from "@admin/screens/tabs/overview.tsx";
import { PlantsTab } from "@admin/screens/tabs/plants.tsx";
import { ReportsTab } from "@admin/screens/tabs/reports.tsx";
import { TeamTab } from "@admin/screens/tabs/team.tsx";
import { SignOutIcon, WarningIcon } from "@phosphor-icons/react";
import { useQuery } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { Link, useParams, useSearchParams } from "react-router";
import { Input } from "@/components/ui/input.tsx";
import { Page, PageHeader } from "@/components/ui/page-header.tsx";
import { Skeleton } from "@/components/ui/skeleton.tsx";
import { StatusBadge } from "@/components/ui/status-badge.tsx";
import { cn } from "@/lib/utils.ts";

const TABS = [
  { key: "overview", label: "Overview & plan" },
  { key: "plants", label: "Plants & settings", workspace: true },
  { key: "team", label: "Team & passwords", workspace: true },
  { key: "masters", label: "Masters & import", workspace: true },
  { key: "operations", label: "Trips, billing & cash", workspace: true },
  { key: "reports", label: "Reports & exports", workspace: true },
  { key: "devices", label: "Devices & recycle bin", workspace: true },
] as const;

type TabKey = (typeof TABS)[number]["key"];

/**
 * Sticky amber context bar: [COMPANY_CODE] name · status · Exit Workspace. It stays on screen for
 * every tab, and every call below it carries X-Target-Account-Id for this company (lib/api.ts).
 */
function ContextBar({ account, askReason }: { account: Account; askReason: boolean }) {
  const [reason, setText] = useState("");
  useEffect(() => {
    setReason(reason);
    return () => setReason("");
  }, [reason]);
  return (
    <div className="sticky top-0 z-20 border-b border-warning bg-warning-soft px-4 py-2.5 text-warning-strong md:px-8">
      <div className="flex flex-wrap items-center gap-3">
        <WarningIcon weight="fill" className="size-5" />
        <span className="font-mono font-bold">[{account.company_code}]</span>
        <span className="font-semibold">{account.name}</span>
        <StatusBadge tone={STATUS[account.status].tone}>{STATUS[account.status].label}</StatusBadge>
        <Link
          to="/companies"
          className="ml-auto inline-flex items-center gap-1.5 rounded-lg border border-warning px-3 py-1.5 text-sm font-semibold"
        >
          <SignOutIcon /> Exit workspace
        </Link>
      </div>
      {askReason && (
        <div className="mt-2 flex flex-wrap items-center gap-2 text-sm">
          <label htmlFor="ctx-reason" className="font-semibold">
            Reason / case ID
          </label>
          <Input
            id="ctx-reason"
            value={reason}
            maxLength={300}
            onChange={(e) => setText(e.target.value)}
            placeholder="Required for money edits, e.g. CD-10042 or “wrong customer, per call”"
            className="h-9 max-w-xl flex-1 bg-card"
          />
        </div>
      )}
    </div>
  );
}

export function CompanyScreen() {
  const { id = "" } = useParams();
  const role = useAdmin().data?.role;
  const [params, setParams] = useSearchParams();
  const detail = useQuery({
    queryKey: ["account", id],
    queryFn: () => sa<CompanyDetail>("GET", `/accounts/${id}`),
  });
  if (detail.error)
    return (
      <Page>
        <p className="text-danger-strong">{errorMessage(detail.error)}</p>
      </Page>
    );
  if (!detail.data)
    return (
      <Page>
        <Skeleton className="h-40" />
      </Page>
    );
  const data = detail.data;
  const { account } = data;
  // Billing staff manage the plan only; the workspace API refuses them.
  const tabs = TABS.filter((t) => !("workspace" in t) || role !== "billing");
  const live = account.onboarding_stage === "live";
  const blocked = role === "onboarding" && live;
  const current: TabKey = tabs.some((t) => t.key === params.get("tab"))
    ? (params.get("tab") as TabKey)
    : "overview";
  return (
    <>
      <ContextBar account={account} askReason={role === "support" || role === "owner"} />
      <Page>
        <PageHeader
          title={account.name}
          sub={`Plan ${account.plan_code} · max ${account.max_plants} plant(s) · onboarding: ${stageLabel(account.onboarding_stage)}`}
        />
        <nav aria-label="Company sections" className="flex flex-wrap gap-1 border-b">
          {tabs.map((t) => (
            <button
              type="button"
              key={t.key}
              onClick={() => setParams({ tab: t.key }, { replace: true })}
              aria-current={current === t.key ? "page" : undefined}
              className={cn(
                "-mb-px border-b-2 px-3 py-2 text-sm font-semibold",
                current === t.key
                  ? "border-primary text-foreground"
                  : "border-transparent text-muted-foreground hover:text-foreground",
              )}
            >
              {t.label}
            </button>
          ))}
        </nav>
        {blocked && current !== "overview" ? (
          <p className="text-danger-strong">The company is live. Only an owner or support can edit it now.</p>
        ) : (
          <>
            {current === "overview" && <OverviewTab data={data} role={role} />}
            {current === "plants" && <PlantsTab data={data} role={role} />}
            {current === "team" && <TeamTab data={data} role={role} />}
            {current === "masters" && <MastersTab data={data} />}
            {current === "operations" && <OperationsTab data={data} />}
            {current === "reports" && <ReportsTab data={data} />}
            {current === "devices" && <DevicesBinTab data={data} role={role} />}
          </>
        )}
      </Page>
    </>
  );
}
