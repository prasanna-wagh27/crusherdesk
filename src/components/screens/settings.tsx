"use client";
import {
  BuildingsIcon,
  CheckIcon,
  CubeIcon,
  type Icon,
  LockSimpleIcon,
  PercentIcon,
  PrinterIcon,
  SealCheckIcon,
  UsersThreeIcon,
  WhatsappLogoIcon,
} from "@phosphor-icons/react";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import {
  ChipFilter,
  ChoiceGrid,
  NumberInput,
  num,
  Page,
  PageHeader,
  Segmented,
  TableHead,
} from "@/components/page-bits";
import { Card, CardDescription, CardHeader, CardTitle, Panel } from "@/components/ui/card";
import { Switch } from "@/components/ui/switch";
import { formatINR } from "@/lib/format";
import { useT } from "@/lib/i18n";
import { useApp } from "@/lib/store";
import type { PlantId, Settings, Unit } from "@/lib/types";
import { cn } from "@/lib/utils";
import { OwnerOnly } from "./cashbook";

const SECTIONS: { id: string; label: string; icon: Icon }[] = [
  { id: "plants", label: "Plants & cash", icon: BuildingsIcon },
  { id: "materials", label: "Materials & rates", icon: CubeIcon },
  { id: "royalty", label: "Royalty", icon: SealCheckIcon },
  { id: "gst", label: "GST", icon: PercentIcon },
  { id: "challan", label: "Challan printing", icon: PrinterIcon },
  { id: "whatsapp", label: "WhatsApp", icon: WhatsappLogoIcon },
  { id: "users", label: "Users & permissions", icon: UsersThreeIcon },
];

const ROLES = ["owner", "partner", "accountant", "operator", "staff"] as const;
const PERMS: { key: string; label: string }[] = [
  { key: "viewDashboard", label: "See dashboard and money" },
  { key: "createTrip", label: "Make challans" },
  { key: "editTrip", label: "Edit trips" },
  { key: "deleteTrip", label: "Delete trips" },
  { key: "viewRates", label: "See customer rates" },
  { key: "receivePayment", label: "Receive payments" },
  { key: "viewReports", label: "See reports" },
  { key: "manageSettings", label: "Change settings" },
];

export function SettingsScreen() {
  const role = useApp((s) => s.ui.role);
  return role === "owner" ? <SettingsPage /> : <OwnerOnly />;
}

/** Number box that saves when you leave it, not on every key press */
function CommitNumber({
  value,
  onCommit,
  prefix,
  suffix,
  decimal,
  min = 0,
  label,
  className,
}: {
  value: number;
  onCommit: (n: number) => void;
  prefix?: string;
  suffix?: string;
  decimal?: boolean;
  min?: number;
  label: string;
  className?: string;
}) {
  const [v, setV] = useState(String(value));
  useEffect(() => setV(String(value)), [value]);
  const commit = () => {
    const n = num(v);
    if (n < min || (n === value && v !== "")) {
      setV(String(value));
      return;
    }
    onCommit(n);
  };
  return (
    <div className={className}>
      <NumberInput
        aria-label={label}
        value={v}
        onChange={setV}
        onBlur={commit}
        onKeyDown={(e) => e.key === "Enter" && (e.target as HTMLInputElement).blur()}
        prefix={prefix}
        suffix={suffix}
        decimal={decimal}
      />
    </div>
  );
}

function Row({
  title,
  desc,
  children,
  disabled,
}: {
  title: string;
  desc?: string;
  children: React.ReactNode;
  disabled?: boolean;
}) {
  return (
    <div
      className={cn(
        "flex flex-col gap-3 px-5 py-4 sm:flex-row sm:items-center sm:justify-between sm:gap-6",
        disabled && "opacity-50",
      )}
    >
      <div className="min-w-0">
        <p className="text-[15px] font-semibold">{title}</p>
        {desc && <p className="mt-0.5 text-sm text-muted-foreground">{desc}</p>}
      </div>
      <div className="shrink-0">{children}</div>
    </div>
  );
}

function SwitchRow({
  title,
  desc,
  checked,
  onChange,
  disabled,
}: {
  title: string;
  desc?: string;
  checked: boolean;
  onChange: (v: boolean) => void;
  disabled?: boolean;
}) {
  return (
    <div className={cn("flex items-center justify-between gap-6 px-5 py-4", disabled && "opacity-50")}>
      <div className="min-w-0">
        <p className="text-[15px] font-semibold">{title}</p>
        {desc && <p className="mt-0.5 text-sm text-muted-foreground">{desc}</p>}
      </div>
      <Switch checked={checked} onCheckedChange={onChange} disabled={disabled} aria-label={title} />
    </div>
  );
}

function Section({
  id,
  title,
  desc,
  children,
}: {
  id: string;
  title: string;
  desc: string;
  children: React.ReactNode;
}) {
  return (
    <Card id={id} className="scroll-mt-24">
      <CardHeader>
        <div>
          <CardTitle>{title}</CardTitle>
          <CardDescription>{desc}</CardDescription>
        </div>
      </CardHeader>
      <Panel className="divide-y">{children}</Panel>
    </Card>
  );
}

function SettingsPage() {
  const t = useT();
  const settings = useApp((s) => s.settings);
  const plants = useApp((s) => s.plants);
  const materials = useApp((s) => s.materials);
  const updateSettings = useApp((s) => s.updateSettings);
  const updateMaterial = useApp((s) => s.updateMaterial);
  const [active, setActive] = useState(SECTIONS[0].id);

  const save = (patch: Partial<Settings>, msg = "Saved") => {
    updateSettings(patch);
    toast.success(msg);
  };

  useEffect(() => {
    const els = SECTIONS.map((s) => document.getElementById(s.id)).filter(Boolean) as HTMLElement[];
    const io = new IntersectionObserver(
      (entries) => {
        const top = entries
          .filter((e) => e.isIntersecting)
          .sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top)[0];
        if (top) setActive(top.target.id);
      },
      { rootMargin: "-80px 0px -60% 0px" },
    );
    for (const el of els) io.observe(el);
    return () => io.disconnect();
  }, []);

  const wa = settings.whatsappAddon;
  const perms = settings.permissions;
  const [permRole, setPermRole] = useState<(typeof ROLES)[number]>("operator");
  const togglePerm = (role: string, key: string) => {
    const next = { ...perms, [role]: { ...perms[role], [key]: !perms[role]?.[key] } };
    updateSettings({ permissions: next });
  };

  return (
    <Page>
      <PageHeader title={t("nav.settings")} sub="Changes save as you make them" />

      <div className="grid items-start gap-6 lg:grid-cols-[220px_1fr]">
        <nav className="sticky top-24 hidden flex-col gap-0.5 lg:flex" aria-label="Settings sections">
          {SECTIONS.map((s) => {
            const SIcon = s.icon;
            const on = active === s.id;
            return (
              <a
                key={s.id}
                href={`#${s.id}`}
                onClick={() => setActive(s.id)}
                className={cn(
                  "flex h-10 items-center gap-2.5 rounded-xl px-3 text-[15px] font-semibold",
                  on
                    ? "bg-card text-foreground shadow-[0_1px_3px_rgba(0,0,0,0.08)]"
                    : "text-body hover:bg-surface",
                )}
              >
                <SIcon
                  weight={on ? "fill" : "regular"}
                  className={cn("size-4.5", on ? "text-primary" : "text-muted-foreground")}
                />
                {s.label}
              </a>
            );
          })}
        </nav>

        <div className="flex min-w-0 flex-col gap-5 md:gap-6">
          <Section
            id="plants"
            title="Plants & cash"
            desc="Opening cash is what was in the box when the day started"
          >
            {plants.map((p) => (
              <Row key={p.id} title={t(`plant.${p.id}`)} desc={p.place}>
                <CommitNumber
                  className="w-full sm:w-48"
                  label={`Opening cash at ${p.short}`}
                  prefix="₹"
                  value={settings.openingCash[p.id]}
                  onCommit={(n) =>
                    save(
                      { openingCash: { ...settings.openingCash, [p.id]: Math.round(n) } },
                      `Opening cash at ${p.short} set to ${formatINR(n)}`,
                    )
                  }
                />
              </Row>
            ))}
          </Section>

          <Section
            id="materials"
            title="Materials & rates"
            desc="Default rate for walk-in customers. Rates agreed with a customer are on their page."
          >
            <ul className="divide-y md:hidden">
              {materials.map((m) => (
                <li key={m.id} className="flex flex-col gap-3 px-5 py-4">
                  <div className="flex items-center justify-between gap-3">
                    <p className="text-[15px] font-semibold">{t(`materials.${m.key}`)}</p>
                    <UnitSwitch
                      value={settings.materialUnits[m.id] ?? "brass"}
                      onChange={(u) => save({ materialUnits: { ...settings.materialUnits, [m.id]: u } })}
                    />
                  </div>
                  <div className="grid grid-cols-2 gap-3">
                    <CommitNumber
                      label={`${t(`materials.${m.key}`)} rate per brass`}
                      prefix="₹"
                      suffix="/brass"
                      value={m.defaultRate}
                      min={1}
                      onCommit={(n) => {
                        updateMaterial(m.id, { defaultRate: Math.round(n) });
                        toast.success(`${t(`materials.${m.key}`)} now ${formatINR(n)} per brass`);
                      }}
                    />
                    <CommitNumber
                      label={`${t(`materials.${m.key}`)} tons per brass`}
                      suffix="t/brass"
                      decimal
                      value={m.tonsPerBrass}
                      min={0.1}
                      onCommit={(n) => {
                        updateMaterial(m.id, { tonsPerBrass: Math.round(n * 100) / 100 });
                        toast.success("Saved");
                      }}
                    />
                  </div>
                </li>
              ))}
            </ul>
            <table className="hidden w-full text-[15px] md:table">
              <TableHead>
                <th>Material</th>
                <th className="w-[200px]">Rate per brass</th>
                <th className="w-[160px]">Tons in 1 brass</th>
                <th className="w-[150px]">Sell in</th>
              </TableHead>
              <tbody className="divide-y">
                {materials.map((m) => (
                  <tr key={m.id}>
                    <td className="py-2.5 pr-3 pl-5 font-semibold">{t(`materials.${m.key}`)}</td>
                    <td className="py-2.5 pr-3">
                      <CommitNumber
                        label={`${t(`materials.${m.key}`)} rate per brass`}
                        prefix="₹"
                        value={m.defaultRate}
                        min={1}
                        onCommit={(n) => {
                          updateMaterial(m.id, { defaultRate: Math.round(n) });
                          toast.success(`${t(`materials.${m.key}`)} now ${formatINR(n)} per brass`);
                        }}
                      />
                    </td>
                    <td className="py-2.5 pr-3">
                      <CommitNumber
                        label={`${t(`materials.${m.key}`)} tons per brass`}
                        suffix="ton"
                        decimal
                        value={m.tonsPerBrass}
                        min={0.1}
                        onCommit={(n) => {
                          updateMaterial(m.id, { tonsPerBrass: Math.round(n * 100) / 100 });
                          toast.success("Saved");
                        }}
                      />
                    </td>
                    <td className="py-2.5 pr-5">
                      <UnitSwitch
                        value={settings.materialUnits[m.id] ?? "brass"}
                        onChange={(u) => save({ materialUnits: { ...settings.materialUnits, [m.id]: u } })}
                      />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </Section>

          <Section
            id="royalty"
            title="Royalty"
            desc="How mining royalty (DigiTP pass) is handled on a challan"
          >
            <div className="px-5 py-4">
              <p className="mb-2.5 text-[15px] font-semibold">Pass is needed</p>
              <ChoiceGrid
                value={settings.royaltyMode}
                onChange={(v) => save({ royaltyMode: v })}
                options={[
                  { value: "per_trip", label: "Every trip" },
                  { value: "per_customer", label: "Party pass" },
                  { value: "off", label: "Not needed" },
                ]}
              />
            </div>
            <Row title="Royalty rate" desc="Charged per brass when added to the bill">
              <CommitNumber
                className="w-full sm:w-48"
                label="Royalty rate per brass"
                prefix="₹"
                suffix="/brass"
                value={settings.royaltyRatePerBrass}
                onCommit={(n) =>
                  save({ royaltyRatePerBrass: Math.round(n) }, `Royalty set to ${formatINR(n)} per brass`)
                }
              />
            </Row>
            <SwitchRow
              title="Add royalty to the bill"
              desc="Turned on for every new challan. Can be changed on the challan."
              checked={settings.royaltyOnBillDefault}
              onChange={(v) => save({ royaltyOnBillDefault: v })}
              disabled={settings.royaltyMode === "off"}
            />
          </Section>

          <Section id="gst" title="GST" desc="Turn on only for a plant that bills with GST">
            {plants.map((p) => (
              <SwitchRow
                key={p.id}
                title={`GST bills at ${p.short}`}
                desc={
                  settings.gstByPlant[p.id]
                    ? `${settings.gstRate}% added to every challan`
                    : "Challans are without GST"
                }
                checked={settings.gstByPlant[p.id]}
                onChange={(v) => save({ gstByPlant: { ...settings.gstByPlant, [p.id as PlantId]: v } })}
              />
            ))}
            <Row title="GST rate" desc="Crushed stone and sand are 5%">
              <Segmented
                value={String(settings.gstRate)}
                onChange={(v) => save({ gstRate: Number(v) })}
                options={[
                  { value: "5", label: "5%" },
                  { value: "12", label: "12%" },
                  { value: "18", label: "18%" },
                ]}
              />
            </Row>
          </Section>

          <Section id="challan" title="Challan printing" desc="What the printer at the gate uses">
            <div className="px-5 py-4">
              <ChoiceGrid
                cols={2}
                value={settings.challanFormat}
                onChange={(v) => save({ challanFormat: v })}
                options={[
                  { value: "thermal", label: "80 mm slip", icon: PrinterIcon },
                  { value: "a4", label: "A4 page", icon: PrinterIcon },
                ]}
              />
            </div>
          </Section>

          <Section id="whatsapp" title="WhatsApp" desc="Messages are sent from the plant's business number">
            <SwitchRow
              title="WhatsApp add-on"
              desc={wa ? "Active · ₹299 a month" : "Off. Challans can still be shared by hand."}
              checked={wa}
              onChange={(v) => save({ whatsappAddon: v })}
            />
            <SwitchRow
              title="Send challan to customer"
              desc="As soon as the challan is saved"
              checked={settings.whatsappAutoSend}
              onChange={(v) => save({ whatsappAutoSend: v })}
              disabled={!wa}
            />
            <SwitchRow
              title="Day summary to owner"
              desc="Trips, sales and cash at 8 pm"
              checked={settings.whatsappDailySummary}
              onChange={(v) => save({ whatsappDailySummary: v })}
              disabled={!wa}
            />
            <SwitchRow
              title="Payment reminders"
              desc="To customers past their credit days, every Monday"
              checked={settings.whatsappDueReminders}
              onChange={(v) => save({ whatsappDueReminders: v })}
              disabled={!wa}
            />
          </Section>

          <Section
            id="users"
            title="Users & permissions"
            desc="What each kind of user can do. The owner can do everything."
          >
            <div className="md:hidden">
              <div className="px-5 py-3">
                <ChipFilter
                  value={permRole}
                  onChange={setPermRole}
                  options={ROLES.filter((r) => r !== "owner").map((r) => ({
                    value: r,
                    label: t(`role.${r}`),
                  }))}
                />
              </div>
              <div className="divide-y border-t">
                {PERMS.map((p) => (
                  <SwitchRow
                    key={p.key}
                    title={p.label}
                    checked={!!perms[permRole]?.[p.key]}
                    onChange={() => togglePerm(permRole, p.key)}
                  />
                ))}
              </div>
            </div>
            <div className="hidden overflow-x-auto md:block">
              <table className="w-full min-w-[480px] text-[15px]">
                <TableHead>
                  <th>Can</th>
                  {ROLES.map((r) => (
                    <th key={r} className="w-[72px] text-center md:w-[96px]">
                      {t(`role.${r}`)}
                    </th>
                  ))}
                </TableHead>
                <tbody className="divide-y">
                  {PERMS.map((p) => (
                    <tr key={p.key}>
                      <td className="py-2.5 pr-3 pl-5">{p.label}</td>
                      {ROLES.map((r) => {
                        const on = r === "owner" || !!perms[r]?.[p.key];
                        const locked = r === "owner";
                        return (
                          <td key={r} className="py-2.5 text-center last:pr-5">
                            <button
                              type="button"
                              role="checkbox"
                              aria-checked={on}
                              aria-label={`${t(`role.${r}`)}: ${p.label}`}
                              disabled={locked}
                              onClick={() => togglePerm(r, p.key)}
                              className={cn(
                                "inline-grid size-7 place-items-center rounded-lg border transition-colors",
                                on
                                  ? "border-primary bg-primary text-white"
                                  : "border-input bg-card hover:bg-surface",
                                locked && "border-transparent bg-muted text-muted-foreground",
                              )}
                            >
                              {locked ? (
                                <LockSimpleIcon weight="bold" className="size-3.5" />
                              ) : (
                                on && <CheckIcon weight="bold" className="size-4" />
                              )}
                            </button>
                          </td>
                        );
                      })}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Section>
        </div>
      </div>
    </Page>
  );
}

function UnitSwitch({ value, onChange }: { value: Unit; onChange: (u: Unit) => void }) {
  return (
    <Segmented
      value={value}
      onChange={onChange}
      options={[
        { value: "brass", label: "Brass" },
        { value: "ton", label: "Ton" },
      ]}
    />
  );
}
