import { CodeDialog, ErrorLine, Section } from "@admin/components/common.tsx";
import { type CompanyDetail, type Role, sa } from "@admin/lib/api.ts";
import { ROLE_LABEL, selectClass } from "@admin/lib/labels.ts";
import { can } from "@admin/lib/session.tsx";
import { TeamStep } from "@admin/screens/onboarding.tsx";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Badge } from "@/components/ui/badge.tsx";
import { Button } from "@/components/ui/button.tsx";
import { Input } from "@/components/ui/input.tsx";
import { useToast } from "@/components/ui/toast.tsx";

interface Member {
  id: string;
  name: string;
  phone: string | null;
  role: "owner" | "partner" | "operator" | "accountant";
  plant_ids: string[];
  hide_money: boolean;
  history_days: number | null;
  active: boolean;
}

export function TeamTab({ data, role }: { data: CompanyDetail; role: Role | undefined }) {
  const { account, plants, members } = data;
  return (
    <>
      <TeamStep account={account} plants={plants} members={members} canEdit={can(role, "onboarding")} />
      <TeamEditor accountId={account.id} plants={plants} />
    </>
  );
}

/** Role, plant scope, Hide Money, history window and deactivation: Phase 1's member service. */
function TeamEditor({ accountId, plants }: { accountId: string; plants: CompanyDetail["plants"] }) {
  const members = useQuery({
    queryKey: ["ws-members", accountId],
    queryFn: () => sa<{ members: Member[] }>("GET", `/accounts/${accountId}/workspace/members`),
  });
  return (
    <Section title="Team access">
      <ErrorLine error={members.error} />
      <ul className="divide-y">
        {members.data?.members.map((m) => (
          <MemberRow key={m.id} accountId={accountId} plants={plants} member={m} />
        ))}
      </ul>
    </Section>
  );
}

const EDITABLE = ["partner", "operator", "accountant"] as const;

function MemberRow({
  accountId,
  plants,
  member,
}: {
  accountId: string;
  plants: CompanyDetail["plants"];
  member: Member;
}) {
  const qc = useQueryClient();
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const [f, setF] = useState(member);
  const [stepUp, setStepUp] = useState<null | "role" | "deactivate">(null);
  const path = `/accounts/${accountId}/workspace/members/${member.id}`;
  const save = useMutation({
    mutationFn: (v: { body: Record<string, unknown>; code?: string }) =>
      sa("PUT", path, v.body, v.code ? { "x-totp-code": v.code } : {}),
    onSuccess: () => {
      toast.show("Team member updated");
      qc.invalidateQueries({ queryKey: ["ws-members", accountId] });
      qc.invalidateQueries({ queryKey: ["account", accountId] });
    },
  });
  const body = () => ({
    role: f.role,
    plant_ids: f.plant_ids,
    hide_money: f.hide_money,
    history_days: f.history_days,
    active: f.active,
  });
  const needsCode = f.role !== member.role || (member.active && !f.active);
  const isOwner = member.role === "owner";
  return (
    <li className="grid gap-3 px-5 py-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span>
          <span className="font-semibold">{member.name}</span>{" "}
          <span className="tnum text-muted-foreground">{member.phone}</span>
        </span>
        <span className="flex items-center gap-2">
          {!member.active && <Badge variant="danger">Deactivated</Badge>}
          {member.hide_money && <Badge variant="warning">Hide Money</Badge>}
          <Badge variant="muted">{ROLE_LABEL[member.role]}</Badge>
          {!isOwner && (
            <Button size="sm" variant="outline" onClick={() => setOpen((o) => !o)}>
              {open ? "Close" : "Edit"}
            </Button>
          )}
        </span>
      </div>
      {open && (
        <form
          className="grid gap-3 rounded-xl bg-surface p-4 md:grid-cols-2"
          onSubmit={(e) => {
            e.preventDefault();
            if (needsCode) setStepUp(f.role !== member.role ? "role" : "deactivate");
            else save.mutate({ body: body() });
          }}
        >
          <label className="grid gap-1 text-sm font-semibold">
            Role
            <select
              className={selectClass}
              value={f.role}
              onChange={(e) => setF({ ...f, role: e.target.value as Member["role"] })}
            >
              {EDITABLE.map((r) => (
                <option key={r} value={r}>
                  {ROLE_LABEL[r]}
                </option>
              ))}
            </select>
          </label>
          <div className="grid gap-1 text-sm font-semibold">
            <label htmlFor="history-days">History window (days, empty = all)</label>
            <Input
              id="history-days"
              type="number"
              min={1}
              max={365}
              value={f.history_days ?? ""}
              onChange={(e) => setF({ ...f, history_days: e.target.value ? Number(e.target.value) : null })}
            />
          </div>
          <fieldset className="md:col-span-2">
            <legend className="mb-1 text-sm font-semibold">Plants</legend>
            <div className="flex flex-wrap gap-4">
              {plants.map((p) => (
                <label key={p.id} className="flex items-center gap-2 text-sm">
                  <input
                    type="checkbox"
                    checked={f.plant_ids.includes(p.id)}
                    onChange={(e) =>
                      setF({
                        ...f,
                        plant_ids: e.target.checked
                          ? [...f.plant_ids, p.id]
                          : f.plant_ids.filter((i) => i !== p.id),
                      })
                    }
                  />
                  {p.code}
                </label>
              ))}
            </div>
          </fieldset>
          <label className="flex items-center gap-2 text-sm font-semibold">
            <input
              type="checkbox"
              checked={f.hide_money}
              onChange={(e) => setF({ ...f, hide_money: e.target.checked })}
            />
            Hide Money
          </label>
          <label className="flex items-center gap-2 text-sm font-semibold">
            <input
              type="checkbox"
              checked={f.active}
              onChange={(e) => setF({ ...f, active: e.target.checked })}
            />
            Active login
          </label>
          <ErrorLine error={save.error} />
          <div className="flex justify-end md:col-span-2">
            <Button type="submit" disabled={save.isPending || f.plant_ids.length === 0}>
              Save member
            </Button>
          </div>
        </form>
      )}
      <CodeDialog
        open={stepUp !== null}
        onOpenChange={(o) => !o && setStepUp(null)}
        title={stepUp === "role" ? "Change this role?" : "Deactivate this login?"}
        description="This needs a fresh authenticator code."
        onConfirm={(code) => save.mutateAsync({ body: body(), code })}
      />
    </li>
  );
}
