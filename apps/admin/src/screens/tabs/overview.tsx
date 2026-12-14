import { ActionDialog, CodeDialog, ErrorLine, Section } from "@admin/components/common.tsx";
import { statusChangeWarning } from "@admin/lib/access.ts";
import { type Account, type CompanyDetail, type Dealer, type Role, sa } from "@admin/lib/api.ts";
import { STAGES, STATUS, selectClass } from "@admin/lib/labels.ts";
import { can } from "@admin/lib/session.tsx";
import { CheckCircleIcon, CircleIcon, CopyIcon } from "@phosphor-icons/react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { type FormEvent, useState } from "react";
import { Badge } from "@/components/ui/badge.tsx";
import { Button } from "@/components/ui/button.tsx";
import { Field } from "@/components/ui/controls.tsx";
import { Input } from "@/components/ui/input.tsx";
import { useToast } from "@/components/ui/toast.tsx";

export interface Readiness {
  ready: boolean;
  checks: { key: string; ok: boolean; required: boolean; count?: number }[];
  onboarding_stage: string;
}

export interface DeviceRow {
  id: string;
  code: string | null;
  platform: string;
  app_version: string | null;
  last_sync_at: string | null;
  last_seen_at: string | null;
  revoked_at: string | null;
  challan_blocks: number;
  challan_numbers: number;
  challan_used: number;
}

const CHECK_LABEL: Record<string, string> = {
  company_code: "Valid company code",
  plant: "At least one plant (GSTIN and address only for GST billing)",
  company_admin: "Company Admin created",
  material: "At least one material",
  customer: "At least one customer",
  device: "Cabin phone registered (optional, can follow)",
};

const WEB = import.meta.env.VITE_WEB_URL ?? "https://app.crusherdesk.com";
const APK = import.meta.env.VITE_APK_URL ?? "";

export function OverviewTab({ data, role }: { data: CompanyDetail; role: Role | undefined }) {
  const { account } = data;
  return (
    <>
      <SubscriptionEditor
        account={account}
        hasTransactions={data.has_transactions}
        canEdit={can(role, "billing")}
      />
      {role !== "billing" && (
        <>
          <CabinStep account={account} />
          <GoLive data={data} role={role} />
        </>
      )}
    </>
  );
}

// ------------------------------------------------------------------ subscription editor

const SUB_STATUSES = ["trial", "active", "grace", "read_only", "suspended"] as const;

function SubscriptionEditor({
  account,
  hasTransactions,
  canEdit,
}: {
  account: Account;
  hasTransactions: boolean;
  canEdit: boolean;
}) {
  const qc = useQueryClient();
  const toast = useToast();
  const dealers = useQuery({
    queryKey: ["dealers"],
    queryFn: () => sa<{ dealers: Dealer[] }>("GET", "/dealers"),
    enabled: canEdit,
  });
  const initial = {
    company_code: account.company_code,
    status: account.status,
    plan_code: account.plan_code,
    trial_ends_at: account.trial_ends_at ?? "",
    renews_on: account.renews_on ?? "",
    max_plants: String(account.max_plants),
    max_devices: account.max_devices == null ? "" : String(account.max_devices),
    dealer_id: account.dealer_id ?? "",
    internal_notes: account.internal_notes ?? "",
  };
  const [f, setF] = useState(initial);
  const [stepUp, setStepUp] = useState(false);
  const [confirmStatus, setConfirmStatus] = useState(false);
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) =>
    setF((x) => ({ ...x, [k]: e.target.value }));

  /** Only what changed, in the API's shape. */
  const patch = () => {
    const p: Record<string, unknown> = {};
    if (f.company_code !== initial.company_code) p.company_code = f.company_code;
    if (f.status !== initial.status) p.status = f.status;
    if (f.plan_code !== initial.plan_code) p.plan_code = f.plan_code;
    if (f.trial_ends_at !== initial.trial_ends_at) p.trial_ends_at = f.trial_ends_at || null;
    if (f.renews_on !== initial.renews_on) p.renews_on = f.renews_on || null;
    if (f.max_plants !== initial.max_plants) p.max_plants = Number(f.max_plants);
    if (f.max_devices !== initial.max_devices) p.max_devices = f.max_devices ? Number(f.max_devices) : null;
    if (f.dealer_id !== initial.dealer_id) p.dealer_id = f.dealer_id || null;
    if (f.internal_notes !== initial.internal_notes) p.internal_notes = f.internal_notes || null;
    return p;
  };
  const save = useMutation({
    mutationFn: (code?: string) =>
      sa("PATCH", `/accounts/${account.id}/subscription`, patch(), code ? { "x-totp-code": code } : {}),
    onSuccess: () => {
      toast.show("Subscription saved");
      qc.invalidateQueries({ queryKey: ["account", account.id] });
      qc.invalidateQueries({ queryKey: ["accounts"] });
    },
  });
  const changed = Object.keys(patch()).length > 0;
  const suspending = f.status === "suspended" && account.status !== "suspended";
  const statusWarning = statusChangeWarning(account.status, f.status);

  function submit(e: FormEvent) {
    e.preventDefault();
    if (suspending) setStepUp(true);
    else if (statusWarning) setConfirmStatus(true);
    else save.mutate(undefined);
  }

  return (
    <Section title="Subscription & plan">
      <form onSubmit={submit} className="grid gap-4 p-5 md:grid-cols-3">
        <Field
          label="Status"
          htmlFor="s-status"
          hint={suspending ? "Suspending needs a fresh authenticator code" : undefined}
        >
          <select
            id="s-status"
            disabled={!canEdit}
            className={selectClass}
            value={f.status}
            onChange={set("status")}
          >
            {SUB_STATUSES.map((s) => (
              <option key={s} value={s}>
                {STATUS[s].label}
              </option>
            ))}
            {/* Closing an account is not a console status change (the API refuses it); show it as-is. */}
            {account.status === "closed" && (
              <option value="closed" disabled>
                {STATUS.closed.label}
              </option>
            )}
          </select>
        </Field>
        <Field label="Plan" htmlFor="s-plan">
          <select
            id="s-plan"
            disabled={!canEdit}
            className={selectClass}
            value={f.plan_code}
            onChange={set("plan_code")}
          >
            <option value="starter">Starter</option>
            <option value="growth">Growth</option>
            <option value="multi_plant">Multi-plant</option>
          </select>
        </Field>
        <Field
          label="Company code"
          htmlFor="s-code"
          hint={
            hasTransactions ? "Locked: trips or invoices exist" : "Editable until the first trip or invoice"
          }
        >
          <Input
            id="s-code"
            disabled={!canEdit || hasTransactions}
            value={f.company_code}
            maxLength={6}
            onChange={(e) => setF((x) => ({ ...x, company_code: e.target.value.toUpperCase() }))}
            className="font-mono"
          />
        </Field>
        <Field label="Trial ends" htmlFor="s-trial">
          <Input
            id="s-trial"
            type="date"
            disabled={!canEdit}
            value={f.trial_ends_at}
            onChange={set("trial_ends_at")}
          />
        </Field>
        <Field label="Renewal date" htmlFor="s-renew">
          <Input
            id="s-renew"
            type="date"
            disabled={!canEdit}
            value={f.renews_on}
            onChange={set("renews_on")}
          />
        </Field>
        <Field label="Referring dealer" htmlFor="s-dealer">
          <select
            id="s-dealer"
            disabled={!canEdit}
            className={selectClass}
            value={f.dealer_id}
            onChange={set("dealer_id")}
          >
            <option value="">None</option>
            {dealers.data?.dealers.map((d) => (
              <option key={d.id} value={d.id}>
                {d.name}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Max plants" htmlFor="s-plants">
          <Input
            id="s-plants"
            type="number"
            min={1}
            max={20}
            disabled={!canEdit}
            value={f.max_plants}
            onChange={set("max_plants")}
          />
        </Field>
        <Field label="Max devices" htmlFor="s-devices" hint="Empty = no limit">
          <Input
            id="s-devices"
            type="number"
            min={1}
            max={500}
            disabled={!canEdit}
            value={f.max_devices}
            onChange={set("max_devices")}
          />
        </Field>
        <div className="md:col-span-3">
          <Field label="Internal notes (never shown to the company)" htmlFor="s-notes">
            <Input
              id="s-notes"
              disabled={!canEdit}
              value={f.internal_notes}
              onChange={set("internal_notes")}
              maxLength={2000}
            />
          </Field>
        </div>
        <ErrorLine error={save.error} />
        {canEdit && (
          <div className="flex justify-end md:col-span-3">
            <Button type="submit" disabled={!changed || save.isPending}>
              Save subscription
            </Button>
          </div>
        )}
      </form>
      <CodeDialog
        open={stepUp}
        onOpenChange={setStepUp}
        title="Suspend this company?"
        description="Every login of the company is refused until it is reactivated. Enter a fresh authenticator code."
        confirmLabel="Suspend"
        onConfirm={(code) => save.mutateAsync(code)}
      />
      <ActionDialog
        open={confirmStatus}
        onOpenChange={setConfirmStatus}
        title={`Change ${account.name} to ${STATUS[f.status].label}?`}
        description={statusWarning ?? ""}
        confirmLabel={`Set ${STATUS[f.status].label}`}
        destructive={f.status === "read_only"}
        onConfirm={() => save.mutateAsync(undefined)}
      />
    </Section>
  );
}

// ------------------------------------------------------------------ step 5: cabin device

function CabinStep({ account }: { account: Account }) {
  const devices = useQuery({
    queryKey: ["devices", account.id],
    queryFn: () => sa<{ devices: DeviceRow[] }>("GET", `/accounts/${account.id}/workspace/devices`),
    refetchInterval: 15_000,
  });
  const rows = (devices.data?.devices ?? []).filter((d) => d.platform !== "web");
  return (
    <Section title="Step 5 · Cabin device and print check">
      <div className="grid gap-3 p-5">
        <p className="text-sm text-muted-foreground">
          Send the Android app, sign in on the cabin phone, then print one 80 mm Marathi challan to confirm.
          This list refreshes by itself.
        </p>
        {APK ? (
          <a className="font-semibold text-primary underline" href={APK} target="_blank" rel="noreferrer">
            Download the signed APK
          </a>
        ) : (
          <p className="text-sm text-warning-strong">
            APK link is not configured (set VITE_APK_URL for the console build).
          </p>
        )}
        {rows.length === 0 ? (
          <p className="text-sm">No cabin phone has registered yet.</p>
        ) : (
          <ul className="divide-y rounded-xl border">
            {rows.map((d) => (
              <li
                key={d.id}
                className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 text-sm"
              >
                <span>
                  <span className="font-mono font-bold">{d.code}</span> · {d.platform} · v
                  {d.app_version ?? "?"}
                </span>
                <span className="text-muted-foreground">
                  challan numbers {d.challan_used}/{d.challan_numbers} · last sync{" "}
                  {d.last_sync_at ? new Date(d.last_sync_at).toLocaleString("en-IN") : "never"}
                </span>
                {d.revoked_at ? (
                  <Badge variant="danger">Revoked</Badge>
                ) : (
                  <Badge variant="success">Registered</Badge>
                )}
              </li>
            ))}
          </ul>
        )}
      </div>
    </Section>
  );
}

// ------------------------------------------------------------------ step 6: go live

function welcomePacket(lang: "mr" | "en", account: Account, phone: string | null) {
  const lines =
    lang === "mr"
      ? [
          `*CrusherDesk मध्ये आपले स्वागत आहे – ${account.name}*`,
          `कंपनी कोड: ${account.company_code}`,
          `वेब: ${WEB}`,
          ...(APK ? [`Android अ‍ॅप: ${APK}`] : []),
          `लॉगिन मोबाईल: ${phone ?? "—"}`,
          "पहिल्या लॉगिननंतर पासवर्ड बदला. २-स्टेप (authenticator) सेटअप करण्यासाठी सेटिंग्जमध्ये जा.",
        ]
      : [
          `*Welcome to CrusherDesk – ${account.name}*`,
          `Company code: ${account.company_code}`,
          `Web: ${WEB}`,
          ...(APK ? [`Android app: ${APK}`] : []),
          `Login mobile: ${phone ?? "—"}`,
          "Please change your password after the first login and set up the authenticator (2FA) in Settings.",
        ];
  return lines.join("\n");
}

function GoLive({ data, role }: { data: CompanyDetail; role: Role | undefined }) {
  const { account } = data;
  const qc = useQueryClient();
  const toast = useToast();
  const ready = useQuery({
    queryKey: ["readiness", account.id],
    queryFn: () => sa<Readiness>("GET", `/accounts/${account.id}/readiness`),
  });
  const mark = useMutation({
    mutationFn: () => sa("POST", `/accounts/${account.id}/mark-live`),
    onSuccess: () => {
      toast.show("Company is live");
      qc.invalidateQueries({ queryKey: ["account", account.id] });
      qc.invalidateQueries({ queryKey: ["readiness", account.id] });
      qc.invalidateQueries({ queryKey: ["accounts"] });
    },
  });
  const [confirmLive, setConfirmLive] = useState(false);
  const owner = data.members.find((m) => m.role === "owner");
  const live = account.onboarding_stage === "live";
  const copy = async (lang: "mr" | "en") => {
    await navigator.clipboard.writeText(welcomePacket(lang, account, owner?.phone ?? null));
    toast.show(lang === "mr" ? "Marathi packet copied" : "English packet copied");
  };
  return (
    <Section title="Step 6 · Go-live and WhatsApp handover">
      <div className="grid gap-4 p-5">
        <ol className="flex flex-wrap gap-2">
          {STAGES.map((s) => (
            <li key={s.value}>
              <Badge variant={s.value === account.onboarding_stage ? "default" : "muted"}>{s.label}</Badge>
            </li>
          ))}
        </ol>
        <ul className="grid gap-1.5">
          {ready.data?.checks.map((c) => (
            <li key={c.key} className="flex items-center gap-2 text-sm">
              {c.ok ? (
                <CheckCircleIcon weight="fill" className="size-5 text-success" />
              ) : (
                <CircleIcon className="size-5 text-muted-foreground" />
              )}
              <span className={c.ok ? "" : "font-semibold"}>{CHECK_LABEL[c.key] ?? c.key}</span>
              {c.count !== undefined && <span className="text-muted-foreground">({c.count})</span>}
            </li>
          ))}
        </ul>
        <ErrorLine error={mark.error} />
        <div className="flex flex-wrap items-center gap-2">
          {can(role, "onboarding") && (
            <Button
              disabled={live || !ready.data?.ready || mark.isPending}
              onClick={() => setConfirmLive(true)}
            >
              {live ? "Live" : "Mark live"}
            </Button>
          )}
          <Button variant="outline" onClick={() => copy("mr")}>
            <CopyIcon /> Copy Marathi welcome packet
          </Button>
          <Button variant="outline" onClick={() => copy("en")}>
            <CopyIcon /> Copy English welcome packet
          </Button>
        </div>
        <p className="text-sm text-muted-foreground">
          The packet has the company code, web link and login mobile; the password was shown once in Step 3.
        </p>
      </div>
      <ActionDialog
        open={confirmLive}
        onOpenChange={setConfirmLive}
        title={`Mark ${account.name} as live?`}
        description="Onboarding ends and this cannot be undone from the console: the onboarding role can no longer add plants or logins for this company. Send the welcome packet after this."
        confirmLabel="Mark live"
        onConfirm={() => mark.mutateAsync()}
      />
    </Section>
  );
}
