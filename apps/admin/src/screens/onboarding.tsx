import {
  type Account,
  type CompanyDetail,
  type Credentials,
  type Dealer,
  errorMessage,
  type MemberRow,
  type Plant,
  type Stage,
  sa,
} from "@admin/lib/api.ts";
import { ROLE_LABEL, STAGES, STATUS, selectClass, stageLabel } from "@admin/lib/labels.ts";
import { can, useAdmin } from "@admin/lib/session.tsx";
import { CheckCircleIcon, CopyIcon, WarningIcon } from "@phosphor-icons/react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { type FormEvent, type ReactNode, useState } from "react";
import { Link, useNavigate, useParams } from "react-router";
import { Badge } from "@/components/ui/badge.tsx";
import { Button } from "@/components/ui/button.tsx";
import { Card, CardHeader, CardTitle, Panel } from "@/components/ui/card.tsx";
import { Field, Segmented } from "@/components/ui/controls.tsx";
import { FormDrawer } from "@/components/ui/form-drawer.tsx";
import { Input } from "@/components/ui/input.tsx";
import { Page, PageHeader } from "@/components/ui/page-header.tsx";
import { Skeleton } from "@/components/ui/skeleton.tsx";
import { StatusBadge } from "@/components/ui/status-badge.tsx";
import { useToast } from "@/components/ui/toast.tsx";

const WIZARD: { stage: Stage; label: string }[] = [
  { stage: "company_created", label: "1 · Company" },
  { stage: "plants_added", label: "2 · Plants" },
  { stage: "team_created", label: "3 · Team" },
];

const stageIndex = (s: Stage) => STAGES.findIndex((x) => x.value === s);

function Stepper({ stage }: { stage: Stage | null }) {
  const done = stage ? stageIndex(stage) : -1;
  return (
    <ol className="flex flex-wrap gap-2">
      {WIZARD.map((w) => {
        const complete = done >= stageIndex(w.stage);
        return (
          <li key={w.stage}>
            <Badge variant={complete ? "success" : "muted"}>
              {complete && <CheckCircleIcon weight="fill" />}
              {w.label}
            </Badge>
          </li>
        );
      })}
    </ol>
  );
}

/** Persistent amber workspace header so nobody edits the wrong company in another tab. */
function CompanyBanner({ account }: { account: Account }) {
  return (
    <div className="sticky top-0 z-20 flex flex-wrap items-center gap-3 border-b border-warning bg-warning-soft px-4 py-2.5 text-warning-strong md:px-8">
      <WarningIcon weight="fill" className="size-5" />
      <span className="font-mono font-bold">[{account.company_code}]</span>
      <span className="font-semibold">{account.name}</span>
      <StatusBadge tone={STATUS[account.status].tone}>{STATUS[account.status].label}</StatusBadge>
    </div>
  );
}

// ------------------------------------------------------------------ step 1

export function NewCompanyScreen() {
  const navigate = useNavigate();
  const qc = useQueryClient();
  const dealers = useQuery({
    queryKey: ["dealers"],
    queryFn: () => sa<{ dealers: Dealer[] }>("GET", "/dealers"),
  });
  const [f, setF] = useState({
    name: "",
    company_code: "",
    contact_phone: "+91",
    contact_email: "",
    city: "",
    dealer_id: "",
    plan_code: "starter" as "starter" | "growth" | "multi_plant",
    status: "trial" as "trial" | "active",
    trial_ends_at: "",
    renews_on: "",
    max_devices: "",
    default_language: "mr" as "mr" | "hi" | "en",
    internal_notes: "",
  });
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) =>
    setF((x) => ({ ...x, [k]: e.target.value }));

  async function suggest() {
    if (!f.name.trim() || f.company_code) return;
    const r = await sa<{ company_code: string }>(
      "GET",
      `/accounts/suggest-code?name=${encodeURIComponent(f.name)}`,
    ).catch(() => null);
    if (r) setF((x) => (x.company_code ? x : { ...x, company_code: r.company_code }));
  }

  const create = useMutation({
    mutationFn: () =>
      sa<Account>("POST", "/accounts", {
        name: f.name,
        ...(f.company_code && { company_code: f.company_code }),
        contact_phone: f.contact_phone,
        ...(f.contact_email && { contact_email: f.contact_email }),
        ...(f.city && { city: f.city }),
        ...(f.dealer_id && { dealer_id: f.dealer_id }),
        plan_code: f.plan_code,
        status: f.status,
        ...(f.trial_ends_at && { trial_ends_at: f.trial_ends_at }),
        ...(f.renews_on && { renews_on: f.renews_on }),
        ...(f.max_devices && { max_devices: Number(f.max_devices) }),
        default_language: f.default_language,
        ...(f.internal_notes && { internal_notes: f.internal_notes }),
      }),
    onSuccess: (a) => {
      qc.invalidateQueries({ queryKey: ["accounts"] });
      navigate(`/companies/${a.id}`);
    },
  });

  const submit = (e: FormEvent) => {
    e.preventDefault();
    create.mutate();
  };

  return (
    <Page className="max-w-[760px]">
      <PageHeader title="New company" sub="Step 1 of onboarding: company, code and plan" />
      <Stepper stage={null} />
      <Card>
        <form onSubmit={submit} className="grid gap-4 p-5 md:grid-cols-2">
          <div className="md:col-span-2">
            <Field label="Business name" htmlFor="name">
              <Input id="name" required value={f.name} onChange={set("name")} onBlur={suggest} />
            </Field>
          </div>
          <Field
            label="Company code"
            htmlFor="code"
            hint="3–6 letters or digits; locked after the first trip or invoice"
          >
            <Input
              id="code"
              value={f.company_code}
              maxLength={6}
              pattern="[A-Za-z0-9]{3,6}"
              onChange={(e) => setF((x) => ({ ...x, company_code: e.target.value.toUpperCase() }))}
              className="font-mono uppercase"
            />
          </Field>
          <Field label="Owner contact phone" htmlFor="phone" hint="+91 and 10 digits">
            <Input
              id="phone"
              required
              inputMode="tel"
              pattern="\+91\d{10}"
              value={f.contact_phone}
              onChange={set("contact_phone")}
            />
          </Field>
          <Field label="Email (optional)" htmlFor="email">
            <Input id="email" type="email" value={f.contact_email} onChange={set("contact_email")} />
          </Field>
          <Field label="City / district" htmlFor="city">
            <Input id="city" value={f.city} onChange={set("city")} />
          </Field>
          <Field label="Referring dealer" htmlFor="dealer">
            <select id="dealer" className={selectClass} value={f.dealer_id} onChange={set("dealer_id")}>
              <option value="">None</option>
              {dealers.data?.dealers.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.name}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Default language" htmlFor="lang">
            <select
              id="lang"
              className={selectClass}
              value={f.default_language}
              onChange={set("default_language")}
            >
              <option value="mr">Marathi</option>
              <option value="hi">Hindi</option>
              <option value="en">English</option>
            </select>
          </Field>
          <div className="md:col-span-2">
            <Field label="Plan">
              <Segmented
                value={f.plan_code}
                onChange={(plan_code) => setF((x) => ({ ...x, plan_code }))}
                options={[
                  { value: "starter", label: "Starter (1 plant)" },
                  { value: "growth", label: "Growth" },
                  { value: "multi_plant", label: "Multi-plant" },
                ]}
              />
            </Field>
          </div>
          <Field label="Status">
            <Segmented
              value={f.status}
              onChange={(status) => setF((x) => ({ ...x, status }))}
              options={[
                { value: "trial", label: "Trial" },
                { value: "active", label: "Active" },
              ]}
            />
          </Field>
          <Field label="Max devices (optional)" htmlFor="devices">
            <Input
              id="devices"
              type="number"
              min={1}
              max={500}
              value={f.max_devices}
              onChange={set("max_devices")}
            />
          </Field>
          <Field label="Trial ends" htmlFor="trial">
            <Input id="trial" type="date" value={f.trial_ends_at} onChange={set("trial_ends_at")} />
          </Field>
          <Field label="Renewal date" htmlFor="renew">
            <Input id="renew" type="date" value={f.renews_on} onChange={set("renews_on")} />
          </Field>
          <div className="md:col-span-2">
            <Field label="Internal notes" htmlFor="notes">
              <Input id="notes" value={f.internal_notes} onChange={set("internal_notes")} />
            </Field>
          </div>
          {create.error && (
            <p className="text-sm text-danger-strong md:col-span-2">{errorMessage(create.error)}</p>
          )}
          <div className="flex justify-end gap-2 md:col-span-2">
            <Button asChild variant="ghost">
              <Link to="/">Cancel</Link>
            </Button>
            <Button type="submit" disabled={create.isPending}>
              Create company
            </Button>
          </div>
        </form>
      </Card>
    </Page>
  );
}

// ------------------------------------------------------------------ existing company: resume

export function CompanyScreen() {
  const { id = "" } = useParams();
  const role = useAdmin().data?.role;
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
  const { account, plants, members } = detail.data;
  return (
    <>
      <CompanyBanner account={account} />
      <Page>
        <PageHeader
          title={account.name}
          sub={`Plan ${account.plan_code} · max ${account.max_plants} plant(s) · onboarding: ${stageLabel(account.onboarding_stage)}`}
        />
        <Stepper stage={account.onboarding_stage} />
        <PlantsStep
          accountId={id}
          plants={plants}
          canEdit={can(role, "onboarding") && plants.length < account.max_plants}
        />
        {plants.length > 0 && (
          <TeamStep account={account} plants={plants} members={members} canEdit={can(role, "onboarding")} />
        )}
      </Page>
    </>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <Card>
      <CardHeader>
        <CardTitle>{title}</CardTitle>
      </CardHeader>
      <Panel>{children}</Panel>
    </Card>
  );
}

// ------------------------------------------------------------------ step 2

function PlantsStep({
  accountId,
  plants,
  canEdit,
}: {
  accountId: string;
  plants: Plant[];
  canEdit: boolean;
}) {
  const qc = useQueryClient();
  const toast = useToast();
  const empty = {
    name: "",
    code: "",
    gstin: "",
    address: "",
    gst_enabled: false,
    challan_lang: "mr",
    royalty_as_bill_line: false,
  };
  const [f, setF] = useState(empty);
  const add = useMutation({
    mutationFn: () =>
      sa("POST", `/accounts/${accountId}/plants`, {
        name: f.name,
        code: f.code,
        ...(f.gstin && { gstin: f.gstin }),
        ...(f.address && { address: f.address }),
        gst_enabled: f.gst_enabled,
        challan_lang: f.challan_lang,
        royalty_as_bill_line: f.royalty_as_bill_line,
      }),
    onSuccess: () => {
      setF(empty);
      toast.show("Plant added with GST and non-GST invoice series");
      qc.invalidateQueries({ queryKey: ["account", accountId] });
    },
  });
  const set =
    (k: "name" | "code" | "gstin" | "address" | "challan_lang") => (e: { target: { value: string } }) =>
      setF((x) => ({
        ...x,
        [k]: k === "code" || k === "gstin" ? e.target.value.toUpperCase() : e.target.value,
      }));
  return (
    <Section title="Step 2 · Plants">
      <ul className="divide-y">
        {plants.map((p) => (
          <li key={p.id} className="flex flex-wrap items-center justify-between gap-2 px-5 py-3">
            <span>
              <span className="font-mono font-semibold">{p.code}</span> · {p.name}
            </span>
            <span className="text-sm text-muted-foreground">
              {p.gst_enabled ? `GST · ${p.gstin}` : "Non-GST"}
            </span>
          </li>
        ))}
      </ul>
      {canEdit && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            add.mutate();
          }}
          className="grid gap-4 border-t p-5 md:grid-cols-2"
        >
          <Field label="Plant name" htmlFor="p-name">
            <Input id="p-name" required value={f.name} onChange={set("name")} />
          </Field>
          <Field
            label="Plant code"
            htmlFor="p-code"
            hint="2–3 letters or digits; prefixes challan and invoice numbers"
          >
            <Input
              id="p-code"
              required
              maxLength={3}
              pattern="[A-Z0-9]{2,3}"
              value={f.code}
              onChange={set("code")}
              className="font-mono"
            />
          </Field>
          <Field label="Supplier GSTIN" htmlFor="p-gstin" hint="15 characters; required for GST invoices">
            <Input
              id="p-gstin"
              maxLength={15}
              value={f.gstin}
              onChange={set("gstin")}
              className="font-mono"
            />
          </Field>
          <Field label="Challan language" htmlFor="p-lang">
            <select id="p-lang" className={selectClass} value={f.challan_lang} onChange={set("challan_lang")}>
              <option value="mr">Marathi</option>
              <option value="hi">Hindi</option>
              <option value="en">English</option>
            </select>
          </Field>
          <div className="md:col-span-2">
            <Field label="Supplier address" htmlFor="p-addr">
              <Input id="p-addr" value={f.address} onChange={set("address")} />
            </Field>
          </div>
          <label className="flex items-center gap-2 text-sm font-semibold">
            <input
              type="checkbox"
              checked={f.gst_enabled}
              onChange={(e) => setF((x) => ({ ...x, gst_enabled: e.target.checked }))}
            />
            GST invoices
          </label>
          <label className="flex items-center gap-2 text-sm font-semibold">
            <input
              type="checkbox"
              checked={f.royalty_as_bill_line}
              onChange={(e) => setF((x) => ({ ...x, royalty_as_bill_line: e.target.checked }))}
            />
            Royalty as a bill line
          </label>
          {add.error && <p className="text-sm text-danger-strong md:col-span-2">{errorMessage(add.error)}</p>}
          <div className="flex justify-end md:col-span-2">
            <Button type="submit" disabled={add.isPending}>
              Add plant
            </Button>
          </div>
        </form>
      )}
    </Section>
  );
}

// ------------------------------------------------------------------ step 3

type MemberRole = MemberRow["role"];

function TeamStep({
  account,
  plants,
  members,
  canEdit,
}: {
  account: Account;
  plants: Plant[];
  members: MemberRow[];
  canEdit: boolean;
}) {
  const qc = useQueryClient();
  const hasOwner = members.some((m) => m.role === "owner");
  const blank = (ownerExists: boolean) => ({
    name: "",
    phone: "+91",
    role: (ownerExists ? "operator" : "owner") as MemberRole,
    password: "",
    must_change_password: !ownerExists,
    plant_ids: plants.map((p) => p.id),
    hide_money: false,
  });
  const [f, setF] = useState(() => blank(hasOwner));
  const [handover, setHandover] = useState<{ name: string; credentials: Credentials } | null>(null);
  const add = useMutation({
    mutationFn: () =>
      sa<{ credentials: Credentials | null; member: { name: string } }>(
        "POST",
        `/accounts/${account.id}/members`,
        {
          name: f.name,
          phone: f.phone,
          role: f.role,
          ...(f.password && { password: f.password }),
          must_change_password: f.must_change_password,
          plant_ids: f.plant_ids,
          hide_money: f.hide_money,
        },
      ),
    onSuccess: (r) => {
      // The password lives only in this component's state until the drawer closes.
      if (r.credentials) setHandover({ name: r.member.name, credentials: r.credentials });
      setF(blank(hasOwner || f.role === "owner"));
      qc.invalidateQueries({ queryKey: ["account", account.id] });
    },
  });
  const roles: MemberRole[] = hasOwner ? ["partner", "operator", "accountant"] : ["owner"];
  return (
    <Section title="Step 3 · Company Admin & team">
      <ul className="divide-y">
        {members.map((m) => (
          <li key={m.user_id} className="flex flex-wrap items-center justify-between gap-2 px-5 py-3">
            <span>
              <span className="font-semibold">{m.name}</span>{" "}
              <span className="tnum text-muted-foreground">{m.phone}</span>
            </span>
            <span className="flex items-center gap-2">
              {m.must_change_password && <Badge variant="warning">Must change password</Badge>}
              <Badge variant="muted">{ROLE_LABEL[m.role]}</Badge>
            </span>
          </li>
        ))}
      </ul>
      {canEdit && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            add.mutate();
          }}
          className="grid gap-4 border-t p-5 md:grid-cols-2"
        >
          <Field
            label="Role"
            htmlFor="m-role"
            hint={hasOwner ? undefined : "The Company Admin (owner) comes first"}
          >
            <select
              id="m-role"
              className={selectClass}
              value={f.role}
              onChange={(e) => {
                const role = e.target.value as MemberRole;
                setF((x) => ({ ...x, role, must_change_password: role !== "operator" }));
              }}
            >
              {roles.map((r) => (
                <option key={r} value={r}>
                  {ROLE_LABEL[r]}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Name" htmlFor="m-name">
            <Input
              id="m-name"
              required
              value={f.name}
              onChange={(e) => setF((x) => ({ ...x, name: e.target.value }))}
            />
          </Field>
          <Field label="Mobile (login)" htmlFor="m-phone" hint="+91 and 10 digits">
            <Input
              id="m-phone"
              required
              inputMode="tel"
              pattern="\+91\d{10}"
              value={f.phone}
              onChange={(e) => setF((x) => ({ ...x, phone: e.target.value }))}
            />
          </Field>
          <Field
            label="Password"
            htmlFor="m-pass"
            hint={
              f.role === "operator" ? "Empty = 6 random digits" : "Empty = 10 random characters (8+ if typed)"
            }
          >
            <Input
              id="m-pass"
              type="text"
              autoComplete="off"
              value={f.password}
              onChange={(e) => setF((x) => ({ ...x, password: e.target.value }))}
            />
          </Field>
          <fieldset className="md:col-span-2">
            <legend className="mb-1.5 text-sm font-semibold text-body">Plants</legend>
            <div className="flex flex-wrap gap-4">
              {plants.map((p) => (
                <label key={p.id} className="flex items-center gap-2 text-sm">
                  <input
                    type="checkbox"
                    checked={f.plant_ids.includes(p.id)}
                    onChange={(e) =>
                      setF((x) => ({
                        ...x,
                        plant_ids: e.target.checked
                          ? [...x.plant_ids, p.id]
                          : x.plant_ids.filter((i) => i !== p.id),
                      }))
                    }
                  />
                  {p.code} · {p.name}
                </label>
              ))}
            </div>
          </fieldset>
          <label className="flex items-center gap-2 text-sm font-semibold">
            <input
              type="checkbox"
              checked={f.must_change_password}
              onChange={(e) => setF((x) => ({ ...x, must_change_password: e.target.checked }))}
            />
            Must change password at first login
          </label>
          {f.role !== "owner" && (
            <label className="flex items-center gap-2 text-sm font-semibold">
              <input
                type="checkbox"
                checked={f.hide_money}
                onChange={(e) => setF((x) => ({ ...x, hide_money: e.target.checked }))}
              />
              Hide Money
            </label>
          )}
          {add.error && <p className="text-sm text-danger-strong md:col-span-2">{errorMessage(add.error)}</p>}
          <div className="flex justify-end md:col-span-2">
            <Button type="submit" disabled={add.isPending || f.plant_ids.length === 0}>
              Create login
            </Button>
          </div>
        </form>
      )}
      <CredentialsDrawer handover={handover} onClose={() => setHandover(null)} />
    </Section>
  );
}

/** One-time credential handover: shown once, copied for WhatsApp, gone when the drawer closes. */
function CredentialsDrawer({
  handover,
  onClose,
}: {
  handover: { name: string; credentials: Credentials } | null;
  onClose: () => void;
}) {
  const toast = useToast();
  const [copied, setCopied] = useState(false);
  if (!handover) return null;
  const { credentials: c } = handover;
  const web =
    import.meta.env.VITE_WEB_URL ??
    `${window.location.protocol}//${window.location.host.replace(/^admin\./, "app.")}`;
  const text = [
    `CrusherDesk login for ${handover.name}`,
    `Company code: ${c.company_code}`,
    `Web: ${web}`,
    `Mobile: ${c.login}`,
    `Password: ${c.password}`,
    "Please change the password after the first login.",
  ].join("\n");
  return (
    <FormDrawer
      open
      onOpenChange={(open) => {
        if (!open) {
          setCopied(false);
          onClose();
        }
      }}
      title="Copy credentials"
      description="Shown only once. Send on WhatsApp now; it cannot be displayed again."
      footer={
        <Button
          size="lg"
          className="w-full"
          onClick={async () => {
            await navigator.clipboard.writeText(text);
            setCopied(true);
            toast.show("Copied for WhatsApp");
          }}
        >
          <CopyIcon /> {copied ? "Copied" : "Copy for WhatsApp"}
        </Button>
      }
    >
      <pre className="tnum rounded-xl bg-surface p-4 text-[15px] whitespace-pre-wrap">{text}</pre>
    </FormDrawer>
  );
}
