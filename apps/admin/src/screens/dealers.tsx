import { type Dealer, errorMessage, sa } from "@admin/lib/api.ts";
import { can, useAdmin } from "@admin/lib/session.tsx";
import { HandshakeIcon, PlusIcon } from "@phosphor-icons/react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { type FormEvent, useState } from "react";
import { Badge } from "@/components/ui/badge.tsx";
import { Button } from "@/components/ui/button.tsx";
import { Card } from "@/components/ui/card.tsx";
import { Field } from "@/components/ui/controls.tsx";
import { type Column, DataTable } from "@/components/ui/data-table.tsx";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog.tsx";
import { EmptyState } from "@/components/ui/empty-state.tsx";
import { Input } from "@/components/ui/input.tsx";
import { Page, PageHeader } from "@/components/ui/page-header.tsx";
import { useToast } from "@/components/ui/toast.tsx";

interface DealerRow extends Dealer {
  referred: { total: number; active: number; trial: number; suspended: number };
  company_codes: string[];
}

export function DealersScreen() {
  const role = useAdmin().data?.role;
  const list = useQuery({
    queryKey: ["dealers"],
    queryFn: () => sa<{ dealers: DealerRow[] }>("GET", "/dealers"),
  });
  const [open, setOpen] = useState(false);
  const columns: Column<DealerRow>[] = [
    { key: "name", header: "Dealer", cell: (d) => <span className="font-semibold">{d.name}</span> },
    { key: "region", header: "Region", cell: (d) => d.region ?? "—" },
    { key: "phone", header: "Phone", cell: (d) => <span className="tnum">{d.phone ?? "—"}</span> },
    {
      key: "referred",
      header: "Referred companies",
      cell: (d) => (
        <span className="tnum flex flex-wrap gap-1.5">
          <Badge variant="success">{d.referred.active} active</Badge>
          <Badge variant="info">{d.referred.trial} trial</Badge>
          <Badge variant={d.referred.suspended > 0 ? "danger" : "muted"}>
            {d.referred.suspended} suspended
          </Badge>
        </span>
      ),
    },
    {
      key: "codes",
      header: "Company codes",
      cell: (d) => (
        <span className="font-mono text-sm">{d.company_codes.length ? d.company_codes.join(", ") : "—"}</span>
      ),
    },
    { key: "notes", header: "Commission notes", cell: (d) => d.commission_notes ?? "—" },
  ];
  return (
    <Page>
      <PageHeader
        title="Dealers"
        sub="Who referred each company"
        actions={
          can(role, "billing") && (
            <Button onClick={() => setOpen(true)}>
              <PlusIcon weight="bold" /> New dealer
            </Button>
          )
        }
      />
      <Card>
        {list.error ? (
          <p className="p-5 text-danger-strong">{errorMessage(list.error)}</p>
        ) : (
          <DataTable
            columns={columns}
            rows={list.data?.dealers ?? []}
            rowKey={(d) => d.id}
            loading={list.isPending}
            empty={<EmptyState icon={HandshakeIcon} title="No dealers yet" />}
          />
        )}
      </Card>
      <NewDealerDialog open={open} onOpenChange={setOpen} />
    </Page>
  );
}

function NewDealerDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (o: boolean) => void }) {
  const qc = useQueryClient();
  const toast = useToast();
  const [form, setForm] = useState({ name: "", region: "", phone: "", commission_notes: "" });
  const save = useMutation({
    mutationFn: () =>
      sa<Dealer>("POST", "/dealers", {
        name: form.name,
        ...(form.region && { region: form.region }),
        ...(form.phone && { phone: form.phone }),
        ...(form.commission_notes && { commission_notes: form.commission_notes }),
      }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["dealers"] });
      toast.show("Dealer added");
      setForm({ name: "", region: "", phone: "", commission_notes: "" });
      onOpenChange(false);
    },
  });
  const set = (k: keyof typeof form) => (e: { target: { value: string } }) =>
    setForm((f) => ({ ...f, [k]: e.target.value }));
  const submit = (e: FormEvent) => {
    e.preventDefault();
    save.mutate();
  };
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <form onSubmit={submit} className="flex flex-col gap-4">
          <DialogHeader>
            <DialogTitle>New dealer</DialogTitle>
          </DialogHeader>
          <Field label="Name" htmlFor="d-name">
            <Input id="d-name" required value={form.name} onChange={set("name")} />
          </Field>
          <Field label="Region" htmlFor="d-region">
            <Input id="d-region" value={form.region} onChange={set("region")} />
          </Field>
          <Field label="Phone" htmlFor="d-phone" hint="+91 and 10 digits">
            <Input
              id="d-phone"
              inputMode="tel"
              pattern="\+91\d{10}"
              value={form.phone}
              onChange={set("phone")}
            />
          </Field>
          <Field label="Commission notes" htmlFor="d-notes">
            <Input id="d-notes" value={form.commission_notes} onChange={set("commission_notes")} />
          </Field>
          {save.error && <p className="text-sm text-danger-strong">{errorMessage(save.error)}</p>}
          <DialogFooter>
            <Button type="submit" disabled={save.isPending}>
              Save dealer
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
