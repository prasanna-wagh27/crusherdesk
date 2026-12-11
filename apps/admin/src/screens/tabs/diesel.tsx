import { ErrorLine, rupees, Section } from "@admin/components/common.tsx";
import { type Plant, sa } from "@admin/lib/api.ts";
import { selectClass } from "@admin/lib/labels.ts";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { type FormEvent, useState } from "react";
import { Badge } from "@/components/ui/badge.tsx";
import { Button } from "@/components/ui/button.tsx";
import { Field } from "@/components/ui/controls.tsx";
import { Input } from "@/components/ui/input.tsx";
import { useToast } from "@/components/ui/toast.tsx";

// Machinery and the diesel log as the company's owner sees them (Fuel & Boulder spec v1.5 Slice 2):
// /workspace/machinery and /workspace/fuel/entries, the same services the web and the phone use.

interface Machine {
  id: string;
  name: string;
  category: "excavator" | "loader" | "dg_set" | "other";
  plantId: string | null;
  active: boolean;
}
interface Entry {
  id: string;
  businessDate: string;
  vehicleReg: string | null;
  machineryId: string | null;
  litresMilli: number;
  amountPaise: number | null;
  payMethod: "cash" | "upi" | "credit" | null;
  odometerKm: number | null;
  hourMeterTenth: number | null;
  status: string;
}

const ws = (id: string) => `/accounts/${id}/workspace`;
const paise = (rupee: string) => Math.round(Number(rupee) * 100);
const CATEGORIES = [
  ["loader", "Loader"],
  ["excavator", "Excavator"],
  ["dg_set", "DG set"],
  ["other", "Other"],
] as const;

export function DieselSection({
  accountId,
  plant,
  plants,
}: {
  accountId: string;
  plant: string;
  plants: Plant[];
}) {
  const machinery = useQuery({
    queryKey: ["ws-machinery", accountId],
    queryFn: async () => (await sa<{ machinery: Machine[] }>("GET", `${ws(accountId)}/machinery`)).machinery,
  });
  return (
    <>
      <MachinerySection accountId={accountId} machines={machinery.data ?? []} plants={plants} />
      <DieselEntries accountId={accountId} plant={plant} machines={machinery.data ?? []} />
    </>
  );
}

function MachinerySection({
  accountId,
  machines,
  plants,
}: {
  accountId: string;
  machines: Machine[];
  plants: Plant[];
}) {
  const qc = useQueryClient();
  const toast = useToast();
  const [f, setF] = useState({ name: "", category: "loader", plant: "" });
  const done = (msg: string) => {
    toast.show(msg);
    qc.invalidateQueries({ queryKey: ["ws-machinery", accountId] });
  };
  const create = useMutation({
    mutationFn: () =>
      sa("POST", `${ws(accountId)}/machinery`, {
        name: f.name,
        category: f.category,
        plant_id: f.plant || null,
      }),
    onSuccess: () => {
      setF((x) => ({ ...x, name: "" }));
      done("Machine added");
    },
  });
  const edit = useMutation({
    mutationFn: (v: { id: string; body: Record<string, unknown> }) =>
      sa("PATCH", `${ws(accountId)}/machinery/${v.id}`, v.body),
    onSuccess: () => done("Machine updated"),
  });
  const rename = (m: Machine) => {
    const name = window.prompt("Machine name", m.name);
    if (name?.trim() && name.trim() !== m.name) edit.mutate({ id: m.id, body: { name: name.trim() } });
  };
  const submit = (e: FormEvent) => {
    e.preventDefault();
    create.mutate();
  };
  return (
    <Section title="Machinery">
      <form onSubmit={submit} className="grid gap-3 p-5 md:grid-cols-4">
        <Field label="Name" htmlFor="mc-name">
          <Input
            id="mc-name"
            required
            maxLength={80}
            value={f.name}
            onChange={(e) => setF({ ...f, name: e.target.value })}
          />
        </Field>
        <Field label="Category" htmlFor="mc-cat">
          <select
            id="mc-cat"
            className={selectClass}
            value={f.category}
            onChange={(e) => setF({ ...f, category: e.target.value })}
          >
            {CATEGORIES.map(([id, label]) => (
              <option key={id} value={id}>
                {label}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Plant" htmlFor="mc-plant">
          <select
            id="mc-plant"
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
        <div className="flex items-end">
          <Button type="submit" disabled={create.isPending}>
            Add machine
          </Button>
        </div>
        <div className="md:col-span-4">
          <ErrorLine error={create.error ?? edit.error} />
        </div>
      </form>
      <ul className="divide-y border-t">
        {machines.map((m) => (
          <li key={m.id} className="flex flex-wrap items-center justify-between gap-2 px-5 py-2.5 text-sm">
            <span>
              <span className="font-semibold">{m.name}</span> ·{" "}
              {CATEGORIES.find(([id]) => id === m.category)?.[1]} ·{" "}
              {m.plantId ? (plants.find((p) => p.id === m.plantId)?.code ?? "plant") : "all plants"}
            </span>
            <span className="flex items-center gap-2">
              {!m.active && <Badge variant="muted">archived</Badge>}
              <Button size="sm" variant="outline" onClick={() => rename(m)}>
                Edit
              </Button>
              <Button
                size="sm"
                variant="outline"
                onClick={() => edit.mutate({ id: m.id, body: { active: !m.active } })}
              >
                {m.active ? "Archive" : "Restore"}
              </Button>
            </span>
          </li>
        ))}
        {machines.length === 0 && (
          <li className="px-5 py-3 text-sm text-muted-foreground">No machinery yet.</li>
        )}
      </ul>
    </Section>
  );
}

function DieselEntries({
  accountId,
  plant,
  machines,
}: {
  accountId: string;
  plant: string;
  machines: Machine[];
}) {
  const qc = useQueryClient();
  const toast = useToast();
  const list = useQuery({
    queryKey: ["ws-fuel-entries", accountId, plant],
    queryFn: () => sa<{ entries: Entry[] }>("GET", `${ws(accountId)}/fuel/entries?plant=${plant}&limit=30`),
  });
  const [f, setF] = useState({
    target: "truck",
    reg: "",
    machine: "",
    litres: "",
    meter: "",
    amount: "",
    method: "cash",
  });
  const usable = machines.filter((m) => m.active && (m.plantId === null || m.plantId === plant));
  const name = (e: Entry) =>
    e.machineryId ? (machines.find((m) => m.id === e.machineryId)?.name ?? "machine") : (e.vehicleReg ?? "—");
  const create = useMutation({
    mutationFn: () =>
      sa("POST", `${ws(accountId)}/fuel/entries`, {
        plant_id: plant,
        ...(f.target === "truck" ? { vehicle_reg: f.reg } : { machinery_id: f.machine }),
        litres_milli: Math.round(Number(f.litres) * 1000),
        ...(f.meter
          ? f.target === "truck"
            ? { odometer_km: Number(f.meter) }
            : { hour_meter_tenth: Math.round(Number(f.meter) * 10) }
          : {}),
        ...(f.amount ? { amount_paise: paise(f.amount), pay_method: f.method } : {}),
      }),
    onSuccess: () => {
      toast.show("Diesel entry saved");
      setF((x) => ({ ...x, reg: "", litres: "", meter: "", amount: "" }));
      qc.invalidateQueries({ queryKey: ["ws-fuel-entries", accountId] });
    },
  });
  const cancel = useMutation({
    mutationFn: (v: { id: string; reason: string }) =>
      sa("POST", `${ws(accountId)}/fuel/entries/${v.id}/cancel`, { reason: v.reason }),
    onSuccess: () => {
      toast.show("Diesel entry cancelled");
      qc.invalidateQueries({ queryKey: ["ws-fuel-entries", accountId] });
    },
  });
  const ask = (e: Entry) => {
    const reason = window.prompt(`Reason to cancel diesel for ${name(e)}?`);
    if (reason?.trim()) cancel.mutate({ id: e.id, reason: reason.trim() });
  };
  const submit = (e: FormEvent) => {
    e.preventDefault();
    create.mutate();
  };
  const input = (key: keyof typeof f, label: string, props: Record<string, unknown> = {}) => (
    <Field label={label} htmlFor={`df-${key}`}>
      <Input
        id={`df-${key}`}
        value={f[key]}
        onChange={(e) => setF({ ...f, [key]: e.target.value })}
        {...props}
      />
    </Field>
  );
  return (
    <Section title="Diesel log">
      <form onSubmit={submit} className="grid gap-3 p-5 md:grid-cols-4">
        <Field label="For" htmlFor="df-target">
          <select
            id="df-target"
            className={selectClass}
            value={f.target}
            onChange={(e) => setF({ ...f, target: e.target.value, reg: "", machine: "", meter: "" })}
          >
            <option value="truck">Truck</option>
            <option value="machine">Machine</option>
          </select>
        </Field>
        {f.target === "truck" ? (
          input("reg", "Truck number", { required: true, className: "font-mono" })
        ) : (
          <Field label="Machine" htmlFor="df-machine">
            <select
              id="df-machine"
              required
              className={selectClass}
              value={f.machine}
              onChange={(e) => setF({ ...f, machine: e.target.value })}
            >
              <option value="">Choose</option>
              {usable.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.name}
                </option>
              ))}
            </select>
          </Field>
        )}
        {input("litres", "Litres", { type: "number", min: 0.001, step: "0.001", required: true })}
        {input("meter", f.target === "truck" ? "Odometer (km)" : "Hour meter (h)", {
          type: "number",
          min: 0,
          step: f.target === "truck" ? "1" : "0.1",
        })}
        {input("amount", "Amount paid (₹, optional)", { type: "number", min: 0, step: "0.01" })}
        <Field label="Paid how" htmlFor="df-method">
          <select
            id="df-method"
            className={selectClass}
            value={f.method}
            disabled={f.amount === ""}
            onChange={(e) => setF({ ...f, method: e.target.value })}
          >
            <option value="cash">Cash</option>
            <option value="upi">UPI</option>
          </select>
        </Field>
        <div className="flex items-end">
          <Button type="submit" disabled={create.isPending}>
            Add diesel
          </Button>
        </div>
        <div className="md:col-span-4">
          <ErrorLine error={create.error ?? cancel.error ?? list.error} />
        </div>
      </form>
      <ul className="divide-y border-t">
        {list.data?.entries.map((e) => (
          <li key={e.id} className="flex flex-wrap items-center justify-between gap-2 px-5 py-2.5 text-sm">
            <span>
              <span className="font-mono font-semibold">{name(e)}</span> · {e.businessDate} ·{" "}
              {e.litresMilli / 1000} L{e.odometerKm != null && ` · ${e.odometerKm} km`}
              {e.hourMeterTenth != null && ` · ${e.hourMeterTenth / 10} h`}
            </span>
            <span className="flex items-center gap-2">
              {e.amountPaise != null && (
                <span className="tnum">
                  {rupees(e.amountPaise)} {e.payMethod}
                </span>
              )}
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
          <li className="px-5 py-3 text-sm text-muted-foreground">No diesel entries yet.</li>
        )}
      </ul>
    </Section>
  );
}
