import { ErrorLine, Section } from "@admin/components/common.tsx";
import { type CompanyDetail, type Plant, type Role, sa } from "@admin/lib/api.ts";
import { selectClass } from "@admin/lib/labels.ts";
import { can } from "@admin/lib/session.tsx";
import { PlantsStep } from "@admin/screens/onboarding.tsx";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { type FormEvent, useEffect, useState } from "react";
import { Button } from "@/components/ui/button.tsx";
import { Field } from "@/components/ui/controls.tsx";
import { Input } from "@/components/ui/input.tsx";
import { useToast } from "@/components/ui/toast.tsx";

interface Settings {
  mode: "brass_only" | "weighbridge";
  address: string | null;
  gstin: string | null;
  gst_enabled: boolean;
  royalty_as_bill_line: boolean;
  boulder_intake: boolean;
  boulder_slip_print: boolean;
  photo_required: Partial<Record<"trip" | "payment" | "expense" | "boulder", boolean>>;
  day_close_roles: string[];
  challan_lang: "mr" | "hi" | "en";
}

const CLOSERS = ["owner", "partner", "accountant", "operator"] as const;
const PHOTOS = ["trip", "payment", "expense", "boulder"] as const;

export function PlantsTab({ data, role }: { data: CompanyDetail; role: Role | undefined }) {
  const { account, plants } = data;
  return (
    <>
      <PlantsStep
        accountId={account.id}
        plants={plants}
        canEdit={can(role, "onboarding") && plants.length < account.max_plants}
      />
      {plants.map((p) => (
        <PlantSettings key={p.id} accountId={account.id} plant={p} />
      ))}
    </>
  );
}

/** GSTIN, supplier address, royalty line, day-close roles, photo rules, language: Phase 1's settings service. */
function PlantSettings({ accountId, plant }: { accountId: string; plant: Plant }) {
  const qc = useQueryClient();
  const toast = useToast();
  const key = ["plant-settings", accountId, plant.id];
  const path = `/accounts/${accountId}/workspace/plants/${plant.id}/settings`;
  const q = useQuery({ queryKey: key, queryFn: () => sa<Settings>("GET", path) });
  const [f, setF] = useState<Settings | null>(null);
  useEffect(() => {
    if (q.data) setF(q.data);
  }, [q.data]);
  const save = useMutation({
    mutationFn: (s: Settings) =>
      sa("PUT", path, {
        ...(s.mode !== q.data?.mode && {
          mode: s.mode,
          ...(s.mode === "brass_only" && { default_unit: "brass" }),
        }),
        gstin: s.gstin || null,
        address: s.address || null,
        gst_enabled: s.gst_enabled,
        royalty_as_bill_line: s.royalty_as_bill_line,
        boulder_intake: s.boulder_intake,
        boulder_slip_print: s.boulder_slip_print,
        photo_required: s.photo_required,
        day_close_roles: s.day_close_roles,
        challan_lang: s.challan_lang,
      }),
    onSuccess: () => {
      toast.show(`${plant.code} settings saved`);
      qc.invalidateQueries({ queryKey: key });
      qc.invalidateQueries({ queryKey: ["account", accountId] });
    },
  });
  if (!f)
    return (
      <Section title={`Plant ${plant.code} · settings`}>
        {q.error ? <ErrorLine error={q.error} /> : null}
      </Section>
    );
  const toggle = (list: string[], v: string) =>
    list.includes(v) ? list.filter((x) => x !== v) : [...list, v];
  const submit = (e: FormEvent) => {
    e.preventDefault();
    save.mutate(f);
  };
  return (
    <Section title={`Plant ${plant.code} · ${plant.name}`}>
      <form onSubmit={submit} className="grid gap-4 p-5 md:grid-cols-2">
        <Field label="Trip entry" htmlFor={`mode-${plant.id}`}>
          <select
            id={`mode-${plant.id}`}
            className={selectClass}
            value={f.mode}
            onChange={(e) => setF({ ...f, mode: e.target.value as Settings["mode"] })}
          >
            <option value="brass_only">Brass quantity</option>
            <option value="weighbridge">Weighbridge</option>
          </select>
        </Field>
        <Field label="Supplier GSTIN" htmlFor={`g-${plant.id}`}>
          <Input
            id={`g-${plant.id}`}
            maxLength={15}
            value={f.gstin ?? ""}
            onChange={(e) => setF({ ...f, gstin: e.target.value.toUpperCase() })}
            className="font-mono"
          />
        </Field>
        <Field label="Challan language" htmlFor={`l-${plant.id}`}>
          <select
            id={`l-${plant.id}`}
            className={selectClass}
            value={f.challan_lang}
            onChange={(e) => setF({ ...f, challan_lang: e.target.value as Settings["challan_lang"] })}
          >
            <option value="mr">Marathi</option>
            <option value="hi">Hindi</option>
            <option value="en">English</option>
          </select>
        </Field>
        <div className="md:col-span-2">
          <Field label="Supplier address" htmlFor={`a-${plant.id}`}>
            <Input
              id={`a-${plant.id}`}
              value={f.address ?? ""}
              onChange={(e) => setF({ ...f, address: e.target.value })}
            />
          </Field>
        </div>
        <label className="flex items-center gap-2 text-sm font-semibold">
          <input
            type="checkbox"
            checked={f.gst_enabled}
            onChange={(e) => setF({ ...f, gst_enabled: e.target.checked })}
          />
          GST invoices
        </label>
        <label className="flex items-center gap-2 text-sm font-semibold">
          <input
            type="checkbox"
            checked={f.royalty_as_bill_line}
            onChange={(e) => setF({ ...f, royalty_as_bill_line: e.target.checked })}
          />
          Royalty as a bill line
        </label>
        <label className="flex items-center gap-2 text-sm font-semibold">
          <input
            type="checkbox"
            checked={f.boulder_intake}
            onChange={(e) => setF({ ...f, boulder_intake: e.target.checked })}
          />
          Boulder intake
        </label>
        <label className="flex items-center gap-2 text-sm font-semibold">
          <input
            type="checkbox"
            checked={f.boulder_slip_print}
            onChange={(e) => setF({ ...f, boulder_slip_print: e.target.checked })}
          />
          Numbered boulder inward slip
        </label>
        <fieldset>
          <legend className="mb-1.5 text-sm font-semibold">Roles that close the day</legend>
          <div className="flex flex-wrap gap-4">
            {CLOSERS.map((r) => (
              <label key={r} className="flex items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  checked={f.day_close_roles.includes(r)}
                  onChange={() => setF({ ...f, day_close_roles: toggle(f.day_close_roles, r) })}
                />
                {r}
              </label>
            ))}
          </div>
        </fieldset>
        <fieldset>
          <legend className="mb-1.5 text-sm font-semibold">Photo required for</legend>
          <div className="flex flex-wrap gap-4">
            {PHOTOS.map((k) => (
              <label key={k} className="flex items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  checked={f.photo_required[k] === true}
                  onChange={(e) =>
                    setF({ ...f, photo_required: { ...f.photo_required, [k]: e.target.checked } })
                  }
                />
                {k}
              </label>
            ))}
          </div>
        </fieldset>
        <ErrorLine error={save.error} />
        <div className="flex justify-end md:col-span-2">
          <Button type="submit" disabled={save.isPending || f.day_close_roles.length === 0}>
            Save settings
          </Button>
        </div>
      </form>
    </Section>
  );
}
