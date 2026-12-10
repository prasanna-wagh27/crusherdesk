import { CodeDialog, ErrorLine } from "@admin/components/common.tsx";
import { errorMessage, sa, saDownload } from "@admin/lib/api.ts";
import { selectClass } from "@admin/lib/labels.ts";
import { useAdmin } from "@admin/lib/session.tsx";
import { LifebuoyIcon } from "@phosphor-icons/react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { Link } from "react-router";
import { Badge } from "@/components/ui/badge.tsx";
import { Button } from "@/components/ui/button.tsx";
import { Card } from "@/components/ui/card.tsx";
import { Field } from "@/components/ui/controls.tsx";
import { type Column, DataTable } from "@/components/ui/data-table.tsx";
import { EmptyState } from "@/components/ui/empty-state.tsx";
import { FormDrawer } from "@/components/ui/form-drawer.tsx";
import { Input } from "@/components/ui/input.tsx";
import { Page, PageHeader } from "@/components/ui/page-header.tsx";
import { useToast } from "@/components/ui/toast.tsx";

type Status = "open" | "investigating" | "resolved" | "closed";
type Severity = "low" | "normal" | "blocking";

export interface SupportCase {
  id: string;
  case_no: string;
  account_id: string;
  company_code: string;
  company_name: string;
  category: string | null;
  note: string | null;
  screen: string | null;
  severity: Severity;
  status: Status;
  resolution_notes: string | null;
  assigned_super_admin_id: string | null;
  assigned_name: string | null;
  opened_at: string;
  closed_at: string | null;
  hold_until: string | null;
  bundle_expires_at: string | null;
  bundle_deleted_at: string | null;
  frozen_lines: number;
}

const SEVERITY: Record<Severity, "muted" | "default" | "danger"> = {
  low: "muted",
  normal: "default",
  blocking: "danger",
};
const STATUS_LABEL: Record<Status, string> = {
  open: "Open",
  investigating: "Investigating",
  resolved: "Resolved",
  closed: "Closed",
};

/** Support cases (CD-10000+): triage queue, case drawer, scoped bundle, one-click workspace. */
export function SupportScreen() {
  const me = useAdmin().data;
  const [status, setStatus] = useState("");
  const [severity, setSeverity] = useState("");
  const [company, setCompany] = useState("");
  const [mine, setMine] = useState(false);
  const [openId, setOpenId] = useState<string | null>(null);

  const params = new URLSearchParams();
  if (status) params.set("status", status);
  if (severity) params.set("priority", severity);
  if (/^[A-Za-z0-9]{3,6}$/.test(company.trim())) params.set("company_code", company.trim().toUpperCase());
  if (mine && me) params.set("assigned_super_admin_id", me.id);
  const cases = useQuery({
    queryKey: ["support-cases", params.toString()],
    queryFn: () => sa<{ cases: SupportCase[] }>("GET", `/support-cases?${params}`),
  });

  const columns: Column<SupportCase>[] = [
    { key: "no", header: "Case", cell: (c) => <span className="font-mono font-semibold">{c.case_no}</span> },
    {
      key: "company",
      header: "Company",
      cell: (c) => (
        <span>
          <span className="font-mono">{c.company_code}</span> · {c.company_name}
        </span>
      ),
    },
    { key: "cat", header: "Category", cell: (c) => c.category ?? "—" },
    {
      key: "sev",
      header: "Severity",
      cell: (c) => <Badge variant={SEVERITY[c.severity]}>{c.severity}</Badge>,
    },
    {
      key: "status",
      header: "Status",
      cell: (c) => (
        <Badge variant={c.status === "closed" ? "muted" : "default"}>{STATUS_LABEL[c.status]}</Badge>
      ),
    },
    { key: "who", header: "Assigned", cell: (c) => c.assigned_name ?? "—" },
    {
      key: "opened",
      header: "Opened",
      cell: (c) => <span className="tnum">{new Date(c.opened_at).toLocaleString("en-IN")}</span>,
    },
  ];

  return (
    <Page>
      <PageHeader title="Support cases" sub="Problems reported from the cabin app (समस्या कळवा)" />
      <div className="flex flex-col gap-3 md:flex-row md:items-center">
        <select
          aria-label="Status"
          className={`${selectClass} md:w-48`}
          value={status}
          onChange={(e) => setStatus(e.target.value)}
        >
          <option value="">All statuses</option>
          {Object.entries(STATUS_LABEL).map(([v, l]) => (
            <option key={v} value={v}>
              {l}
            </option>
          ))}
        </select>
        <select
          aria-label="Severity"
          className={`${selectClass} md:w-48`}
          value={severity}
          onChange={(e) => setSeverity(e.target.value)}
        >
          <option value="">Any severity</option>
          {(["blocking", "normal", "low"] as const).map((v) => (
            <option key={v} value={v}>
              {v}
            </option>
          ))}
        </select>
        <Input
          aria-label="Company code"
          placeholder="Company code"
          className="md:w-44"
          maxLength={6}
          value={company}
          onChange={(e) => setCompany(e.target.value)}
        />
        <label className="flex items-center gap-2 text-sm font-semibold">
          <input type="checkbox" checked={mine} onChange={(e) => setMine(e.target.checked)} />
          Assigned to me
        </label>
      </div>
      <Card>
        {cases.error ? (
          <p className="p-5 text-danger-strong">{errorMessage(cases.error)}</p>
        ) : (
          <DataTable
            columns={columns.map((c) => ({
              ...c,
              cell: (r: SupportCase) => (
                <button type="button" className="w-full text-left" onClick={() => setOpenId(r.id)}>
                  {c.cell(r)}
                </button>
              ),
            }))}
            rows={cases.data?.cases ?? []}
            rowKey={(r) => r.id}
            loading={cases.isPending}
            empty={<EmptyState icon={LifebuoyIcon} title="No cases match" />}
          />
        )}
      </Card>
      <CaseDrawer id={openId} onClose={() => setOpenId(null)} />
    </Page>
  );
}

function CaseDrawer({ id, onClose }: { id: string | null; onClose: () => void }) {
  const me = useAdmin().data;
  const qc = useQueryClient();
  const toast = useToast();
  const [status, setStatus] = useState<Status>("open");
  const [notes, setNotes] = useState("");
  const [assignee, setAssignee] = useState<string | null>(null);
  const [bundleCode, setBundleCode] = useState(false);
  const [files, setFiles] = useState<{ file: string; url: string }[]>([]);
  const detail = useQuery({
    queryKey: ["support-case", id],
    enabled: id !== null,
    queryFn: () => sa<SupportCase>("GET", `/support-cases/${id}`),
  });
  const c = detail.data;
  // Any active engineer can take a case (GET /team lists the active roster for owner and support).
  const team = useQuery({
    queryKey: ["team", "active"],
    queryFn: () => sa<{ team: { id: string; name: string; role: string }[] }>("GET", "/team"),
    staleTime: 60_000,
  });
  useEffect(() => {
    if (!c) return;
    setStatus(c.status);
    setNotes(c.resolution_notes ?? "");
    setAssignee(c.assigned_super_admin_id);
    setFiles([]);
  }, [c]);
  const save = useMutation({
    mutationFn: () =>
      sa<SupportCase>("PATCH", `/support-cases/${id}`, {
        status,
        assigned_super_admin_id: assignee,
        resolution_notes: notes.trim() || null,
      }),
    onSuccess: () => {
      toast.show("Case updated");
      qc.invalidateQueries({ queryKey: ["support-cases"] });
      qc.invalidateQueries({ queryKey: ["support-case", id] });
    },
  });
  const live = c?.bundle_expires_at && !c.bundle_deleted_at && new Date(c.bundle_expires_at) > new Date();
  return (
    <FormDrawer
      open={id !== null}
      onOpenChange={(o) => !o && onClose()}
      title={c ? `${c.case_no} · ${c.company_code}` : "Case"}
      description={
        c
          ? `${c.company_name} · ${c.category ?? "no category"} · ${c.frozen_lines} diagnostic lines`
          : undefined
      }
      footer={
        <Button size="lg" className="w-full" disabled={save.isPending || !c} onClick={() => save.mutate()}>
          Save case
        </Button>
      }
    >
      <ErrorLine error={detail.error ?? save.error} />
      {c && (
        <div className="grid gap-4">
          {c.note && <p className="rounded-xl bg-surface p-3 text-sm">“{c.note}”</p>}
          <Field label="Status" htmlFor="case-status">
            <select
              id="case-status"
              className={selectClass}
              value={status}
              onChange={(e) => setStatus(e.target.value as Status)}
            >
              {Object.entries(STATUS_LABEL).map(([v, l]) => (
                <option key={v} value={v}>
                  {l}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Assigned to" htmlFor="case-assignee">
            <div className="flex items-center gap-2">
              <select
                id="case-assignee"
                className={selectClass}
                value={assignee ?? ""}
                onChange={(e) => setAssignee(e.target.value || null)}
              >
                <option value="">Nobody</option>
                {team.data?.team.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.id === me?.id ? `${m.name} (me)` : m.name} · {m.role}
                  </option>
                ))}
              </select>
              {me && assignee !== me.id && (
                <Button size="sm" variant="outline" type="button" onClick={() => setAssignee(me.id)}>
                  Me
                </Button>
              )}
            </div>
          </Field>
          <Field label="Resolution notes (cause and fix, no customer values)" htmlFor="case-notes">
            <textarea
              id="case-notes"
              rows={4}
              maxLength={2000}
              className="w-full rounded-lg border bg-card p-3 text-sm"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
            />
          </Field>
          <div className="grid gap-2 rounded-xl border p-3 text-sm">
            <div className="flex items-center justify-between gap-2">
              <span className="font-semibold">Support bundle</span>
              <Button size="sm" variant="outline" onClick={() => setBundleCode(true)}>
                {live ? "Rebuild bundle" : "Build bundle"}
              </Button>
            </div>
            <p className="text-muted-foreground">
              {live
                ? `Ready until ${new Date(c.bundle_expires_at as string).toLocaleString("en-IN")}.`
                : "Scoped to this case, kept for 24 hours. Needs a fresh authenticator code."}
            </p>
            <ul className="flex flex-wrap gap-2">
              {files.map((f) => (
                <li key={f.file}>
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => saDownload(f.url.replace("/v1/super-admin", "")).catch(() => undefined)}
                  >
                    {f.file}
                  </Button>
                </li>
              ))}
            </ul>
          </div>
          <Button asChild variant="outline">
            <Link to={`/companies/${c.account_id}`}>Open workspace for {c.company_code}</Link>
          </Button>
        </div>
      )}
      <CodeDialog
        open={bundleCode}
        onOpenChange={setBundleCode}
        title="Build the support bundle?"
        description="Writes the case's diagnostic lines to the support folder for 24 hours. This needs a fresh authenticator code."
        confirmLabel="Build bundle"
        onConfirm={async (code) => {
          const r = await sa<{ files: { file: string; url: string }[] }>(
            "POST",
            `/support-cases/${id}/bundle`,
            undefined,
            { "x-totp-code": code },
          );
          setFiles(r.files);
          qc.invalidateQueries({ queryKey: ["support-case", id] });
        }}
      />
    </FormDrawer>
  );
}
