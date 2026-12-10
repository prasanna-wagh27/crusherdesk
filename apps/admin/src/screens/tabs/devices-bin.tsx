import { ActionDialog, CodeDialog, ErrorLine, rupees, Section } from "@admin/components/common.tsx";
import { type CompanyDetail, type Role, sa } from "@admin/lib/api.ts";
import { can } from "@admin/lib/session.tsx";
import type { DeviceRow } from "@admin/screens/tabs/overview.tsx";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Badge } from "@/components/ui/badge.tsx";
import { Button } from "@/components/ui/button.tsx";
import { useToast } from "@/components/ui/toast.tsx";

interface BinItem {
  entity: string;
  id: string;
  plantId: string | null;
  deletedAt: string;
  ref: string | null;
  amountPaise: number | null;
  purgeable: boolean;
}

export function DevicesBinTab({ data, role }: { data: CompanyDetail; role: Role | undefined }) {
  const id = data.account.id;
  return (
    <>
      <Devices accountId={id} canRevoke={can(role, "support")} />
      <RecycleBin accountId={id} canPurge={can(role) /* owner only */} />
    </>
  );
}

function Devices({ accountId, canRevoke }: { accountId: string; canRevoke: boolean }) {
  const qc = useQueryClient();
  const toast = useToast();
  const [revoking, setRevoking] = useState<DeviceRow | null>(null);
  const devices = useQuery({
    queryKey: ["devices", accountId],
    queryFn: () => sa<{ devices: DeviceRow[] }>("GET", `/accounts/${accountId}/workspace/devices`),
  });
  return (
    <Section title="Devices">
      <ErrorLine error={devices.error} />
      <ul className="divide-y">
        {devices.data?.devices.map((d) => (
          <li key={d.id} className="flex flex-wrap items-center justify-between gap-2 px-5 py-3 text-sm">
            <span>
              <span className="font-mono font-bold">{d.code ?? "WEB"}</span> · {d.platform}
              {d.app_version ? ` · v${d.app_version}` : ""}
            </span>
            <span className="tnum text-muted-foreground">
              challan {d.challan_used}/{d.challan_numbers} in {d.challan_blocks} block(s) · last sync{" "}
              {d.last_sync_at ? new Date(d.last_sync_at).toLocaleString("en-IN") : "never"}
            </span>
            <span className="flex items-center gap-2">
              {d.revoked_at ? (
                <Badge variant="danger">Revoked</Badge>
              ) : (
                <Badge variant="success">Active</Badge>
              )}
              {canRevoke && !d.revoked_at && (
                <Button size="sm" variant="outline" onClick={() => setRevoking(d)}>
                  Force revoke
                </Button>
              )}
            </span>
          </li>
        ))}
        {devices.data?.devices.length === 0 && (
          <li className="px-5 py-3 text-sm text-muted-foreground">No devices yet.</li>
        )}
      </ul>
      <ActionDialog
        open={revoking !== null}
        onOpenChange={(o) => !o && setRevoking(null)}
        title={`Revoke device ${revoking?.code ?? "WEB"}?`}
        description="The phone is signed out at its next contact and wipes its local data and files. Unused challan numbers are closed and the device slot is freed."
        confirmLabel="Revoke device"
        destructive
        reason={{ label: "Reason (recorded in the audit log)", required: true }}
        needsCode
        onConfirm={async ({ reason, code }) => {
          await sa(
            "POST",
            `/accounts/${accountId}/devices/${revoking?.id}/revoke`,
            { reason_note: reason },
            { "x-totp-code": code },
          );
          toast.show("Device revoked");
          qc.invalidateQueries({ queryKey: ["devices", accountId] });
        }}
      />
    </Section>
  );
}

function RecycleBin({ accountId, canPurge }: { accountId: string; canPurge: boolean }) {
  const qc = useQueryClient();
  const toast = useToast();
  const [picked, setPicked] = useState<string[]>([]);
  const [purge, setPurge] = useState(false);
  const bin = useQuery({
    queryKey: ["ws-bin", accountId],
    queryFn: () => sa<{ items: BinItem[] }>("GET", `/accounts/${accountId}/workspace/recycle-bin`),
  });
  const done = () => {
    setPicked([]);
    qc.invalidateQueries({ queryKey: ["ws-bin", accountId] });
  };
  const restore = useMutation({
    mutationFn: () => sa("POST", `/accounts/${accountId}/workspace/recycle-bin/restore`, { ids: picked }),
    onSuccess: () => {
      toast.show("Restored");
      done();
    },
  });
  const purgeNow = useMutation({
    mutationFn: (code: string) =>
      sa(
        "POST",
        `/accounts/${accountId}/workspace/recycle-bin/purge`,
        { ids: picked },
        { "x-totp-code": code },
      ),
    onSuccess: () => {
      toast.show("Purged permanently");
      done();
    },
  });
  const items = bin.data?.items ?? [];
  return (
    <Section title="Recycle bin">
      <ErrorLine error={bin.error ?? restore.error} />
      <ul className="divide-y">
        {items.map((i) => (
          <li key={i.id} className="flex flex-wrap items-center justify-between gap-2 px-5 py-2.5 text-sm">
            <label className="flex items-center gap-2">
              <input
                type="checkbox"
                checked={picked.includes(i.id)}
                onChange={(e) =>
                  setPicked((p) => (e.target.checked ? [...p, i.id] : p.filter((x) => x !== i.id)))
                }
              />
              <span className="font-semibold">{i.entity}</span> {i.ref}
            </label>
            <span className="tnum text-muted-foreground">
              {rupees(i.amountPaise)} · deleted {new Date(i.deletedAt).toLocaleDateString("en-IN")}
            </span>
          </li>
        ))}
        {items.length === 0 && <li className="px-5 py-3 text-sm text-muted-foreground">The bin is empty.</li>}
      </ul>
      <div className="flex flex-wrap justify-end gap-2 border-t p-4">
        <Button
          variant="outline"
          disabled={picked.length === 0 || restore.isPending}
          onClick={() => restore.mutate()}
        >
          Restore selected
        </Button>
        {canPurge && (
          <Button variant="destructive" disabled={picked.length === 0} onClick={() => setPurge(true)}>
            Purge permanently
          </Button>
        )}
      </div>
      <CodeDialog
        open={purge}
        onOpenChange={setPurge}
        title="Purge permanently?"
        description="This cannot be undone and removes the records and their files. Enter a fresh authenticator code."
        confirmLabel="Purge"
        onConfirm={(code) => purgeNow.mutateAsync(code)}
      />
    </Section>
  );
}
