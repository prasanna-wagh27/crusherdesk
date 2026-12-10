import { CodeDialog, ErrorLine, Section } from "@admin/components/common.tsx";
import { sa } from "@admin/lib/api.ts";
import type { Fleet } from "@admin/lib/ops.ts";
import { DeviceMobileIcon } from "@phosphor-icons/react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { Link } from "react-router";
import { Badge } from "@/components/ui/badge.tsx";
import { Button } from "@/components/ui/button.tsx";
import { Card } from "@/components/ui/card.tsx";
import { Field } from "@/components/ui/controls.tsx";
import { type Column, DataTable } from "@/components/ui/data-table.tsx";
import { EmptyState } from "@/components/ui/empty-state.tsx";
import { Input } from "@/components/ui/input.tsx";
import { KpiCard } from "@/components/ui/kpi-card.tsx";
import { Page, PageHeader } from "@/components/ui/page-header.tsx";
import { useToast } from "@/components/ui/toast.tsx";

type Versions = Fleet["versions"][number];
type Offline = Fleet["offline_24h"][number];

/** Fleet and printers: APK versions, silent devices, the version policy and 80 mm printer health. */
export function FleetScreen() {
  const fleet = useQuery({ queryKey: ["fleet"], queryFn: () => sa<Fleet>("GET", "/fleet") });
  const f = fleet.data;
  const versionColumns: Column<Versions>[] = [
    {
      key: "v",
      header: "APK version",
      cell: (v) => <span className="font-mono font-semibold">{v.app_version}</span>,
    },
    { key: "p", header: "Platform", cell: (v) => v.platform },
    { key: "d", header: "Devices", cell: (v) => <span className="tnum">{v.devices}</span>, align: "right" },
    {
      key: "c",
      header: "Companies",
      cell: (v) => <span className="tnum">{v.companies}</span>,
      align: "right",
    },
  ];
  const offlineColumns: Column<Offline>[] = [
    {
      key: "co",
      header: "Company",
      cell: (d) => (
        <Link className="underline" to={`/companies/${d.account_id}`}>
          <span className="font-mono font-bold">{d.company_code}</span> · {d.company_name}
        </Link>
      ),
    },
    { key: "code", header: "Device", cell: (d) => <span className="font-mono">{d.device_code ?? "—"}</span> },
    { key: "v", header: "Version", cell: (d) => d.app_version ?? "unknown" },
    {
      key: "seen",
      header: "Last seen",
      cell: (d) => <span className="tnum">{new Date(d.last_seen_at).toLocaleString("en-IN")}</span>,
    },
  ];
  return (
    <Page>
      <PageHeader
        title="Fleet & printers"
        sub="Cabin APK versions, silent devices and 80 mm Bluetooth printing"
      />
      <ErrorLine error={fleet.error} />
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <KpiCard label="Cabin devices" value={f?.total_devices} loading={fleet.isPending} />
        <KpiCard
          label="Offline > 24 h"
          value={f?.offline_24h.length}
          tone={f && f.offline_24h.length > 0 ? "warning" : undefined}
          loading={fleet.isPending}
        />
        <KpiCard
          label="Below minimum APK"
          value={f?.below_min_supported}
          tone={f && f.below_min_supported > 0 ? "danger" : undefined}
          loading={fleet.isPending}
        />
        <KpiCard
          label="Print success"
          value={f?.printers.success_pct == null ? "—" : `${f.printers.success_pct}%`}
          sub={f ? `${f.printers.results} prints, last ${f.printers.window_days} days` : undefined}
          loading={fleet.isPending}
        />
      </div>
      <PolicyEditor policy={f?.policy} />
      <Section title="APK versions in the field">
        <DataTable
          columns={versionColumns}
          rows={f?.versions ?? []}
          rowKey={(v) => `${v.app_version}-${v.platform}`}
          loading={fleet.isPending}
          empty={<EmptyState icon={DeviceMobileIcon} title="No cabin devices yet" />}
        />
      </Section>
      <Card>
        <h2 className="px-5 pt-4 text-lg font-bold">Offline for more than 24 hours</h2>
        <DataTable
          columns={offlineColumns}
          rows={f?.offline_24h ?? []}
          rowKey={(d) => d.device_id}
          loading={fleet.isPending}
          empty={<EmptyState icon={DeviceMobileIcon} title="Every cabin device has been seen today" />}
        />
      </Card>
      <PrinterHealth printers={f?.printers} />
    </Page>
  );
}

function PolicyEditor({ policy }: { policy: Fleet["policy"] | undefined }) {
  const qc = useQueryClient();
  const toast = useToast();
  const [recommended, setRecommended] = useState("");
  const [minimum, setMinimum] = useState("");
  const [confirm, setConfirm] = useState(false);
  useEffect(() => {
    setRecommended(policy?.recommended_apk_version ?? "");
    setMinimum(policy?.min_supported_apk_version ?? "");
  }, [policy]);
  const valid = (v: string) => v === "" || /^\d{1,4}\.\d{1,4}\.\d{1,4}$/.test(v);
  const ok = valid(recommended) && valid(minimum);
  return (
    <Section title="Version policy">
      <form
        className="grid gap-4 p-5 md:grid-cols-[1fr_1fr_auto] md:items-end"
        onSubmit={(e) => {
          e.preventDefault();
          setConfirm(true);
        }}
      >
        <Field
          label="Recommended APK version"
          htmlFor="pol-rec"
          hint="Apps below it show a non-blocking update prompt after sync"
        >
          <Input
            id="pol-rec"
            placeholder="1.4.0"
            value={recommended}
            onChange={(e) => setRecommended(e.target.value.trim())}
          />
        </Field>
        <Field
          label="Minimum supported APK version"
          htmlFor="pol-min"
          hint="Apps below it are told to update soon"
        >
          <Input
            id="pol-min"
            placeholder="1.2.0"
            value={minimum}
            onChange={(e) => setMinimum(e.target.value.trim())}
          />
        </Field>
        <Button type="submit" disabled={!ok}>
          Save policy
        </Button>
      </form>
      <CodeDialog
        open={confirm}
        onOpenChange={setConfirm}
        title="Change the version policy?"
        description="Every cabin app reads this on its next sync. This needs a fresh authenticator code."
        confirmLabel="Save policy"
        onConfirm={async (code) => {
          await sa(
            "PATCH",
            "/fleet/version-policy",
            {
              recommended_apk_version: recommended || null,
              min_supported_apk_version: minimum || null,
            },
            { "x-totp-code": code },
          );
          toast.show("Version policy saved");
          qc.invalidateQueries({ queryKey: ["fleet"] });
        }}
      />
    </Section>
  );
}

function PrinterHealth({ printers }: { printers: Fleet["printers"] | undefined }) {
  return (
    <Section title="80 mm Bluetooth printer health">
      {!printers || printers.results === 0 ? (
        <p className="p-5 text-sm text-muted-foreground">No print results reported in this window.</p>
      ) : (
        <div className="grid gap-5 p-5 md:grid-cols-3">
          <dl className="tnum grid gap-2 text-sm">
            <div className="flex justify-between">
              <dt>Prints</dt>
              <dd className="font-bold">{printers.results}</dd>
            </div>
            <div className="flex justify-between">
              <dt>Failed</dt>
              <dd className="font-bold">{printers.failed}</dd>
            </div>
            <div className="flex justify-between">
              <dt>Average</dt>
              <dd>{printers.avg_ms ?? "—"} ms</dd>
            </div>
            <div className="flex justify-between">
              <dt>95th percentile</dt>
              <dd>{printers.p95_ms ?? "—"} ms</dd>
            </div>
          </dl>
          <div>
            <h3 className="mb-2 text-sm font-semibold">Failure codes</h3>
            <ul className="grid gap-1 text-sm">
              {printers.failure_codes.map((c) => (
                <li key={c.code} className="flex justify-between">
                  <span className="font-mono">{c.code}</span>
                  <Badge variant="danger">{c.count}</Badge>
                </li>
              ))}
              {printers.failure_codes.length === 0 && <li className="text-muted-foreground">None.</li>}
            </ul>
          </div>
          <div>
            <h3 className="mb-2 text-sm font-semibold">By APK version</h3>
            <ul className="grid gap-1 text-sm">
              {printers.by_version.map((v) => (
                <li key={v.app_version} className="tnum flex justify-between">
                  <span className="font-mono">{v.app_version}</span>
                  <span>
                    {v.results - v.failed}/{v.results} ok
                  </span>
                </li>
              ))}
            </ul>
          </div>
        </div>
      )}
    </Section>
  );
}
