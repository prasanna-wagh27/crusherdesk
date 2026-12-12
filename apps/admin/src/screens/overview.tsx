import { ActionDialog, ErrorLine, Section } from "@admin/components/common.tsx";
import { sa } from "@admin/lib/api.ts";
import type { Overview, SearchResult } from "@admin/lib/ops.ts";
import { can, useAdmin } from "@admin/lib/session.tsx";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Link, useNavigate } from "react-router";
import { Badge } from "@/components/ui/badge.tsx";
import { Button } from "@/components/ui/button.tsx";
import { Field } from "@/components/ui/controls.tsx";
import { Input } from "@/components/ui/input.tsx";
import { KpiCard } from "@/components/ui/kpi-card.tsx";
import { Page, PageHeader } from "@/components/ui/page-header.tsx";
import { useToast } from "@/components/ui/toast.tsx";

const dateTime = (iso: string) => new Date(iso).toLocaleString("en-IN");

/** Executive overview: the landing page. KPIs, renewals, OTP quota, infra health and the DR drill card. */
export function OverviewScreen() {
  const role = useAdmin().data?.role;
  const overview = useQuery({
    queryKey: ["overview"],
    queryFn: () => sa<Overview>("GET", "/overview"),
    refetchInterval: 60_000,
  });
  const o = overview.data;
  const loading = overview.isPending;
  const cases = o?.support_cases.by_priority;
  return (
    <Page>
      <PageHeader title="Overview" sub="Companies, renewals, support, fleet and infrastructure" />
      <QuickJump />
      <ErrorLine error={overview.error} />
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4" data-testid="kpis">
        <KpiCard label="Active companies" value={o?.accounts.active} loading={loading} />
        <KpiCard label="Trial companies" value={o?.accounts.trial} loading={loading} />
        <KpiCard
          label="Renewals due in 7 days"
          value={o?.renewals.due_7d}
          sub={o ? `${o.renewals.due_14d} within 14 days` : undefined}
          tone={o && o.renewals.due_7d > 0 ? "warning" : undefined}
          loading={loading}
        />
        <KpiCard
          label="Overdue renewals"
          value={o?.renewals.overdue}
          tone={o && o.renewals.overdue > 0 ? "danger" : undefined}
          loading={loading}
        />
        <KpiCard
          label="Open support cases"
          value={o?.support_cases.open}
          sub={cases ? `${cases.blocking} blocking · ${cases.normal} normal · ${cases.low} low` : undefined}
          tone={cases && cases.blocking > 0 ? "danger" : undefined}
          loading={loading}
        />
        <KpiCard
          label="Cabin devices offline > 24 h"
          value={o?.devices_offline_24h}
          tone={o && o.devices_offline_24h > 0 ? "warning" : undefined}
          loading={loading}
        />
        <KpiCard
          label="Failed jobs (24 h)"
          value={o?.jobs.failed_24h}
          tone={o && o.jobs.failed_24h > 0 ? "danger" : undefined}
          loading={loading}
        />
        <KpiCard
          label="WhatsApp OTP today"
          value={o ? `${o.otp.unique_today} / ${o.otp.limit}` : undefined}
          sub={o ? `${o.otp.pct}% of the unique-user quota` : undefined}
          tone={o?.otp.alert_80_pct ? "warning" : undefined}
          loading={loading}
        />
      </div>
      <div className="grid gap-5 lg:grid-cols-2">
        <Renewals rows={o?.renewals.upcoming ?? []} />
        <OtpQuota otp={o?.otp} />
      </div>
      <div className="grid gap-5 lg:grid-cols-2">
        <Infra infra={o?.infra} />
        <BackupCard backup={o?.infra.backup} canLog={can(role)} />
      </div>
    </Page>
  );
}

function QuickJump() {
  const navigate = useNavigate();
  const [q, setQ] = useState("");
  const [result, setResult] = useState<SearchResult | null>(null);
  const search = useMutation({
    mutationFn: () => sa<SearchResult>("GET", `/search?q=${encodeURIComponent(q.trim())}`),
    onSuccess: (r) => {
      setResult(r);
      // One clear hit goes straight there.
      if (r.accounts.length + r.cases.length === 1)
        navigate(r.cases[0] ? "/support" : `/companies/${r.accounts[0]?.id}`);
    },
  });
  return (
    <form
      className="grid gap-2"
      aria-label="Quick jump search"
      onSubmit={(e) => {
        e.preventDefault();
        search.mutate();
      }}
    >
      <div className="flex gap-2">
        <Input
          aria-label="Quick jump"
          placeholder="Company code, phone or case # (CD-10001)"
          value={q}
          onChange={(e) => {
            setQ(e.target.value);
            setResult(null);
          }}
        />
        <Button type="submit" disabled={q.trim().length < 2 || search.isPending}>
          Jump
        </Button>
      </div>
      <ErrorLine error={search.error} />
      {result && (
        <ul className="divide-y rounded-xl border bg-card text-sm" aria-label="Quick jump results">
          {result.accounts.map((a) => (
            <li key={a.id}>
              <Link className="flex gap-3 px-4 py-2.5 hover:bg-muted" to={`/companies/${a.id}`}>
                <span className="font-mono font-bold">{a.company_code}</span>
                <span>{a.name}</span>
                <Badge variant="muted">{a.status}</Badge>
              </Link>
            </li>
          ))}
          {result.cases.map((c) => (
            <li key={c.id}>
              <Link className="flex gap-3 px-4 py-2.5 hover:bg-muted" to="/support">
                <span className="font-mono font-bold">{c.case_no}</span>
                <span>
                  {c.company_code} · {c.status}
                </span>
              </Link>
            </li>
          ))}
          {result.accounts.length + result.cases.length === 0 && (
            <li className="px-4 py-2.5 text-muted-foreground">Nothing matches.</li>
          )}
        </ul>
      )}
    </form>
  );
}

function Renewals({ rows }: { rows: Overview["renewals"]["upcoming"] }) {
  return (
    <Section title="Renewals and trials ending (14 days)">
      <ul className="divide-y" aria-label="Renewal alerts">
        {rows.map((r) => (
          <li
            key={r.company_code}
            className="flex flex-wrap items-center justify-between gap-2 px-5 py-2.5 text-sm"
          >
            <span>
              <span className="font-mono font-bold">{r.company_code}</span> · {r.name}{" "}
              <span className="text-muted-foreground">({r.status})</span>
            </span>
            <Badge variant={r.days_left < 0 ? "danger" : r.days_left <= 7 ? "warning" : "muted"}>
              {r.days_left < 0
                ? `${-r.days_left} d overdue`
                : r.days_left === 0
                  ? "today"
                  : `in ${r.days_left} d`}
            </Badge>
          </li>
        ))}
        {rows.length === 0 && <li className="px-5 py-3 text-sm text-muted-foreground">Nothing due.</li>}
      </ul>
    </Section>
  );
}

function OtpQuota({ otp }: { otp: Overview["otp"] | undefined }) {
  const pct = Math.min(otp?.pct ?? 0, 100);
  return (
    <Section
      title="WhatsApp OTP quota (24 h)"
      action={
        otp?.alert_80_pct && <Badge variant="warning">80% reached: verify the business with Meta</Badge>
      }
    >
      <div className="grid gap-2 p-5">
        <div
          role="progressbar"
          aria-label="OTP unique users today"
          aria-valuenow={pct}
          aria-valuemin={0}
          aria-valuemax={100}
          className="h-4 overflow-hidden rounded-full bg-muted"
        >
          <div
            className={`h-full ${otp?.alert_80_pct ? "bg-warning" : "bg-primary"}`}
            style={{ width: `${pct}%` }}
          />
        </div>
        <p className="tnum text-sm">
          <span className="text-2xl font-bold">{otp?.unique_today ?? "—"}</span> of {otp?.limit ?? "—"} unique
          users
        </p>
        {otp && !otp.configured && (
          <p className="text-sm text-warning-strong">
            {otp.provider === "minimoth" ? "MiniMoth" : "WhatsApp"} is not configured on the API.
          </p>
        )}
        <Link to="/otp" className="text-sm font-semibold underline">
          OTP details
        </Link>
      </div>
    </Section>
  );
}

function Health({ label, ok, ms }: { label: string; ok: boolean | undefined; ms?: number }) {
  return (
    <li className="flex items-center justify-between px-5 py-2.5 text-sm">
      <span className="font-semibold">{label}</span>
      {ok === undefined ? (
        "—"
      ) : (
        <Badge variant={ok ? "success" : "danger"}>
          {ok ? "up" : "down"}
          {ms !== undefined && <span className="tnum"> · {ms} ms</span>}
        </Badge>
      )}
    </li>
  );
}

function Infra({ infra }: { infra: Overview["infra"] | undefined }) {
  return (
    <Section title="Infrastructure">
      <ul className="divide-y">
        <Health label="Postgres" ok={infra?.postgres.ok} ms={infra?.postgres.ms} />
        <Health label="Valkey" ok={infra?.valkey.ok} ms={infra?.valkey.ms} />
        {infra?.queues.map((q) => (
          <li key={q.queue} className="flex items-center justify-between px-5 py-2.5 text-sm">
            <span>
              Queue <span className="font-mono">{q.queue}</span>
            </span>
            <span className="tnum">
              depth {q.depth}
              {q.failed > 0 && (
                <span className="ml-2 font-semibold text-danger-strong">{q.failed} failed</span>
              )}
            </span>
          </li>
        ))}
      </ul>
    </Section>
  );
}

function BackupCard({
  backup,
  canLog,
}: {
  backup: Overview["infra"]["backup"] | undefined;
  canLog: boolean;
}) {
  const [open, setOpen] = useState(false);
  const last = backup?.last_drill;
  return (
    <Section
      title="Backup & DR drill"
      action={
        canLog && (
          <Button size="sm" onClick={() => setOpen(true)}>
            Log DR drill
          </Button>
        )
      }
    >
      <div className="grid gap-2 p-5 text-sm">
        {backup && (
          <Badge variant={backup.overdue ? "danger" : "success"} className="w-fit">
            {backup.overdue ? "Monthly scratch restore overdue" : "Restore drill current"}
          </Badge>
        )}
        {last ? (
          <p>
            Last verified <strong>{dateTime(last.verified_at)}</strong>
            {last.verified_by_name ? ` by ${last.verified_by_name}` : ""}; restore took{" "}
            <span className="tnum">{Math.round(last.restore_duration_sec / 60)} min</span> (
            {backup?.days_since_drill} days ago).
          </p>
        ) : (
          <p className="text-muted-foreground">No scratch-restore drill has been recorded yet.</p>
        )}
        {last?.notes && <p className="text-muted-foreground">{last.notes}</p>}
      </div>
      <DrDrillDialog open={open} onOpenChange={setOpen} />
    </Section>
  );
}

function DrDrillDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (o: boolean) => void }) {
  const qc = useQueryClient();
  const toast = useToast();
  const [minutes, setMinutes] = useState("");
  const [notes, setNotes] = useState("");
  const seconds = Math.round(Number(minutes) * 60);
  return (
    <ActionDialog
      open={open}
      onOpenChange={onOpenChange}
      title="Log a DR drill"
      description="Record a verified scratch restore of last night's backup (pgBackRest or restic)."
      confirmLabel="Save drill"
      canSubmit={seconds >= 1}
      onConfirm={async () => {
        await sa("POST", "/backups/dr-drill", {
          restore_duration_sec: seconds,
          ...(notes.trim() && { notes: notes.trim() }),
        });
        setMinutes("");
        setNotes("");
        toast.show("DR drill recorded");
        qc.invalidateQueries({ queryKey: ["overview"] });
      }}
    >
      <Field label="Restore duration (minutes)" htmlFor="dr-minutes">
        <Input
          id="dr-minutes"
          inputMode="decimal"
          required
          value={minutes}
          onChange={(e) => setMinutes(e.target.value.replace(/[^\d.]/g, ""))}
        />
      </Field>
      <Field label="Notes (what was checked)" htmlFor="dr-notes">
        <Input id="dr-notes" maxLength={1000} value={notes} onChange={(e) => setNotes(e.target.value)} />
      </Field>
    </ActionDialog>
  );
}
