import { CodeDialog } from "@admin/components/common.tsx";
import { errorMessage, type Role, sa } from "@admin/lib/api.ts";
import { selectClass } from "@admin/lib/labels.ts";
import type { TeamMember } from "@admin/lib/ops.ts";
import { PlusIcon, UsersIcon } from "@phosphor-icons/react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { type FormEvent, useState } from "react";
import { Badge } from "@/components/ui/badge.tsx";
import { Button } from "@/components/ui/button.tsx";
import { Card } from "@/components/ui/card.tsx";
import { Field } from "@/components/ui/controls.tsx";
import { type Column, DataTable } from "@/components/ui/data-table.tsx";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog.tsx";
import { EmptyState } from "@/components/ui/empty-state.tsx";
import { Input } from "@/components/ui/input.tsx";
import { Page, PageHeader } from "@/components/ui/page-header.tsx";
import { useToast } from "@/components/ui/toast.tsx";

const ROLES: Role[] = ["owner", "onboarding", "support", "billing"];

interface Created {
  admin: TeamMember;
  otpauth: string;
  password: string | null;
}

/** Outgrid staff (owner only): add engineers, change roles, deactivate. Every change needs a fresh code. */
export function TeamScreen() {
  const qc = useQueryClient();
  const toast = useToast();
  const team = useQuery({
    queryKey: ["team", "all"],
    queryFn: () => sa<{ team: TeamMember[] }>("GET", "/team?include_inactive=true"),
  });
  const [adding, setAdding] = useState(false);
  const [change, setChange] = useState<{
    member: TeamMember;
    patch: Partial<{ role: Role; is_active: boolean }>;
  } | null>(null);
  const [created, setCreated] = useState<Created | null>(null);
  const refresh = () => {
    qc.invalidateQueries({ queryKey: ["team"] });
  };
  const columns: Column<TeamMember>[] = [
    { key: "name", header: "Name", cell: (m) => <span className="font-semibold">{m.name}</span> },
    { key: "email", header: "Email", cell: (m) => m.email },
    {
      key: "role",
      header: "Role",
      cell: (m) => (
        <select
          aria-label={`Role for ${m.name}`}
          className={`${selectClass} h-9 w-40`}
          value={m.role}
          onChange={(e) => setChange({ member: m, patch: { role: e.target.value as Role } })}
        >
          {ROLES.map((r) => (
            <option key={r} value={r}>
              {r}
            </option>
          ))}
        </select>
      ),
    },
    {
      key: "state",
      header: "Status",
      cell: (m) => (
        <Badge variant={m.is_active ? "success" : "muted"}>{m.is_active ? "active" : "inactive"}</Badge>
      ),
    },
    {
      key: "login",
      header: "Last sign-in",
      cell: (m) => (m.last_login_at ? new Date(m.last_login_at).toLocaleString("en-IN") : "never"),
    },
    {
      key: "act",
      header: "",
      cell: (m) => (
        <Button
          size="sm"
          variant="outline"
          onClick={() => setChange({ member: m, patch: { is_active: !m.is_active } })}
        >
          {m.is_active ? "Deactivate" : "Reactivate"}
        </Button>
      ),
    },
  ];
  return (
    <Page>
      <PageHeader
        title="Team"
        sub="Outgrid staff who can sign in to this console"
        actions={
          <Button onClick={() => setAdding(true)}>
            <PlusIcon weight="bold" /> Add engineer
          </Button>
        }
      />
      <Card>
        {team.error ? (
          <p className="p-5 text-danger-strong">{errorMessage(team.error)}</p>
        ) : (
          <DataTable
            columns={columns}
            rows={team.data?.team ?? []}
            rowKey={(m) => m.id}
            loading={team.isPending}
            empty={<EmptyState icon={UsersIcon} title="No staff yet" />}
          />
        )}
      </Card>
      <AddDialog
        open={adding}
        onOpenChange={setAdding}
        onCreated={(c) => {
          setCreated(c);
          refresh();
        }}
      />
      <CodeDialog
        open={change !== null}
        onOpenChange={(o) => !o && setChange(null)}
        title={`Update ${change?.member.name ?? ""}?`}
        description={
          change?.patch.role
            ? `Change the role to ${change.patch.role}. This needs a fresh authenticator code.`
            : `${change?.patch.is_active ? "Reactivate" : "Deactivate"} this admin. Deactivating signs them out at once. This needs a fresh authenticator code.`
        }
        onConfirm={async (code) => {
          await sa("PATCH", `/team/${change?.member.id}`, change?.patch, { "x-totp-code": code });
          toast.show("Team updated");
          refresh();
        }}
      />
      <Dialog open={created !== null} onOpenChange={(o) => !o && setCreated(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Credentials for {created?.admin.name}</DialogTitle>
            <DialogDescription>
              Shown once. Share them securely; they cannot be viewed again.
            </DialogDescription>
          </DialogHeader>
          <dl className="grid gap-2 text-sm">
            <div>
              <dt className="font-semibold">Email</dt>
              <dd>{created?.admin.email}</dd>
            </div>
            {created?.password && (
              <div>
                <dt className="font-semibold">Password</dt>
                <dd className="font-mono" data-testid="new-admin-password">
                  {created.password}
                </dd>
              </div>
            )}
            <div>
              <dt className="font-semibold">Authenticator link</dt>
              <dd className="break-all font-mono text-xs">{created?.otpauth}</dd>
            </div>
          </dl>
          <DialogFooter>
            <Button onClick={() => setCreated(null)}>Done</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </Page>
  );
}

function AddDialog({
  open,
  onOpenChange,
  onCreated,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  onCreated: (c: Created) => void;
}) {
  const [form, setForm] = useState({ name: "", email: "", role: "support" as Role });
  const [confirm, setConfirm] = useState(false);
  const submit = (e: FormEvent) => {
    e.preventDefault();
    setConfirm(true);
  };
  return (
    <>
      <Dialog open={open} onOpenChange={onOpenChange}>
        <DialogContent>
          <form onSubmit={submit} className="flex flex-col gap-4">
            <DialogHeader>
              <DialogTitle>Add engineer</DialogTitle>
              <DialogDescription>
                A password is generated and shown once, with the authenticator link.
              </DialogDescription>
            </DialogHeader>
            <Field label="Name" htmlFor="t-name">
              <Input
                id="t-name"
                required
                value={form.name}
                onChange={(e) => setForm({ ...form, name: e.target.value })}
              />
            </Field>
            <Field label="Email" htmlFor="t-email">
              <Input
                id="t-email"
                type="email"
                required
                value={form.email}
                onChange={(e) => setForm({ ...form, email: e.target.value })}
              />
            </Field>
            <Field label="Role" htmlFor="t-role">
              <select
                id="t-role"
                className={selectClass}
                value={form.role}
                onChange={(e) => setForm({ ...form, role: e.target.value as Role })}
              >
                {ROLES.map((r) => (
                  <option key={r} value={r}>
                    {r}
                  </option>
                ))}
              </select>
            </Field>
            <DialogFooter>
              <Button type="submit">Continue</Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
      <CodeDialog
        open={confirm}
        onOpenChange={setConfirm}
        title="Create this admin?"
        description="This needs a fresh authenticator code."
        confirmLabel="Create admin"
        onConfirm={async (code) => {
          const c = await sa<Created>("POST", "/team", form, { "x-totp-code": code });
          setForm({ name: "", email: "", role: "support" });
          onOpenChange(false);
          onCreated(c);
        }}
      />
    </>
  );
}
