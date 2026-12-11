import { ErrorLine, rupees, Section, today } from "@admin/components/common.tsx";
import { type Plant, sa } from "@admin/lib/api.ts";
import { selectClass } from "@admin/lib/labels.ts";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { type FormEvent, useState } from "react";
import { Badge } from "@/components/ui/badge.tsx";
import { Button } from "@/components/ui/button.tsx";
import { Field } from "@/components/ui/controls.tsx";
import { Input } from "@/components/ui/input.tsx";
import { useToast } from "@/components/ui/toast.tsx";

// Boulder intake as the company's owner sees it (Fuel & Boulder spec v1.5 Slice 1): rates and entries
// through /workspace/boulder-rates and /workspace/boulder-entries, the same services the web uses.

interface Supplier {
  id: string;
  name: string;
}
interface Rate {
  id: string;
  supplierId: string;
  plantId: string | null;
  billing: "per_ton" | "per_trip";
  ratePaise: number;
  transportPaise: number;
  effectiveFrom: string;
}
interface Entry {
  id: string;
  entryNo: string | null;
  businessDate: string;
  vehicleReg: string;
  supplierId: string | null;
  tonsMilli: number | null;
  amountPaise: number;
  transportPaise: number;
  paidNowPaise: number;
  pricingSource: string;
  status: string;
}

const ws = (id: string) => `/accounts/${id}/workspace`;
const paise = (rupee: string) => Math.round(Number(rupee) * 100);

export function BoulderSection({
  accountId,
  plant,
  plants,
}: {
  accountId: string;
  plant: string;
  plants: Plant[];
}) {
  const suppliers = useQuery({
    queryKey: ["ws-masters", accountId, "parties", "&type=supplier"],
    queryFn: async () =>
      (await sa<{ rows: Supplier[] }>("GET", `${ws(accountId)}/masters/parties?limit=100&type=supplier`))
        .rows,
  });
  const name = (id: string | null) =>
    id ? (suppliers.data?.find((s) => s.id === id)?.name ?? "—") : "Own quarry";
  return (
    <>
      <Rates accountId={accountId} suppliers={suppliers.data ?? []} name={name} plants={plants} />
      <Entries accountId={accountId} plant={plant} suppliers={suppliers.data ?? []} name={name} />
    </>
  );
}

function Rates({
  accountId,
  suppliers,
  name,
  plants,
}: {
  accountId: string;
  suppliers: Supplier[];
  name: (id: string | null) => string;
  plants: Plant[];
}) {
  const qc = useQueryClient();
  const toast = useToast();
  const list = useQuery({
    queryKey: ["ws-boulder-rates", accountId],
    queryFn: () => sa<{ rates: Rate[] }>("GET", `${ws(accountId)}/boulder-rates`),
  });
  const [f, setF] = useState({
    supplier: "",
    plant: "",
    billing: "per_ton",
    rate: "",
    transport: "",
    from: today(),
  });
  const done = (msg: string) => {
    toast.show(msg);
    qc.invalidateQueries({ queryKey: ["ws-boulder-rates", accountId] });
    qc.invalidateQueries({ queryKey: ["ws-boulder-entries", accountId] });
  };
  const create = useMutation({
    mutationFn: () =>
      sa("POST", `${ws(accountId)}/boulder-rates`, {
        supplier_id: f.supplier,
        plant_id: f.plant || null,
        billing: f.billing,
        rate_paise: paise(f.rate),
        transport_paise: f.transport ? paise(f.transport) : 0,
        effective_from: f.from,
      }),
    onSuccess: () => done("Boulder rate saved; entries without a rate were re-priced"),
  });
  const edit = useMutation({
    mutationFn: (v: { id: string; rate_paise: number; transport_paise: number }) =>
      sa("PATCH", `${ws(accountId)}/boulder-rates/${v.id}`, {
        rate_paise: v.rate_paise,
        transport_paise: v.transport_paise,
      }),
    onSuccess: () => done("Boulder rate updated"),
  });
  const ask = (r: Rate) => {
    const rate = window.prompt("Rate (₹)", String(r.ratePaise / 100));
    if (rate === null || rate.trim() === "" || Number.isNaN(Number(rate))) return;
    const transport = window.prompt("Transport (₹)", String(r.transportPaise / 100));
    if (transport === null || Number.isNaN(Number(transport || "0"))) return;
    edit.mutate({ id: r.id, rate_paise: paise(rate), transport_paise: paise(transport || "0") });
  };
  const submit = (e: FormEvent) => {
    e.preventDefault();
    create.mutate();
  };
  return (
    <Section title="Boulder rates">
      <form onSubmit={submit} className="grid gap-3 p-5 md:grid-cols-6">
        <Field label="Supplier" htmlFor="br-sup">
          <select
            id="br-sup"
            required
            className={selectClass}
            value={f.supplier}
            onChange={(e) => setF({ ...f, supplier: e.target.value })}
          >
            <option value="">Choose</option>
            {suppliers.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Plant" htmlFor="br-plant">
          <select
            id="br-plant"
            className={selectClass}
            value={f.plant}
            onChange={(e) => setF({ ...f, plant: e.target.value })}
          >
            <option value="">All plants</option>
            {plants.map((p) => (
              <option key={p.id} value={p.id}>
                {p.code}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Billing" htmlFor="br-bill">
          <select
            id="br-bill"
            className={selectClass}
            value={f.billing}
            onChange={(e) => setF({ ...f, billing: e.target.value })}
          >
            <option value="per_ton">Per ton</option>
            <option value="per_trip">Per trip</option>
          </select>
        </Field>
        <Field label="Rate (₹)" htmlFor="br-rate">
          <Input
            id="br-rate"
            type="number"
            min={0}
            step="0.01"
            required
            value={f.rate}
            onChange={(e) => setF({ ...f, rate: e.target.value })}
          />
        </Field>
        <Field label="Transport (₹)" htmlFor="br-tr">
          <Input
            id="br-tr"
            type="number"
            min={0}
            step="0.01"
            value={f.transport}
            onChange={(e) => setF({ ...f, transport: e.target.value })}
          />
        </Field>
        <Field label="Effective from" htmlFor="br-from">
          <Input
            id="br-from"
            type="date"
            required
            value={f.from}
            onChange={(e) => setF({ ...f, from: e.target.value })}
          />
        </Field>
        <div className="md:col-span-6">
          <Button type="submit" disabled={create.isPending}>
            Add rate
          </Button>
          <ErrorLine error={create.error ?? edit.error ?? list.error} />
        </div>
      </form>
      <ul className="divide-y border-t">
        {list.data?.rates.map((r) => (
          <li key={r.id} className="flex flex-wrap items-center justify-between gap-2 px-5 py-2.5 text-sm">
            <span>
              <span className="font-semibold">{name(r.supplierId)}</span> ·{" "}
              {r.billing === "per_ton" ? "per ton" : "per trip"} · from {r.effectiveFrom} ·{" "}
              {r.plantId ? (plants.find((p) => p.id === r.plantId)?.code ?? "plant") : "all plants"}
            </span>
            <span className="flex items-center gap-2">
              <span className="tnum">
                {rupees(r.ratePaise)}
                {r.transportPaise > 0 && ` + ${rupees(r.transportPaise)} transport`}
              </span>
              <Button size="sm" variant="outline" onClick={() => ask(r)}>
                Edit
              </Button>
            </span>
          </li>
        ))}
        {list.data?.rates.length === 0 && (
          <li className="px-5 py-3 text-sm text-muted-foreground">No boulder rates yet.</li>
        )}
      </ul>
    </Section>
  );
}

function Entries({
  accountId,
  plant,
  suppliers,
  name,
}: {
  accountId: string;
  plant: string;
  suppliers: Supplier[];
  name: (id: string | null) => string;
}) {
  const qc = useQueryClient();
  const toast = useToast();
  const list = useQuery({
    queryKey: ["ws-boulder-entries", accountId, plant],
    queryFn: () =>
      sa<{ entries: Entry[] }>("GET", `${ws(accountId)}/boulder-entries?plant=${plant}&limit=30`),
  });
  const [f, setF] = useState({
    reg: "",
    supplier: "",
    billing: "per_ton",
    tons: "",
    gross: "",
    tare: "",
    trips: "",
    transport: "",
    paid: "",
    method: "cash",
  });
  const create = useMutation({
    mutationFn: () => {
      const weighed = f.gross !== "";
      return sa("POST", `${ws(accountId)}/boulder-entries`, {
        plant_id: plant,
        vehicle_reg: f.reg,
        supplier_id: f.supplier || null,
        billing: f.billing,
        ...(weighed
          ? { gross_kg: Number(f.gross), tare_kg: f.tare ? Number(f.tare) : undefined }
          : f.tons
            ? { tons_milli: Math.round(Number(f.tons) * 1000) }
            : {}),
        ...(f.trips ? { trips: Number(f.trips) } : {}),
        ...(f.transport ? { transport_paise: paise(f.transport) } : {}),
        ...(f.paid && f.supplier ? { paid_now: { method: f.method, amount_paise: paise(f.paid) } } : {}),
      });
    },
    onSuccess: () => {
      toast.show("Boulder entry saved");
      setF((x) => ({ ...x, reg: "", tons: "", gross: "", tare: "", trips: "", transport: "", paid: "" }));
      qc.invalidateQueries({ queryKey: ["ws-boulder-entries", accountId] });
    },
  });
  const cancel = useMutation({
    mutationFn: (v: { id: string; reason: string }) =>
      sa("POST", `${ws(accountId)}/boulder-entries/${v.id}/cancel`, { reason: v.reason }),
    onSuccess: () => {
      toast.show("Entry cancelled; a payment made at the gate stays as an advance");
      qc.invalidateQueries({ queryKey: ["ws-boulder-entries", accountId] });
    },
  });
  const ask = (e: Entry) => {
    const reason = window.prompt(`Reason to cancel ${e.entryNo ?? e.vehicleReg}?`);
    if (reason?.trim()) cancel.mutate({ id: e.id, reason: reason.trim() });
  };
  const submit = (e: FormEvent) => {
    e.preventDefault();
    create.mutate();
  };
  const input = (key: keyof typeof f, label: string, props: Record<string, unknown> = {}) => (
    <Field label={label} htmlFor={`be-${key}`}>
      <Input
        id={`be-${key}`}
        value={f[key]}
        onChange={(e) => setF({ ...f, [key]: e.target.value })}
        {...props}
      />
    </Field>
  );
  return (
    <Section title="Boulder entries">
      <form onSubmit={submit} className="grid gap-3 p-5 md:grid-cols-5">
        {input("reg", "Vehicle", { required: true, className: "font-mono" })}
        <Field label="Supplier" htmlFor="be-sup">
          <select
            id="be-sup"
            className={selectClass}
            value={f.supplier}
            onChange={(e) => setF({ ...f, supplier: e.target.value, paid: e.target.value ? f.paid : "" })}
          >
            <option value="">Own quarry</option>
            {suppliers.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Billing" htmlFor="be-bill">
          <select
            id="be-bill"
            className={selectClass}
            value={f.billing}
            onChange={(e) => setF({ ...f, billing: e.target.value })}
          >
            <option value="per_ton">Per ton</option>
            <option value="per_trip">Per trip</option>
          </select>
        </Field>
        {input("tons", "Tons", { type: "number", min: 0, step: "0.001", disabled: f.gross !== "" })}
        {input("trips", "Bulk trips (optional)", {
          type: "number",
          min: 1,
          max: 200,
          disabled: f.gross !== "",
        })}
        {input("gross", "Gross (kg)", { type: "number", min: 1, disabled: f.trips !== "" })}
        {input("tare", "Tare (kg, blank = vehicle's)", { type: "number", min: 0, disabled: f.gross === "" })}
        {input("transport", "Transport (₹)", { type: "number", min: 0, step: "0.01" })}
        {f.supplier ? (
          <>
            {input("paid", "Paid now (₹)", { type: "number", min: 0, step: "0.01" })}
            <Field label="Paid by" htmlFor="be-method">
              <select
                id="be-method"
                className={selectClass}
                value={f.method}
                onChange={(e) => setF({ ...f, method: e.target.value })}
              >
                <option value="cash">Cash</option>
                <option value="upi">UPI</option>
              </select>
            </Field>
          </>
        ) : (
          <p className="self-end text-sm text-muted-foreground">Own quarry: nobody to pay.</p>
        )}
        <div className="flex items-end">
          <Button type="submit" disabled={create.isPending}>
            Add entry
          </Button>
        </div>
        <div className="md:col-span-5">
          <ErrorLine error={create.error ?? cancel.error ?? list.error} />
        </div>
      </form>
      <ul className="divide-y border-t">
        {list.data?.entries.map((e) => (
          <li key={e.id} className="flex flex-wrap items-center justify-between gap-2 px-5 py-2.5 text-sm">
            <span>
              <span className="font-mono font-semibold">{e.entryNo ?? "—"}</span> · {e.businessDate} ·{" "}
              {e.vehicleReg} · {name(e.supplierId)}
              {e.tonsMilli != null && ` · ${e.tonsMilli / 1000} t`}
            </span>
            <span className="flex items-center gap-2">
              <span className="tnum">{rupees(e.amountPaise)}</span>
              {e.paidNowPaise > 0 && <Badge variant="muted">paid {rupees(e.paidNowPaise)}</Badge>}
              {e.pricingSource === "rate_missing" && <Badge variant="danger">no rate</Badge>}
              {e.status === "cancelled" ? (
                <Badge variant="danger">cancelled</Badge>
              ) : (
                <Button size="sm" variant="outline" onClick={() => ask(e)}>
                  Cancel
                </Button>
              )}
            </span>
          </li>
        ))}
        {list.data?.entries.length === 0 && (
          <li className="px-5 py-3 text-sm text-muted-foreground">No boulder entries yet.</li>
        )}
      </ul>
    </Section>
  );
}
