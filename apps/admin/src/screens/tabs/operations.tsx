import { ActionDialog, ErrorLine, rupees, Section, today } from "@admin/components/common.tsx";
import { issueConfirmCopy } from "@admin/lib/access.ts";
import { type CompanyDetail, sa, saDownload } from "@admin/lib/api.ts";
import { selectClass } from "@admin/lib/labels.ts";
import { BoulderSection } from "@admin/screens/tabs/boulder.tsx";
import { DieselSection } from "@admin/screens/tabs/diesel.tsx";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { type FormEvent, useState } from "react";
import { Badge } from "@/components/ui/badge.tsx";
import { Button } from "@/components/ui/button.tsx";
import { Field } from "@/components/ui/controls.tsx";
import { Input } from "@/components/ui/input.tsx";
import { useToast } from "@/components/ui/toast.tsx";

interface Party {
  id: string;
  name: string;
}
interface Material {
  id: string;
  nameMr: string;
  defaultRatePaise: number | null;
}
const tripTime = new Intl.DateTimeFormat("en-IN", {
  timeZone: "Asia/Kolkata",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
  hour12: true,
});
interface Trip {
  deviceAt: string;
  id: string;
  challanNo: string;
  businessDate: string;
  vehicleReg: string;
  status: string;
  totalPaise: number | null;
  partyId: string | null;
}
interface InvoiceRow {
  id: string;
  invoice_no: string;
  invoice_date: string;
  party_name: string;
  total_paise: number;
  status: string;
  kind: string;
}
interface Preview {
  groups: {
    kind: string;
    total_paise: number;
    trips: { id: string; challan_no: string; total_paise: number }[];
  }[];
}

const ws = (id: string) => `/accounts/${id}/workspace`;

function useMasters<T>(id: string, entity: "parties" | "materials", extra = "") {
  return useQuery({
    queryKey: ["ws-masters", id, entity, extra],
    queryFn: async () =>
      (await sa<{ rows: T[] }>("GET", `${ws(id)}/masters/${entity}?limit=100${extra}`)).rows,
  });
}

export function OperationsTab({ data }: { data: CompanyDetail }) {
  const id = data.account.id;
  const customers = useMasters<Party>(id, "parties", "&type=customer");
  const [plantId, setPlantId] = useState(data.plants[0]?.id ?? "");
  return (
    <>
      <div className="flex flex-wrap items-end gap-3">
        <Field label="Plant" htmlFor="op-plant">
          <select
            id="op-plant"
            className={selectClass}
            value={plantId}
            onChange={(e) => setPlantId(e.target.value)}
          >
            {data.plants.map((p) => (
              <option key={p.id} value={p.id}>
                {p.code} · {p.name}
              </option>
            ))}
          </select>
        </Field>
      </div>
      {plantId ? (
        <>
          <Trips accountId={id} plantId={plantId} customers={customers.data ?? []} />
          <BoulderSection accountId={id} plant={plantId} plants={data.plants} />
          <DieselSection accountId={id} plant={plantId} plants={data.plants} />
          <Invoices accountId={id} plantId={plantId} customers={customers.data ?? []} />
          <CashBook accountId={id} plantId={plantId} customers={customers.data ?? []} />
        </>
      ) : (
        <p className="text-muted-foreground">Add a plant first.</p>
      )}
    </>
  );
}

// ------------------------------------------------------------------ trips

function Trips({
  accountId,
  plantId,
  customers,
}: {
  accountId: string;
  plantId: string;
  customers: Party[];
}) {
  const qc = useQueryClient();
  const toast = useToast();
  const materials = useMasters<Material>(accountId, "materials");
  const list = useQuery({
    queryKey: ["ws-trips", accountId, plantId],
    queryFn: () => sa<{ trips: Trip[] }>("GET", `${ws(accountId)}/trips?plant=${plantId}&limit=30`),
  });
  const [f, setF] = useState({
    party_id: "",
    material_id: "",
    vehicle_reg: "",
    qty: "3",
    pay_mode: "credit",
  });
  const create = useMutation({
    mutationFn: () =>
      sa("POST", `${ws(accountId)}/trips`, {
        plant_id: plantId,
        party_id: f.party_id,
        vehicle_reg: f.vehicle_reg,
        items: [{ material_id: f.material_id, unit: "brass", qty_milli: Math.round(Number(f.qty) * 1000) }],
        pay_mode: "credit",
      }),
    onSuccess: () => {
      toast.show("Trip created (WEB series)");
      setF((x) => ({ ...x, vehicle_reg: "" }));
      qc.invalidateQueries({ queryKey: ["ws-trips", accountId] });
    },
  });
  const leave = useMutation({
    mutationFn: (v: { id: string; kind: "cancel" | "reject"; reason: string }) =>
      sa("POST", `${ws(accountId)}/trips/${v.id}/${v.kind}`, { reason: v.reason }),
    onSuccess: () => {
      toast.show("Trip updated, postings removed");
      qc.invalidateQueries({ queryKey: ["ws-trips", accountId] });
    },
  });
  const ask = (t: Trip, kind: "cancel" | "reject") => {
    const reason = window.prompt(`Reason to ${kind} ${t.challanNo}?`);
    if (reason?.trim()) leave.mutate({ id: t.id, kind, reason: reason.trim() });
  };
  const submit = (e: FormEvent) => {
    e.preventDefault();
    create.mutate();
  };
  return (
    <Section title="Trips">
      <form onSubmit={submit} className="grid gap-3 p-5 md:grid-cols-5">
        <Field label="Customer" htmlFor="t-party">
          <select
            id="t-party"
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
        <Field label="Material" htmlFor="t-mat">
          <select
            id="t-mat"
            required
            className={selectClass}
            value={f.material_id}
            onChange={(e) => setF({ ...f, material_id: e.target.value })}
          >
            <option value="">Choose</option>
            {materials.data?.map((m) => (
              <option key={m.id} value={m.id}>
                {m.nameMr}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Vehicle" htmlFor="t-reg">
          <Input
            id="t-reg"
            required
            value={f.vehicle_reg}
            onChange={(e) => setF({ ...f, vehicle_reg: e.target.value.toUpperCase() })}
            className="font-mono"
          />
        </Field>
        <Field label="Qty (brass)" htmlFor="t-qty">
          <Input
            id="t-qty"
            type="number"
            min={0.001}
            step="0.001"
            required
            value={f.qty}
            onChange={(e) => setF({ ...f, qty: e.target.value })}
          />
        </Field>
        <div className="flex items-end">
          <Button type="submit" disabled={create.isPending}>
            Add trip
          </Button>
        </div>
        <div className="md:col-span-5">
          <ErrorLine error={create.error ?? leave.error ?? list.error} />
        </div>
      </form>
      <ul className="divide-y border-t">
        {list.data?.trips.map((t) => (
          <li key={t.id} className="flex flex-wrap items-center justify-between gap-2 px-5 py-2.5 text-sm">
            <span>
              <span className="font-mono font-semibold">{t.challanNo}</span> · {t.businessDate} ·{" "}
              <time dateTime={t.deviceAt}>{tripTime.format(new Date(t.deviceAt))} IST</time> · {t.vehicleReg}
            </span>
            <span className="flex items-center gap-2">
              <span className="tnum">{rupees(t.totalPaise)}</span>
              <Badge variant={t.status === "cancelled" || t.status === "rejected" ? "danger" : "muted"}>
                {t.status}
              </Badge>
              {t.status !== "cancelled" && t.status !== "rejected" && t.status !== "billed" && (
                <>
                  <Button size="sm" variant="outline" onClick={() => ask(t, "cancel")}>
                    Cancel
                  </Button>
                  <Button size="sm" variant="outline" onClick={() => ask(t, "reject")}>
                    Reject
                  </Button>
                </>
              )}
            </span>
          </li>
        ))}
        {list.data?.trips.length === 0 && (
          <li className="px-5 py-3 text-sm text-muted-foreground">No trips yet.</li>
        )}
      </ul>
    </Section>
  );
}

// ------------------------------------------------------------------ invoices

function Invoices({
  accountId,
  plantId,
  customers,
}: {
  accountId: string;
  plantId: string;
  customers: Party[];
}) {
  const qc = useQueryClient();
  const toast = useToast();
  const [partyId, setPartyId] = useState("");
  const [preview, setPreview] = useState<Preview | null>(null);
  const [toIssue, setToIssue] = useState<Preview["groups"][number] | null>(null);
  const list = useQuery({
    queryKey: ["ws-invoices", accountId, plantId],
    queryFn: () => sa<{ invoices: InvoiceRow[] }>("GET", `${ws(accountId)}/invoices?plant=${plantId}`),
  });
  const look = useMutation({
    mutationFn: () =>
      sa<Preview>("POST", `${ws(accountId)}/invoices/preview`, { party_id: partyId, plant_id: plantId }),
    onSuccess: setPreview,
  });
  const issue = useMutation({
    mutationFn: (g: Preview["groups"][number]) =>
      sa("POST", `${ws(accountId)}/invoices`, {
        party_id: partyId,
        plant_id: plantId,
        trip_ids: g.trips.map((t) => t.id),
        invoice_date: today(),
        expected_total_paise: g.total_paise,
      }),
    onSuccess: () => {
      toast.show("Invoice issued");
      setPreview(null);
      qc.invalidateQueries({ queryKey: ["ws-invoices", accountId] });
      qc.invalidateQueries({ queryKey: ["ws-trips", accountId] });
    },
  });
  /** The worker renders the PDF on first request (202); ask again until the file exists. */
  const reprint = useMutation({
    mutationFn: async (invoiceId: string) => {
      for (let n = 0; n < 15; n++) {
        const r = await sa<{ attachment_id?: string }>("GET", `${ws(accountId)}/invoices/${invoiceId}/pdf`);
        if (r.attachment_id) return saDownload(`${ws(accountId)}/attachments/${r.attachment_id}/download`);
        await new Promise((resolve) => setTimeout(resolve, 2000));
      }
      throw new Error("pdf_not_ready");
    },
  });
  const cancel = useMutation({
    mutationFn: (v: { id: string; reason: string }) =>
      sa("POST", `${ws(accountId)}/invoices/${v.id}/cancel`, { reason: v.reason }),
    onSuccess: () => {
      toast.show("Invoice cancelled");
      qc.invalidateQueries({ queryKey: ["ws-invoices", accountId] });
    },
  });
  return (
    <Section title="Billing">
      <div className="grid gap-3 p-5">
        <div className="flex flex-wrap items-end gap-3">
          <Field label="Customer" htmlFor="i-party">
            <select
              id="i-party"
              className={selectClass}
              value={partyId}
              onChange={(e) => {
                setPartyId(e.target.value);
                setPreview(null);
              }}
            >
              <option value="">Choose</option>
              {customers.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          </Field>
          <Button variant="outline" disabled={!partyId || look.isPending} onClick={() => look.mutate()}>
            Preview billable trips
          </Button>
        </div>
        <ErrorLine error={look.error ?? issue.error ?? cancel.error ?? reprint.error ?? list.error} />
        {preview?.groups.length === 0 && (
          <p className="text-sm text-muted-foreground">Nothing to bill for this customer.</p>
        )}
        {preview?.groups.map((g) => (
          <div
            key={g.kind}
            className="flex flex-wrap items-center justify-between gap-2 rounded-xl border p-3 text-sm"
          >
            <span>
              {g.kind === "tax_invoice" ? "GST tax invoice" : "Non-GST bill"} · {g.trips.length} trip(s) ·{" "}
              <span className="tnum font-semibold">{rupees(g.total_paise)}</span>
            </span>
            <Button size="sm" disabled={issue.isPending} onClick={() => setToIssue(g)}>
              Issue
            </Button>
          </div>
        ))}
      </div>
      <ul className="divide-y border-t">
        {list.data?.invoices.map((i) => (
          <li key={i.id} className="flex flex-wrap items-center justify-between gap-2 px-5 py-2.5 text-sm">
            <span>
              <span className="font-mono font-semibold">{i.invoice_no}</span> · {i.invoice_date} ·{" "}
              {i.party_name}
            </span>
            <span className="flex items-center gap-2">
              <span className="tnum">{rupees(i.total_paise)}</span>
              <Badge variant={i.status === "cancelled" ? "danger" : "muted"}>{i.status}</Badge>
              <Button size="sm" variant="outline" onClick={() => reprint.mutate(i.id)}>
                Reprint
              </Button>
              {i.status !== "cancelled" && (
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => {
                    const reason = window.prompt(`Reason to cancel ${i.invoice_no}?`);
                    if (reason?.trim()) cancel.mutate({ id: i.id, reason: reason.trim() });
                  }}
                >
                  Cancel
                </Button>
              )}
            </span>
          </li>
        ))}
        {list.data?.invoices.length === 0 && (
          <li className="px-5 py-3 text-sm text-muted-foreground">No invoices yet.</li>
        )}
      </ul>
      {toIssue && (
        <ActionDialog
          open
          onOpenChange={(open) => !open && setToIssue(null)}
          {...issueConfirmCopy(toIssue.kind, toIssue.trips.length, rupees(toIssue.total_paise))}
          onConfirm={() => issue.mutateAsync(toIssue)}
        />
      )}
    </Section>
  );
}

// ------------------------------------------------------------------ cash book & ledger

interface Cashbook {
  opening_paise: number;
  cash_in_paise: number;
  cash_out_paise: number;
  cash_in_hand_paise: number;
  closed: boolean;
}
interface LedgerRow {
  business_date?: string;
  source_type?: string;
  debit_paise?: number;
  credit_paise?: number;
  balance_paise?: number;
}

function CashBook({
  accountId,
  plantId,
  customers,
}: {
  accountId: string;
  plantId: string;
  customers: Party[];
}) {
  const qc = useQueryClient();
  const toast = useToast();
  const [date, setDate] = useState(today());
  const book = useQuery({
    queryKey: ["ws-cashbook", accountId, plantId, date],
    queryFn: () => sa<Cashbook>("GET", `${ws(accountId)}/cashbook?plant=${plantId}&date=${date}`),
  });
  const [e, setE] = useState({ category: "", amount: "" });
  const addExpense = useMutation({
    mutationFn: () =>
      sa("POST", `${ws(accountId)}/ops`, {
        ops: [
          {
            entity: "expenses",
            payload: {
              plant_id: plantId,
              category: e.category,
              method: "cash",
              amount_paise: Math.round(Number(e.amount) * 100),
              device_at: new Date().toISOString(),
            },
          },
        ],
      }),
    onSuccess: () => {
      toast.show("Expense recorded");
      setE({ category: "", amount: "" });
      qc.invalidateQueries({ queryKey: ["ws-cashbook", accountId] });
    },
  });
  const [partyId, setPartyId] = useState("");
  const ledger = useQuery({
    queryKey: ["ledger", accountId, plantId, partyId],
    enabled: Boolean(partyId),
    queryFn: () =>
      sa<{ rows?: LedgerRow[]; entries?: LedgerRow[]; closing_paise?: number }>(
        "GET",
        `${ws(accountId)}/parties/${partyId}/ledger?plant=${plantId}`,
      ),
  });
  const rows = ledger.data?.rows ?? ledger.data?.entries ?? [];
  return (
    <Section title="Cash book and ledger">
      <div className="grid gap-4 p-5">
        <div className="flex flex-wrap items-end gap-3">
          <Field label="Day" htmlFor="cb-date">
            <Input id="cb-date" type="date" value={date} onChange={(ev) => setDate(ev.target.value)} />
          </Field>
          {book.data && (
            <p className="tnum text-sm">
              Opening {rupees(book.data.opening_paise)} · in {rupees(book.data.cash_in_paise)} · out{" "}
              {rupees(book.data.cash_out_paise)} ·{" "}
              <span className="font-semibold">cash in hand {rupees(book.data.cash_in_hand_paise)}</span>{" "}
              {book.data.closed && <Badge variant="muted">Day closed</Badge>}
            </p>
          )}
        </div>
        <form
          className="flex flex-wrap items-end gap-3"
          onSubmit={(ev) => {
            ev.preventDefault();
            addExpense.mutate();
          }}
        >
          <Field label="Cash expense" htmlFor="ex-cat">
            <Input
              id="ex-cat"
              required
              placeholder="e.g. diesel"
              value={e.category}
              onChange={(ev) => setE({ ...e, category: ev.target.value })}
            />
          </Field>
          <Field label="Amount (₹)" htmlFor="ex-amt">
            <Input
              id="ex-amt"
              required
              type="number"
              min={1}
              step="0.01"
              value={e.amount}
              onChange={(ev) => setE({ ...e, amount: ev.target.value })}
            />
          </Field>
          <Button type="submit" variant="outline" disabled={addExpense.isPending}>
            Add expense
          </Button>
        </form>
        <ErrorLine error={book.error ?? addExpense.error ?? ledger.error} />
        <Field label="Customer ledger" htmlFor="lg-party">
          <select
            id="lg-party"
            className={selectClass}
            value={partyId}
            onChange={(ev) => setPartyId(ev.target.value)}
          >
            <option value="">Choose a customer</option>
            {customers.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        </Field>
        {partyId && (
          <ul className="divide-y rounded-xl border text-sm">
            {rows.map((r, i) => (
              // biome-ignore lint/suspicious/noArrayIndexKey: ledger rows have no id; the list is static per fetch
              <li key={`${r.business_date}-${i}`} className="flex flex-wrap justify-between gap-2 px-4 py-2">
                <span>
                  {r.business_date} · {r.source_type}
                </span>
                <span className="tnum">
                  Dr {rupees(r.debit_paise)} · Cr {rupees(r.credit_paise)} · bal {rupees(r.balance_paise)}
                </span>
              </li>
            ))}
            {rows.length === 0 && <li className="px-4 py-2 text-muted-foreground">No postings.</li>}
          </ul>
        )}
      </div>
    </Section>
  );
}
