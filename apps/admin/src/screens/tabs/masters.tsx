import { ErrorLine, rupees, Section, today } from "@admin/components/common.tsx";
import { type CompanyDetail, sa, saUpload } from "@admin/lib/api.ts";
import { selectClass } from "@admin/lib/labels.ts";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { type FormEvent, useState } from "react";
import { Badge } from "@/components/ui/badge.tsx";
import { Button } from "@/components/ui/button.tsx";
import { Field, Segmented } from "@/components/ui/controls.tsx";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog.tsx";
import { Input } from "@/components/ui/input.tsx";
import { useToast } from "@/components/ui/toast.tsx";

type Kind = "customers" | "vehicles" | "materials" | "suppliers";

const KINDS: { value: Kind; label: string }[] = [
  { value: "customers", label: "Customers" },
  { value: "vehicles", label: "Vehicles" },
  { value: "materials", label: "Materials" },
  { value: "suppliers", label: "Suppliers" },
];

interface MasterRow {
  id: string;
  version: number;
  address?: string | null;
  gstin?: string | null;
  creditPolicy?: string;
  capacityBrassMilli?: number | null;
  tareKg?: number | null;
  sellUnit?: string;
  hsn?: string;
  tonsPerBrassMilli?: number;
  name?: string;
  phone?: string | null;
  regNo?: string;
  ownerType?: string;
  nameMr?: string;
  defaultRatePaise?: number | null;
  gstBp?: number;
  creditLimitPaise?: number | null;
}

const entityOf = (k: Kind) => (k === "vehicles" ? "vehicles" : k === "materials" ? "materials" : "parties");
const partyType = (k: Kind) => (k === "customers" ? "customer" : "supplier");

const singular = { customers: "customer", suppliers: "supplier", vehicles: "vehicle", materials: "material" };
const displayName = (r: MasterRow) => r.regNo ?? r.nameMr ?? r.name;
const decimal = (value: number | null | undefined, scale: number) =>
  value == null ? "" : String(value / scale);

export function MastersTab({ data }: { data: CompanyDetail }) {
  const [kind, setKind] = useState<Kind>("customers");
  const id = data.account.id;
  const [editing, setEditing] = useState<MasterRow | null>(null);
  const [q, setQ] = useState("");
  const list = useQuery({
    queryKey: ["masters", id, kind, q],
    queryFn: () => {
      const p = new URLSearchParams({ limit: "50" });
      if (kind === "customers" || kind === "suppliers") p.set("type", partyType(kind));
      if (q) p.set("q", q);
      return sa<{ rows: MasterRow[] }>("GET", `/accounts/${id}/workspace/masters/${entityOf(kind)}?${p}`);
    },
  });
  return (
    <>
      <Section title="Step 4 · Masters">
        <div className="grid gap-3 p-5">
          <Segmented
            className="grid h-auto grid-cols-2 sm:flex sm:h-11"
            value={kind}
            onChange={(next) => {
              setKind(next);
              setQ("");
            }}
            options={KINDS}
          />
          <Input
            aria-label="Search"
            placeholder="Search by name or number"
            value={q}
            onChange={(e) => setQ(e.target.value)}
          />
          <ErrorLine error={list.error} />
          <ul className="divide-y rounded-xl border">
            {list.data?.rows.map((r) => (
              <li
                key={r.id}
                className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 text-sm"
              >
                <span className="min-w-0 flex-1 wrap-anywhere font-semibold">{displayName(r)}</span>
                <span className="text-muted-foreground">
                  {r.phone ?? r.ownerType ?? ""}
                  {r.defaultRatePaise != null && ` · ${rupees(r.defaultRatePaise)}`}
                  {r.creditLimitPaise != null && ` · limit ${rupees(r.creditLimitPaise)}`}
                </span>
                <Button
                  size="sm"
                  variant="outline"
                  aria-label={`Edit ${displayName(r)}`}
                  onClick={() => setEditing(r)}
                >
                  Edit
                </Button>
              </li>
            ))}
            {list.data?.rows.length === 0 && (
              <li className="px-4 py-3 text-sm text-muted-foreground">None yet.</li>
            )}
          </ul>
        </div>
        <MasterForm key={kind} accountId={id} kind={kind} />
        <Dialog
          open={!!editing}
          onOpenChange={(open) => {
            if (!open) setEditing(null);
          }}
        >
          {editing && (
            <DialogContent className="max-w-2xl">
              <DialogHeader>
                <DialogTitle>Edit {singular[kind]}</DialogTitle>
                <DialogDescription>{displayName(editing)}</DialogDescription>
              </DialogHeader>
              <MasterForm accountId={id} kind={kind} row={editing} close={() => setEditing(null)} />
            </DialogContent>
          )}
        </Dialog>
      </Section>
      {kind === "customers" && <OpeningDue accountId={id} customers={list.data?.rows ?? []} />}
      <ExcelImport accountId={id} />
    </>
  );
}

function MasterForm({
  accountId,
  kind,
  row,
  close,
}: {
  accountId: string;
  kind: Kind;
  row?: MasterRow;
  close?: () => void;
}) {
  const qc = useQueryClient();
  const toast = useToast();
  const initial = {
    name: row?.name ?? "",
    phone: row?.phone ?? "+91",
    gstin: row?.gstin ?? "",
    address: row?.address ?? "",
    credit_limit: decimal(row?.creditLimitPaise, 100),
    reg_no: row?.regNo ?? "",
    owner_type: row?.ownerType ?? "own",
    capacity: decimal(row?.capacityBrassMilli, 1000),
    tare: decimal(row?.tareKg, 1),
    name_mr: row?.nameMr ?? "",
    rate: decimal(row?.defaultRatePaise, 100),
    gst: decimal(row?.gstBp, 100),
    hsn: row?.hsn ?? "",
    tons_per_brass: decimal(row?.tonsPerBrassMilli, 1000),
  };
  const [f, setF] = useState(initial);
  const prefix = row ? "edit-" : "";
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) =>
    setF((x) => ({ ...x, [k]: e.target.value }));
  const payload = () => {
    if (kind === "vehicles")
      return {
        reg_no: f.reg_no,
        owner_type: f.owner_type,
        capacity_brass_milli: f.capacity ? Math.round(Number(f.capacity) * 1000) : null,
        tare_kg: f.tare ? Number(f.tare) : null,
      };
    if (kind === "materials")
      return {
        name_mr: f.name_mr,
        ...((row || f.rate) && { default_rate_paise: Math.round(Number(f.rate) * 100) }),
        ...((row || f.gst) && { gst_bp: Math.round(Number(f.gst) * 100) }),
        ...(f.tons_per_brass && { tons_per_brass_milli: Math.round(Number(f.tons_per_brass) * 1000) }),
        ...(f.hsn && { hsn: f.hsn }),
      };
    return {
      type: partyType(kind),
      name: f.name,
      phone: f.phone.length > 3 ? f.phone : null,
      address: f.address.trim() || null,
      ...(f.gstin !== initial.gstin && { gstin: f.gstin || null, gst_enabled: !!f.gstin }),
      ...(kind === "customers" &&
        f.credit_limit !== initial.credit_limit && {
          credit_limit_paise: f.credit_limit ? Math.round(Number(f.credit_limit) * 100) : null,
          credit_policy: !f.credit_limit ? "off" : row?.creditLimitPaise == null ? "warn" : row.creditPolicy,
        }),
    };
  };
  const save = useMutation({
    mutationFn: () =>
      sa("POST", `/accounts/${accountId}/workspace/ops`, {
        ops: [
          {
            entity: entityOf(kind),
            ...(row && { entity_id: row.id, base_version: row.version }),
            payload: payload(),
          },
        ],
      }),
    onSuccess: () => {
      toast.show(row ? "Changes saved" : "Saved");
      if (row) close?.();
      else setF(initial);
      qc.invalidateQueries({ queryKey: ["masters", accountId] });
      qc.invalidateQueries({ queryKey: ["ws-masters", accountId] });
      qc.invalidateQueries({ queryKey: ["readiness", accountId] });
    },
  });
  const submit = (e: FormEvent) => {
    e.preventDefault();
    save.mutate();
  };
  return (
    <form
      onSubmit={submit}
      className={row ? "grid gap-4 md:grid-cols-3" : "grid gap-4 border-t p-5 md:grid-cols-3"}
    >
      {kind === "vehicles" && (
        <>
          <Field label="Registration no." htmlFor={`${prefix}v-reg`}>
            <Input
              id={`${prefix}v-reg`}
              required
              value={f.reg_no}
              onChange={set("reg_no")}
              className="font-mono uppercase"
            />
          </Field>
          <Field label="Owner" htmlFor={`${prefix}v-owner`}>
            <select
              id={`${prefix}v-owner`}
              className={selectClass}
              value={f.owner_type}
              onChange={set("owner_type")}
            >
              <option value="own">Own</option>
              <option value="hired">Hired</option>
              <option value="customer">Customer</option>
            </select>
          </Field>
          <Field label="Capacity (brass)" htmlFor={`${prefix}v-capacity`}>
            <Input
              id={`${prefix}v-capacity`}
              type="number"
              min="0.001"
              step="0.001"
              value={f.capacity}
              onChange={set("capacity")}
            />
          </Field>
          <Field label="Tare (kg)" htmlFor={`${prefix}v-tare`}>
            <Input id={`${prefix}v-tare`} type="number" min="1" value={f.tare} onChange={set("tare")} />
          </Field>
        </>
      )}
      {kind === "materials" && (
        <>
          <Field label="Material name" htmlFor={`${prefix}m-name`}>
            <Input id={`${prefix}m-name`} required value={f.name_mr} onChange={set("name_mr")} />
          </Field>
          <details open={!!row} className="md:col-span-3">
            <summary className="cursor-pointer text-sm font-semibold">
              Optional pricing, GST and weight conversion
            </summary>
            <div className="mt-3 grid gap-4 md:grid-cols-2">
              <Field label={`Rate per ${row?.sellUnit ?? "brass"} (₹)`} htmlFor={`${prefix}m-rate`}>
                <Input
                  id={`${prefix}m-rate`}
                  placeholder="0"
                  type="number"
                  min={0}
                  step="0.01"
                  value={f.rate}
                  onChange={set("rate")}
                />
              </Field>
              <Field label="GST %" htmlFor={`${prefix}m-gst`}>
                <Input
                  id={`${prefix}m-gst`}
                  placeholder="5"
                  type="number"
                  min={0}
                  max={28}
                  step="0.01"
                  value={f.gst}
                  onChange={set("gst")}
                />
              </Field>
              <Field label="HSN" htmlFor={`${prefix}m-hsn`}>
                <Input
                  id={`${prefix}m-hsn`}
                  placeholder="2517"
                  pattern="\d{4,8}"
                  value={f.hsn}
                  onChange={set("hsn")}
                />
              </Field>
              <Field label="Tons per brass" htmlFor={`${prefix}m-tpb`}>
                <Input
                  id={`${prefix}m-tpb`}
                  placeholder="4.5"
                  type="number"
                  min={0.001}
                  step="0.001"
                  value={f.tons_per_brass}
                  onChange={set("tons_per_brass")}
                />
              </Field>
            </div>
          </details>
        </>
      )}
      {(kind === "customers" || kind === "suppliers") && (
        <>
          <Field label="Name" htmlFor={`${prefix}c-name`}>
            <Input id={`${prefix}c-name`} required value={f.name} onChange={set("name")} />
          </Field>
          <Field label="Phone" htmlFor={`${prefix}c-phone`}>
            <Input
              id={`${prefix}c-phone`}
              inputMode="tel"
              pattern="\+91(\d{10})?"
              value={f.phone}
              onChange={set("phone")}
            />
          </Field>
          <Field label="GSTIN" htmlFor={`${prefix}c-gstin`}>
            <Input
              id={`${prefix}c-gstin`}
              maxLength={15}
              value={f.gstin}
              onChange={(e) => setF((x) => ({ ...x, gstin: e.target.value.toUpperCase() }))}
              className="font-mono"
            />
          </Field>
          <Field label="Address" htmlFor={`${prefix}c-address`}>
            <Input id={`${prefix}c-address`} maxLength={300} value={f.address} onChange={set("address")} />
          </Field>
          {kind === "customers" && (
            <Field label="Credit limit (₹)" htmlFor={`${prefix}c-limit`}>
              <Input
                id={`${prefix}c-limit`}
                step="0.01"
                type="number"
                min={0}
                value={f.credit_limit}
                onChange={set("credit_limit")}
              />
            </Field>
          )}
        </>
      )}
      <ErrorLine error={save.error} />
      <div className="flex items-end justify-end gap-2 md:col-span-3">
        {row && (
          <Button type="button" variant="outline" onClick={close}>
            Cancel
          </Button>
        )}
        <Button type="submit" disabled={save.isPending}>
          {row ? "Save changes" : `Add ${singular[kind]}`}
        </Button>
      </div>
    </form>
  );
}

function OpeningDue({ accountId, customers }: { accountId: string; customers: MasterRow[] }) {
  const toast = useToast();
  const qc = useQueryClient();
  const [f, setF] = useState({ party_id: "", due_date: today(), amount: "", note: "" });
  const add = useMutation({
    mutationFn: () =>
      sa("POST", `/accounts/${accountId}/workspace/opening-dues`, {
        party_id: f.party_id,
        due_date: f.due_date,
        amount_paise: Math.round(Number(f.amount) * 100),
        ...(f.note && { note: f.note }),
      }),
    onSuccess: () => {
      toast.show("Opening due posted to the customer's ledger");
      setF((x) => ({ ...x, amount: "", note: "" }));
      qc.invalidateQueries({ queryKey: ["ledger", accountId] });
    },
  });
  return (
    <Section title="Opening due (dated)">
      <form
        className="grid gap-4 p-5 md:grid-cols-4"
        onSubmit={(e) => {
          e.preventDefault();
          add.mutate();
        }}
      >
        <Field label="Customer" htmlFor="o-party">
          <select
            id="o-party"
            required
            className={selectClass}
            value={f.party_id}
            onChange={(e) => setF({ ...f, party_id: e.target.value })}
          >
            <option value="">Choose</option>
            {customers.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Due date" htmlFor="o-date">
          <Input
            id="o-date"
            type="date"
            required
            value={f.due_date}
            onChange={(e) => setF({ ...f, due_date: e.target.value })}
          />
        </Field>
        <Field label="Amount (₹, negative = advance)" htmlFor="o-amt">
          <Input
            id="o-amt"
            type="number"
            step="0.01"
            required
            value={f.amount}
            onChange={(e) => setF({ ...f, amount: e.target.value })}
          />
        </Field>
        <Field label="Note" htmlFor="o-note">
          <Input id="o-note" value={f.note} onChange={(e) => setF({ ...f, note: e.target.value })} />
        </Field>
        <ErrorLine error={add.error} />
        <div className="flex justify-end md:col-span-4">
          <Button type="submit" disabled={add.isPending || !f.party_id}>
            Post opening due
          </Button>
        </div>
      </form>
    </Section>
  );
}

// ------------------------------------------------------------------ excel importer

const IMPORTS = [
  { value: "customers", label: "Customers" },
  { value: "suppliers", label: "Suppliers" },
  { value: "sites", label: "Sites" },
  { value: "materials", label: "Materials" },
  { value: "vehicles", label: "Vehicles" },
  { value: "rates", label: "Custom rates" },
  { value: "boulder_rates", label: "Boulder rates" },
  { value: "machinery", label: "Machinery" },
  { value: "opening_dues", label: "Opening dues" },
] as const;

interface DryRun {
  id: string;
  entity: string;
  total_rows: number;
  valid_rows: number;
  error_count: number;
  can_commit: boolean;
  errors: { row: number; column: string; code: string }[];
}

/** Dry run first (every bad row listed, nothing written), then one all-or-nothing commit. */
function ExcelImport({ accountId }: { accountId: string }) {
  const qc = useQueryClient();
  const toast = useToast();
  const [entity, setEntity] = useState<(typeof IMPORTS)[number]["value"]>("customers");
  const [preview, setPreview] = useState<DryRun | null>(null);
  const dry = useMutation({
    mutationFn: (file: File) =>
      saUpload<DryRun>(`/accounts/${accountId}/import/dry-run?entity=${entity}`, file),
    onSuccess: setPreview,
  });
  const commit = useMutation({
    mutationFn: () =>
      sa<{ created: number }>("POST", `/accounts/${accountId}/import/commit`, { import_id: preview?.id }),
    onSuccess: (r) => {
      toast.show(`${r.created} rows imported`);
      setPreview(null);
      qc.invalidateQueries({ queryKey: ["account", accountId] });
      qc.invalidateQueries({ queryKey: ["masters", accountId] });
      qc.invalidateQueries({ queryKey: ["readiness", accountId] });
    },
  });
  return (
    <Section title="Excel import">
      <div className="grid gap-4 p-5">
        <div className="flex flex-wrap items-end gap-3">
          <Field label="What is in the file" htmlFor="x-entity">
            <select
              id="x-entity"
              className={selectClass}
              value={entity}
              onChange={(e) => {
                setEntity(e.target.value as typeof entity);
                setPreview(null);
              }}
            >
              {IMPORTS.map((i) => (
                <option key={i.value} value={i.value}>
                  {i.label}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Workbook (.xlsx, first sheet)" htmlFor="x-file">
            <Input
              id="x-file"
              type="file"
              accept=".xlsx"
              onChange={(e) => {
                const file = e.target.files?.[0];
                setPreview(null);
                if (file) dry.mutate(file);
                e.target.value = "";
              }}
            />
          </Field>
        </div>
        <ErrorLine error={dry.error ?? commit.error} />
        {preview && (
          <div className="grid gap-3 rounded-xl border p-4">
            <div className="flex flex-wrap items-center gap-2 text-sm">
              <Badge variant="muted">{preview.total_rows} rows</Badge>
              <Badge variant="success">{preview.valid_rows} valid</Badge>
              {preview.error_count > 0 && <Badge variant="danger">{preview.error_count} with errors</Badge>}
            </div>
            {preview.errors.length > 0 && (
              <table className="w-full text-left text-sm">
                <thead className="text-muted-foreground">
                  <tr>
                    <th className="py-1">Row</th>
                    <th>Column</th>
                    <th>Problem</th>
                  </tr>
                </thead>
                <tbody>
                  {preview.errors.slice(0, 50).map((e) => (
                    <tr key={`${e.row}-${e.column}-${e.code}`} className="border-t">
                      <td className="tnum py-1">{e.row}</td>
                      <td>{e.column}</td>
                      <td>{e.code}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
            <div className="flex justify-end">
              <Button disabled={!preview.can_commit || commit.isPending} onClick={() => commit.mutate()}>
                Commit all {preview.valid_rows} rows
              </Button>
            </div>
            <p className="text-sm text-muted-foreground">
              Commit applies the whole file or nothing. Fix the errors and upload again if any row is listed.
            </p>
          </div>
        )}
      </div>
    </Section>
  );
}
