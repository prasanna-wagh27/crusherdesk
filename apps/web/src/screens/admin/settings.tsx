import { type ApiClient, ApiError } from "@crusherdesk/api-client";
import { apiQuery, apiQueryKey } from "@crusherdesk/api-client/query";
import { PLANT_ACTIONS, type PlantPermissions, UNIT_CODES } from "@crusherdesk/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Link } from "react-router";
import {
  Button,
  EmptyState,
  KpiCard,
  Page,
  PageHeader,
  StatusBadge,
  TotpModal,
  useStepUp,
  useToast,
} from "@/components/ui/index.ts";
import { toPhoneE164 } from "@/lib/auth.ts";
import { errorText } from "@/lib/errors.ts";
import { useFormat, useT } from "@/lib/i18n.tsx";
import { usePlant } from "@/lib/plant.tsx";
import { useReady, useSession } from "@/lib/session.tsx";
import { invalidInput, PlantField, Select, scaled, scaledIn, unscaled } from "../operations.tsx";
import { RecordDrawer, Rows, TextField, value } from "../records.tsx";
import { OwnerTotp } from "./owner-totp.tsx";

type Settings = Awaited<ReturnType<ApiClient["plantSettings"]>>;
type Patch = Parameters<ApiClient["putPlantSettings"]>[1];
const proofTypes = ["trip", "payment", "expense", "boulder", "fuel"] as const;
const toggles = [
  "gst_enabled",
  "royalty_as_bill_line",
  "signed_slip_tracking",
  "rejected_load_tracking",
  "boulder_intake",
  "boulder_slip_print",
  "print_amounts",
] as const;

export function SettingsScreen() {
  const t = useT();
  const { api, identity } = useReady();
  const { plants } = usePlant();
  const [plantId, setPlant] = useState("");
  const plant = plants.find((p) => p.id === plantId) ?? plants[0];
  const settings = useQuery({
    ...apiQuery(api, ["settings", plant?.id], (a, o) => a.plantSettings(plant!.id, o)),
    enabled: Boolean(plant),
  });
  return (
    <Page>
      <PageHeader
        title={t("nav.settings")}
        actions={
          <Button asChild variant="outline">
            <Link to="/support">{t("web.support.title")}</Link>
          </Button>
        }
      />
      {identity.role === "owner" && <OwnerTotp enrolled={identity.twoFactorEnabled === true} />}
      <PlantField plants={plants} value={plant?.id ?? ""} onChange={setPlant} />
      {settings.isError ? (
        <EmptyState title={errorText(t, settings.error)} />
      ) : settings.data ? (
        <PlantSettings key={`${settings.data.plant_id}:${settings.data.version}`} settings={settings.data} />
      ) : (
        <p role="status">{t(plant ? "web.working" : "web.trips.noPlant")}</p>
      )}
    </Page>
  );
}

function PlantSettings({ settings }: { settings: Settings }) {
  const t = useT();
  const { api } = useReady();
  const { refreshIdentity } = useSession();
  const cache = useQueryClient();
  const toast = useToast();
  const [patch, setPatch] = useState<Patch>({});
  // GST is typed as a percent and the royalty alert in brass; the patch holds basis points / milli-brass.
  const [gst, setGst] = useState<string>();
  const [royalty, setRoyalty] = useState<string>();
  const [brass, setBrass] = useState<string>();
  const badNumbers = [
    gst !== undefined && scaledIn(gst, 2, 0, 2800) === undefined && "gst",
    brass !== undefined && scaledIn(brass, 3, 1000, 10_000) === undefined && "brass",
    royalty?.trim() && scaledIn(royalty, 3, 0) === undefined && "royalty",
  ].filter((name): name is string => Boolean(name));
  const save = useMutation({
    mutationFn: () => api.putPlantSettings(settings.plant_id, patch),
    onSuccess: async (row) => {
      await refreshIdentity();
      cache.setQueryData(apiQueryKey(api, ["settings", row.plant_id]), row);
      toast.show(t("web.work.saved"));
      setPatch({});
      setGst(undefined);
      setRoyalty(undefined);
      setBrass(undefined);
    },
  });
  const select = <K extends keyof Patch>(name: K, ids: string[], label: (id: string) => string) => (
    <Select
      label={t(`web.settings.${name}`)}
      value={String(patch[name] ?? settings[name as keyof Settings])}
      onChange={(id) => setPatch((old) => ({ ...old, [name]: name === "copies" ? Number(id) : id }))}
      options={ids.map((id) => ({ id, label: label(id) }))}
    />
  );
  return (
    <form
      className="grid max-w-2xl gap-4"
      onSubmit={(e) => {
        e.preventDefault();
        if (!badNumbers.length && Object.keys(patch).length && !save.isPending) save.mutate();
      }}
    >
      <fieldset className="grid gap-3 sm:grid-cols-2" disabled={save.isPending}>
        <legend className="mb-3 font-bold">{t("web.settings.flags")}</legend>
        <TextField
          name="supplier-address"
          label={t("web.settings.supplierAddress")}
          maxLength={300}
          value={patch.address === undefined ? (settings.address ?? "") : (patch.address ?? "")}
          onChange={(e) => setPatch((old) => ({ ...old, address: e.target.value || null }))}
        />
        <TextField
          name="supplier-gstin"
          label={t("web.settings.supplierGstin")}
          maxLength={15}
          value={patch.gstin === undefined ? (settings.gstin ?? "") : (patch.gstin ?? "")}
          onChange={(e) => setPatch((old) => ({ ...old, gstin: e.target.value || null }))}
        />
        {proofTypes.map((type) => (
          <label key={type} className="flex min-h-11 items-center gap-3">
            <input
              type="checkbox"
              className="size-5"
              checked={Boolean(
                ((patch.photo_required ?? settings.photo_required) as Record<string, boolean>)[type],
              )}
              onChange={(event) =>
                setPatch((old) => ({
                  ...old,
                  photo_required: {
                    ...(old.photo_required ??
                      Object.fromEntries(
                        proofTypes.map((key) => [
                          key,
                          Boolean((settings.photo_required as Record<string, boolean>)[key]),
                        ]),
                      )),
                    [type]: event.target.checked,
                  },
                }))
              }
            />
            {t(`web.settings.photo.${type}`)}
          </label>
        ))}
        {toggles.map((name) => (
          <label className="flex min-h-11 items-center gap-3" key={name}>
            <input
              type="checkbox"
              className="size-5"
              checked={patch[name] ?? settings[name]}
              onChange={(event) => setPatch((old) => ({ ...old, [name]: event.target.checked }))}
            />
            {t(`web.settings.${name}`)}
          </label>
        ))}
        {(patch.print_amounts ?? settings.print_amounts) && (
          <StatusBadge className="sm:col-span-2" tone="warning">
            {t("web.settings.printWarning")}
          </StatusBadge>
        )}
        {select("default_unit", [...UNIT_CODES], (id) => t(`units.${id}`))}
        {select("royalty_mode", ["off", "per_trip", "bulk"], (id) => t(`web.settings.royalty.${id}`))}
        {select("oversell", ["warn", "block"], (id) => t(`web.ledger.credit.${id}`))}
        {select("challan_lang", ["mr", "hi", "en"], (id) => t(`lang.${id}`))}
        {select("paper", ["80mm", "58mm", "a4"], (id) => id.toUpperCase())}
        {select("copies", ["1", "2", "3"], (id) => id)}
        <TextField
          name="gst"
          label={t("web.settings.default_gst_bp")}
          inputMode="decimal"
          value={gst ?? unscaled(settings.default_gst_bp, 2)}
          error={badNumbers.includes("gst") ? t("web.error.gstRange") : undefined}
          onChange={(e) => {
            setGst(e.target.value);
            const bp = scaledIn(e.target.value, 2, 0, 2800);
            setPatch(({ default_gst_bp: _, ...old }) =>
              bp === undefined ? old : { ...old, default_gst_bp: bp },
            );
          }}
        />
        <TextField
          name="royalty"
          label={t("web.settings.low_royalty_alert_milli")}
          inputMode="decimal"
          value={
            royalty ??
            (settings.low_royalty_alert_milli === null ? "" : unscaled(settings.low_royalty_alert_milli, 3))
          }
          error={badNumbers.includes("royalty") ? t("web.error.brassAmount") : undefined}
          onChange={(e) => {
            setRoyalty(e.target.value);
            const milli = e.target.value.trim() ? scaledIn(e.target.value, 3, 0) : null;
            setPatch(({ low_royalty_alert_milli: _, ...old }) =>
              milli === undefined ? old : { ...old, low_royalty_alert_milli: milli },
            );
          }}
        />
        {(patch.boulder_intake ?? settings.boulder_intake) && (
          <TextField
            name="boulder-tons-per-brass"
            label={t("web.settings.boulder_tons_per_brass_milli")}
            inputMode="decimal"
            value={brass ?? unscaled(settings.boulder_tons_per_brass_milli, 3)}
            error={badNumbers.includes("brass") ? t("web.error.tonsPerBrass") : undefined}
            onChange={(e) => {
              setBrass(e.target.value);
              const milli = scaledIn(e.target.value, 3, 1000, 10_000);
              setPatch(({ boulder_tons_per_brass_milli: _, ...old }) =>
                milli === undefined ? old : { ...old, boulder_tons_per_brass_milli: milli },
              );
            }}
          />
        )}
      </fieldset>
      <fieldset className="grid gap-2" disabled={save.isPending}>
        <legend className="mb-2 font-bold">{t("web.settings.day_close_roles")}</legend>
        {(["partner", "accountant", "operator"] as const).map((role) => {
          const current = patch.day_close_roles ?? settings.day_close_roles;
          return (
            <label className="flex items-center gap-2" key={role}>
              <input
                type="checkbox"
                checked={current.includes(role)}
                onChange={(e) => {
                  const roles = e.target.checked ? [...current, role] : current.filter((r) => r !== role);
                  setPatch((old) => ({
                    ...old,
                    day_close_roles: [...new Set(["owner" as const, ...roles])],
                  }));
                }}
              />
              {t(`role.${role}`)}
            </label>
          );
        })}
      </fieldset>
      {save.isError && <p role="alert">{errorText(t, save.error)}</p>}
      <Button
        type="submit"
        className="justify-self-start"
        disabled={save.isPending || !Object.keys(patch).length || badNumbers.length > 0}
      >
        {t("web.work.save")}
      </Button>
    </form>
  );
}

type Member = Awaited<ReturnType<ApiClient["members"]>>["members"][number];

/** A new member's password: 8+ characters, or for an operator a 6-digit PIN. */
export function memberPasswordProblem(password: string, role: string): { password: string } | undefined {
  if (password.length >= 8 || (role === "operator" && /^\d{6}$/.test(password))) return undefined;
  return { password: role === "operator" ? "operator_pin" : "password_short" };
}
type MemberPatch = Parameters<ApiClient["updateMember"]>[1];
type Role = NonNullable<MemberPatch["role"]>;

export function MembersScreen() {
  const t = useT();
  const { api, identity } = useReady();
  const cache = useQueryClient();
  const [editing, setEditing] = useState<Member | "new">();
  const [resetting, setResetting] = useState<Member>();
  const list = useQuery(apiQuery(api, ["members"], (a, o) => a.members(o)));
  const reload = () => cache.invalidateQueries({ queryKey: apiQueryKey(api, ["members"]) });
  const owner = identity.role === "owner";
  return (
    <Page>
      <PageHeader
        title={t("web.admin.members")}
        actions={<Button onClick={() => setEditing("new")}>{t("web.admin.addMember")}</Button>}
      />
      <Rows
        stacked
        rows={list.data?.members ?? []}
        loading={list.isPending}
        error={list.error}
        rowKey={(r) => r.id}
        columns={[
          { key: "name", header: t("web.admin.name"), cell: (r) => r.name },
          { key: "role", header: t("web.admin.role"), cell: (r) => t(`role.${r.role}`) },
          {
            key: "status",
            header: t("web.ops.status"),
            cell: (r) => (
              <StatusBadge tone={r.active ? "success" : "neutral"}>
                {t(r.active ? "web.admin.active" : "web.admin.inactive")}
              </StatusBadge>
            ),
          },
          {
            key: "money",
            header: t("web.admin.hideMoney"),
            cell: (r) => (r.hide_money ? <StatusBadge>{t("web.admin.hideMoney")}</StatusBadge> : "—"),
          },
          {
            key: "actions",
            header: t("web.work.actions"),
            cell: (r) =>
              r.role !== "owner" &&
              r.id !== identity.userId &&
              (owner || r.role !== "partner") && (
                <div className="flex flex-wrap gap-2">
                  <Button variant="outline" size="sm" onClick={() => setEditing(r)}>
                    {t("web.work.edit")}
                  </Button>
                  {owner && r.role === "operator" && r.active && (
                    <Button variant="outline" size="sm" onClick={() => setResetting(r)}>
                      {t("web.admin.resetPassword")}
                    </Button>
                  )}
                </div>
              ),
          },
        ]}
      />
      {editing && (
        <MemberEditor
          key={editing === "new" ? "new" : editing.id}
          member={editing === "new" ? undefined : editing}
          onSaved={async () => {
            await reload();
            setEditing(undefined);
          }}
          onClose={() => setEditing(undefined)}
        />
      )}
      {resetting && <PasswordReset member={resetting} onClose={() => setResetting(undefined)} />}
    </Page>
  );
}

function MemberEditor({
  member,
  onClose,
  onSaved,
}: {
  member?: Member;
  onClose: () => void;
  onSaved: () => Promise<void>;
}) {
  const t = useT();
  const { api, identity } = useReady();
  const step = useStepUp();
  const roles: Role[] =
    identity.role === "owner" ? ["operator", "accountant", "partner"] : ["operator", "accountant"];
  const [role, setRole] = useState<Role>(member && member.role !== "owner" ? member.role : "operator");
  const [plants, setPlants] = useState(member?.plant_ids ?? identity.plantIds.slice(0, 1));
  const [overrides, setOverrides] = useState<PlantPermissions>(member?.plant_permissions ?? {});
  const [permissionsChanged, setPermissionsChanged] = useState(false);
  const [permissionPlant, setPermissionPlant] = useState("");
  const scopedPlants = identity.plants.filter((p) => plants.includes(p.id));
  const permissionId = scopedPlants.find((p) => p.id === permissionPlant)?.id ?? scopedPlants[0]?.id;
  const [hide, setHide] = useState(member?.hide_money ?? false);
  const [active, setActive] = useState(member?.active ?? true);
  const [error, setError] = useState<unknown>();
  const save = useMutation({ mutationFn: (run: () => Promise<unknown>) => run(), onSuccess: onSaved });
  function submit(run: (code?: string) => Promise<unknown>) {
    save.mutate(() => run(), {
      onError: (error) => {
        if (identity.role !== "owner" || !(error instanceof ApiError) || error.code !== "needs_2fa") return;
        save.reset();
        step.ask(async (code) => {
          await run(code);
          await onSaved();
        });
      },
    });
  }
  const screen = (
    <RecordDrawer
      title={member ? t("web.work.edit") : t("web.admin.addMember")}
      onClose={onClose}
      busy={save.isPending}
      error={error ?? save.error}
      onSave={(form) => {
        const name = value(form, "name");
        const historyValue = value(form, "history");
        const days = historyValue ? scaled(historyValue, 0) : null;
        const phone = member ? undefined : toPhoneE164(value(form, "phone"));
        const password = member ? "" : value(form, "password");
        const problems: Record<string, string> = {
          ...(!name && { name: "required" }),
          ...(days === undefined && { history: "" }),
          ...(!member && !phone && { phone: "phone_invalid" }),
          ...(!member && memberPasswordProblem(password, role)),
        };
        if (Object.keys(problems).length || !plants.length) {
          setError(invalidInput(problems, plants.length ? [] : ["plants_required"]));
          return;
        }
        setError(undefined);
        const permissionPatch = permissionsChanged
          ? {
              plant_permissions: Object.fromEntries(
                Object.entries(overrides).filter(([id]) => plants.includes(id)),
              ),
            }
          : {};
        if (!member) {
          if (!phone) return;
          const draft = {
            name,
            phone,
            password,
            role,
            plant_ids: plants,
            hide_money: hide,
            history_days: days === null && role === "operator" ? undefined : days,
            ...permissionPatch,
          };
          submit((code) => api.createMember(draft, { totpCode: code }));
          return;
        }
        const patch = {
          name,
          plant_ids: plants,
          hide_money: hide,
          history_days: days,
          ...permissionPatch,
          ...(role !== member.role ? { role } : {}),
          ...(active !== member.active ? { active } : {}),
        };
        submit((code) => api.updateMember(member.id, patch, { totpCode: code }));
      }}
    >
      <TextField
        name="name"
        label={t("web.admin.name")}
        defaultValue={member?.name}
        maxLength={80}
        required
      />
      {!member && (
        <>
          <TextField name="phone" label={t("web.admin.phone")} type="tel" required />
          <TextField
            name="password"
            label={t("web.admin.password")}
            type="password"
            autoComplete="new-password"
            maxLength={128}
            required
          />
        </>
      )}
      {(!member || identity.role === "owner") && (
        <Select
          label={t("web.admin.role")}
          value={role}
          options={roles.map((id) => ({ id, label: t(`role.${id}`) }))}
          onChange={(id) => setRole(id as Role)}
        />
      )}
      <fieldset className="grid gap-2">
        <legend className="font-semibold">{t("plant.label")}</legend>
        {identity.plants.map((p) => (
          <label key={p.id} className="flex items-center gap-2">
            <input
              type="checkbox"
              checked={plants.includes(p.id)}
              onChange={(e) =>
                setPlants((old) => (e.target.checked ? [...old, p.id] : old.filter((id) => id !== p.id)))
              }
            />
            {p.name}
          </label>
        ))}
      </fieldset>
      {identity.role === "owner" && permissionId && (
        <details className="grid gap-2">
          <summary>{t("web.admin.plantPermissions")}</summary>
          <PlantField plants={scopedPlants} value={permissionId} onChange={setPermissionPlant} />
          {PLANT_ACTIONS.map((action) => (
            <Select
              key={action}
              label={t(`web.admin.permission.${action}`)}
              value={String(overrides[permissionId]?.[action] ?? "inherit")}
              options={["inherit", "true", "false"].map((id) => ({
                id,
                label: t(`web.admin.permission.${id}`),
              }))}
              onChange={(value) => {
                setPermissionsChanged(true);
                setOverrides((previous) => {
                  const next = { ...previous[permissionId] };
                  if (value === "inherit") delete next[action];
                  else next[action] = value === "true";
                  return { ...previous, [permissionId]: next };
                });
              }}
            />
          ))}
        </details>
      )}
      <TextField
        name="history"
        label={t("web.admin.historyDays")}
        type="number"
        min={1}
        max={365}
        defaultValue={member?.history_days ?? ""}
      />
      <label className="flex items-center gap-2">
        <input type="checkbox" checked={hide} onChange={(e) => setHide(e.target.checked)} />
        {t("web.admin.hideMoney")}
      </label>
      {hide && <StatusBadge tone="warning">{t("web.settings.printWarning")}</StatusBadge>}
      {member && (
        <label className="flex items-center gap-2">
          <input type="checkbox" checked={active} onChange={(e) => setActive(e.target.checked)} />
          {t("web.admin.active")}
        </label>
      )}
    </RecordDrawer>
  );
  return (
    <>
      {screen}
      <TotpModal {...step.modalProps} />
    </>
  );
}

function PasswordReset({ member, onClose }: { member: Member; onClose: () => void }) {
  const t = useT();
  const { api } = useReady();
  const [shown, setShown] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>();
  const reset = async () => {
    setBusy(true);
    setError(undefined);
    try {
      setShown((await api.resetOperatorPassword(member.id)).temporary_password);
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  };
  return (
    <RecordDrawer title={t("web.admin.resetPassword")} onClose={onClose} busy={busy} error={error}>
      <div className="grid gap-3">
        <p className="font-semibold">{member.name}</p>
        {shown ? (
          <KpiCard label={t("web.admin.temporaryPassword")} value={shown} sub={t("web.admin.shownOnce")} />
        ) : (
          <>
            <p>{t("web.admin.resetHint")}</p>
            <Button variant="destructive" onClick={() => void reset()} disabled={busy}>
              {t("web.admin.confirmReset")}
            </Button>
          </>
        )}
      </div>
    </RecordDrawer>
  );
}

export function DevicesScreen() {
  const t = useT();
  const f = useFormat();
  const { api, deviceId, identity } = useReady();
  const [review, setReview] = useState("");
  const { signOut } = useSession();
  const cache = useQueryClient();
  const step = useStepUp();
  const devices = useQuery(apiQuery(api, ["devices"], (a, o) => a.listDevices(o)));
  return (
    <Page>
      <PageHeader title={t("web.admin.devices")} />
      <Rows
        stacked
        rows={devices.data?.devices ?? []}
        loading={devices.isPending}
        error={devices.error}
        rowKey={(r) => r.id}
        columns={[
          { key: "device", header: t("web.admin.devices"), cell: (r) => r.code ?? r.platform },
          {
            key: "sync",
            header: t("web.admin.lastSync"),
            cell: (r) => (r.last_sync_at ? f.dateTime(r.last_sync_at) : t("web.admin.noSync")),
          },
          { key: "version", header: t("web.admin.version"), cell: (r) => r.app_version ?? "—" },
          {
            key: "status",
            header: t("web.ops.status"),
            cell: (r) => (
              <StatusBadge tone={r.revoked_at ? "danger" : "success"}>
                {t(r.revoked_at ? "web.admin.revoked" : "web.admin.active")}
              </StatusBadge>
            ),
          },
          {
            key: "action",
            header: t("web.work.actions"),
            cell: (r) =>
              identity.role === "owner" &&
              !r.revoked_at && (
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => {
                    setReview(r.last_sync_at ? f.dateTime(r.last_sync_at) : t("web.admin.noSync"));
                    step.ask(async (code) => {
                      await api.revokeDevice(r.id, { totpCode: code });
                      if (r.id === deviceId) await signOut();
                      else await cache.invalidateQueries({ queryKey: apiQueryKey(api, ["devices"]) });
                    });
                  }}
                >
                  {t("web.admin.revoke")}
                </Button>
              ),
          },
        ]}
      />
      <TotpModal
        {...step.modalProps}
        title={t("web.admin.revoke")}
        description={`${t("web.admin.lastSync")} · ${review}. ${t("web.admin.revokeHint")}`}
      />
    </Page>
  );
}
