import { ActionDialog, CodeDialog, ErrorLine, Section } from "@admin/components/common.tsx";
import { type CompanyDetail, type Credentials, type Role, sa } from "@admin/lib/api.ts";
import { ROLE_LABEL, selectClass } from "@admin/lib/labels.ts";
import { can } from "@admin/lib/session.tsx";
import { CredentialsDrawer, TeamStep } from "@admin/screens/onboarding.tsx";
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
      <TeamEditor
        summaries={members}
        accountId={account.id}
        company={account.company_code}
        live={account.onboarding_stage === "live"}
        role={role}
        plants={plants}
      />
    </>
  );
}

/** Role, plant scope, Hide Money, history window and deactivation: Phase 1's member service. */
function TeamEditor({
  summaries,
  accountId,
  company,
  live,
  role,
  plants,
}: {
  summaries: CompanyDetail["members"];
  accountId: string;
  company: string;
  live: boolean;
  role: Role | undefined;
  plants: CompanyDetail["plants"];
}) {
  const [handover, setHandover] = useState<{ name: string; credentials: Credentials } | null>(null);
  const members = useQuery({
    queryKey: ["ws-members", accountId],
    queryFn: () => sa<{ members: Member[] }>("GET", `/accounts/${accountId}/workspace/members`),
  });
  return (
    <Section title="Team access">
      <ErrorLine error={members.error} />
      <ul className="divide-y">
        {members.data?.members.map((m) => (
          <MemberRow
            key={m.id}
            accountId={accountId}
            plants={plants}
            mustChange={summaries.some((item) => item.user_id === m.id && item.must_change_password)}
            member={m}
            recovery={{ company, role, live, onPassword: setHandover }}
          />
        ))}
      </ul>
      <CredentialsDrawer handover={handover} onClose={() => setHandover(null)} />
    </Section>
  );
}

const EDITABLE = ["partner", "operator", "accountant"] as const;

function MemberRow({
  mustChange,
  accountId,
  plants,
  member,
  recovery,
}: {
  accountId: string;
  plants: CompanyDetail["plants"];
  member: Member;
  mustChange: boolean;
  recovery: {
    company: string;
    role: Role | undefined;
    live: boolean;
    onPassword: (h: { name: string; credentials: Credentials }) => void;
  };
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
      setOpen(false);
      toast.show("Team member updated");
      qc.invalidateQueries({ queryKey: ["ws-members", accountId] });
      qc.invalidateQueries({ queryKey: ["account", accountId] });
    },
  });
  const body = () => ({
    ...(f.name !== member.name && { name: f.name }),
    ...(f.role !== member.role && { role: f.role }),
    ...(f.plant_ids !== member.plant_ids && { plant_ids: f.plant_ids }),
    ...(f.hide_money !== member.hide_money && { hide_money: f.hide_money }),
    ...(f.history_days !== member.history_days && { history_days: f.history_days }),
    ...(f.active !== member.active && { active: f.active }),
  });
  const needsCode = f.role !== member.role || (member.active && !f.active);
  const isOwner = member.role === "owner";
  const [reset, setReset] = useState(false);
  const [reset2fa, setReset2fa] = useState(false);
  // support never resets the Company Admin; onboarding stops at go-live; the server decides too
  const canReset =
    can(recovery.role) ||
    (recovery.role === "support" && !isOwner) ||
    (recovery.role === "onboarding" && !recovery.live);
  return (
    <li className="grid gap-3 px-5 py-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span>
          <span className="font-semibold">{member.name}</span>{" "}
          <span className="tnum text-muted-foreground">{member.phone}</span>
        </span>
        <span className="flex flex-wrap items-center gap-2">
          {mustChange && <Badge variant="warning">Must change password</Badge>}
          {!member.active && <Badge variant="danger">Deactivated</Badge>}
          {member.hide_money && <Badge variant="warning">Hide Money</Badge>}
          <Badge variant="muted">{ROLE_LABEL[member.role]}</Badge>
          {!isOwner && (
            <Button
              size="sm"
              variant="outline"
              disabled={save.isPending}
              onClick={() => {
                setF(member);
                save.reset();
                setOpen(!open);
              }}
            >
              {open ? "Close" : "Edit"}
            </Button>
          )}
          {canReset && (
            <Button size="sm" variant="outline" onClick={() => setReset(true)}>
              Reset password
            </Button>
          )}
          {isOwner && can(recovery.role) && (
            <Button size="sm" variant="outline" onClick={() => setReset2fa(true)}>
              Reset 2FA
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
          <label className="grid gap-1 text-sm font-semibold" htmlFor={`name-${member.id}`}>
            Member name
            <Input
              id={`name-${member.id}`}
              required
              maxLength={80}
              value={f.name}
              onChange={(e) => setF({ ...f, name: e.target.value })}
            />
          </label>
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
            <label htmlFor={`history-${member.id}`}>History window (days, empty = all)</label>
            <Input
              id={`history-${member.id}`}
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
            <Button
              type="submit"
              disabled={
                save.isPending || !f.name.trim() || f.plant_ids.length === 0 || !Object.keys(body()).length
              }
            >
              Save member
            </Button>
          </div>
        </form>
      )}
      <ActionDialog
        open={reset}
        onOpenChange={setReset}
        title={`Reset ${member.name}'s password?`}
        description={
          isOwner
            ? "A new password is generated, every session is signed out, and the Company Admin must change it at the next login. This needs a fresh authenticator code."
            : "A new password is generated and every session is signed out. You will see it once."
        }
        confirmLabel="Reset password"
        reason={{ label: "Reason (optional)", required: false }}
        needsCode={isOwner}
        onConfirm={async ({ reason, code }) => {
          const r = await sa<{ password: string }>(
            "POST",
            `/accounts/${accountId}/members/${member.id}/reset-password`,
            reason ? { reason_note: reason } : {},
            code ? { "x-totp-code": code } : {},
          );
          qc.invalidateQueries({ queryKey: ["account", accountId] });
          recovery.onPassword({
            name: member.name,
            credentials: { company_code: recovery.company, login: member.phone ?? "", password: r.password },
          });
        }}
      />
      <Reset2faDialog open={reset2fa} onOpenChange={setReset2fa} accountId={accountId} name={member.name} />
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

const VERIFY = [
  { value: "owner_callback", label: "Called the Company Admin back on the number registered with Outgrid" },
  { value: "signed_letterhead", label: "Received a request signed on the company letterhead" },
  { value: "dealer_confirmed", label: "The dealer confirmed the person in writing" },
] as const;

/**
 * Scenario 64: the Company Admin lost the password and the authenticator. Identity is checked
 * first; then the authenticator and backup codes are removed and every session is signed out.
 */
function Reset2faDialog({
  open,
  onOpenChange,
  accountId,
  name,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  accountId: string;
  name: string;
}) {
  const toast = useToast();
  const qc = useQueryClient();
  const [method, setMethod] = useState<(typeof VERIFY)[number]["value"] | "">("");
  const [checked, setChecked] = useState(false);
  return (
    <ActionDialog
      open={open}
      onOpenChange={(o) => {
        if (!o) {
          setMethod("");
          setChecked(false);
        }
        onOpenChange(o);
      }}
      title={`Reset two-factor for ${name}?`}
      description="Removes the authenticator and backup codes and signs the Company Admin out everywhere. They enrol a new authenticator before the next sensitive action."
      confirmLabel="Reset 2FA"
      destructive
      reason={{ label: "Reason and what you verified", required: true }}
      needsCode
      canSubmit={method !== "" && checked}
      onConfirm={async ({ reason, code }) => {
        await sa(
          "POST",
          `/accounts/${accountId}/owner/reset-2fa`,
          { verification_method: method, reason_note: reason },
          { "x-totp-code": code },
        );
        toast.show("Two-factor reset; the Company Admin is signed out");
        qc.invalidateQueries({ queryKey: ["ws-members", accountId] });
      }}
    >
      <fieldset className="grid gap-2">
        <legend className="mb-1 text-sm font-semibold">How was the person verified?</legend>
        {VERIFY.map((v) => (
          <label key={v.value} className="flex items-start gap-2 text-sm">
            <input
              type="radio"
              name="verification"
              checked={method === v.value}
              onChange={() => setMethod(v.value)}
            />
            {v.label}
          </label>
        ))}
      </fieldset>
      <label className="flex items-start gap-2 text-sm font-semibold">
        <input type="checkbox" checked={checked} onChange={(e) => setChecked(e.target.checked)} />
        They could not use a backup code, and this is recorded in the audit log.
      </label>
    </ActionDialog>
  );
}
