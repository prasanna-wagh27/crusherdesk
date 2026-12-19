/**
 * CrusherDesk UI: the design-system page of the web preview (`?view=components`). A sidebar of every
 * shared control, each shown live in its states, and a phone on the right running a real screen built
 * only from these pieces. Not part of the Android app.
 */
import { translator } from "@crusherdesk/i18n";
import { type ComponentProps, type ReactNode, useRef, useState } from "react";
import { Pressable, ScrollView, useWindowDimensions, View } from "react-native";
import { Check, Chip, ChipRow, Icon, PickerSheet, SelectBox } from "../components/app.tsx";
import {
  DateStrip,
  FilterPillBar,
  KpiCard,
  KpiGrid,
  LedgerEntry,
  Panel,
  Tag,
} from "../components/blocks.tsx";
import { BrandMark, CabinButton, CabinSheet, StatusPill, TabBar } from "../components/cabin.tsx";
import {
  DataTable,
  Dialog,
  Fab,
  RadioGroup,
  Stepper,
  SwitchRow,
  type TableRow,
  Tabs,
  TextField,
  ToastHost,
  Tooltip,
  useToast,
} from "../components/controls.tsx";
import { Segmented } from "../components/kit.tsx";
import { Text } from "../components/ui/primitives.tsx";
import { monogram } from "../core/cabin-ui.ts";

const t = translator("mr");
const none = () => {};
const mono = { fontFamily: "ui-monospace, SFMono-Regular, Menlo, monospace" } as const;

// ─── Content ──────────────────────────────────────────────────────────────────────────────────────

const sections = [
  {
    group: "Foundations",
    items: [
      ["colour", "Colour"],
      ["type", "Typography"],
    ],
  },
  {
    group: "Actions",
    items: [
      ["buttons", "Buttons"],
      ["fab", "Floating button"],
    ],
  },
  {
    group: "Inputs",
    items: [
      ["fields", "Text field"],
      ["stepper", "Quantity stepper"],
      ["dropdown", "Dropdown"],
      ["choice", "Checkbox · Radio · Switch"],
    ],
  },
  {
    group: "Selection",
    items: [
      ["chips", "Chips"],
      ["filters", "Filter chips"],
      ["tabs", "Tabs · Segmented"],
    ],
  },
  {
    group: "Feedback",
    items: [
      ["overlays", "Dialog · Sheet"],
      ["toast", "Toast · Snackbar"],
      ["tooltip", "Tooltip"],
    ],
  },
  {
    group: "Data",
    items: [
      ["cards", "Cards"],
      ["ledger", "Ledger entries"],
      ["table", "Data table"],
      ["nav", "Bottom navigation"],
    ],
  },
] as const;
type SectionId = (typeof sections)[number]["items"][number][0];

const swatches = [
  ["primary", "bg-primary", "#F76A15", "Primary buttons, FAB, focus, active nav"],
  ["primary-pressed", "bg-primary-pressed", "#DC580B", "Primary while pressed"],
  ["accent-foreground", "bg-accent-foreground", "#D45208", "Orange text on white: links, soft buttons"],
  ["primary-soft", "bg-primary-soft", "#FFF3EB", "Soft secondary button, avatars, badges"],
  ["inverse", "bg-inverse", "#111827", "Selected chips and filters, toasts"],
  ["foreground", "bg-foreground", "#111827", "Names, amounts, titles"],
  ["subtle", "bg-subtle", "#6B7280", "Meta lines, time, date strips"],
  ["faint", "bg-faint", "#9CA3AF", "Placeholder, disabled text"],
  ["input", "bg-input", "#E5E7EB", "Input and outline-button borders"],
  ["border", "bg-border", "#ECEEF2", "Ledger dividers, card hairlines"],
  ["background", "bg-background", "#F5F6F8", "Canvas behind feeds and dashboards"],
  ["muted", "bg-muted", "#F3F4F6", "Material tags, inner lines, disabled fill"],
  ["success", "bg-success", "#15803D", "Paid, settled, cash in · tag #ECFDF5"],
  ["warning", "bg-warning", "#B45309", "Udhar (credit) · tag #FFFBEB"],
  ["destructive", "bg-destructive", "#DC2626", "Overdue, due, out, delete · tag #FEF2F2"],
  ["info", "bg-info", "#1D4ED8", "Payment mode: रोख, UPI · tag #EFF6FF"],
  ["card", "bg-card", "#FFFFFF", "Rows, entry cards, forms, bars"],
] as const;

const typeScale = [
  ["Money", "26 / 1.1 · Inter bold · tabular", "₹42,500", "text-[26px] leading-[29px] text-foreground"],
  ["Title", "17 / 26 · semibold", "नवीन ट्रिप", "text-[17px] leading-[26px] font-strong"],
  ["Row title", "15.5 / 22 · semibold", "सुरेश पाटील", "text-[15.5px] leading-[22px] font-strong"],
  [
    "Label",
    "13 / 19 · medium · grey",
    "किती ब्रास?",
    "text-[13px] leading-[19px] font-mid text-muted-foreground",
  ],
  ["Meta", "12.5 / 18 · regular · grey", "खडी 20 मिमी • 5 ब्रास", "text-[12.5px] leading-[18px] text-subtle"],
  [
    "Plate · time",
    "12.5 · Inter medium",
    "MH-20-AT-8766  3:04 pm",
    "text-[12.5px] leading-[18px] text-subtle",
  ],
] as const;

const materials = ["खडी 20 मिमी", "खडी 10 मिमी", "खडी 40 मिमी", "क्रश सँड", "डस्ट", "जीएसबी"].map(
  (title, i) => ({ id: `m${i}`, title }),
);

type Customer = { name: string; place: string; trips: number; due: number; overdue?: boolean };
const customers: Customer[] = [
  { name: "सुरेश पाटील", place: "वाळूज", trips: 12, due: 4_000_00 },
  { name: "गणेश कन्स्ट्रक्शन", place: "चिकलठाणा", trips: 31, due: 0 },
  { name: "महालक्ष्मी बिल्डर्स", place: "पैठण रोड", trips: 8, due: 18_500_00, overdue: true },
  { name: "राजू जाधव", place: "करमाड", trips: 5, due: 0 },
  { name: "ओम crusher", place: "शेंद्रा", trips: 19, due: 2_500_00 },
  { name: "मुळा डेव्हलपर्स", place: "पुणे", trips: 3, due: 0 },
];
const copy = {
  kit: "UI kit · Android cabin app",
  heroTitle: "Built for the weighbridge cabin.",
  royalty: "रॉयल्टी पास",
  live: "Live screen · tap anything",
  clock: "12:32",
  logo: "C",
  plant: "Pune",
  company: "Prasanna Stone Crusher",
  noTrips: "या फिल्टरमध्ये ट्रिप नाहीत",
  customer: "ग्राहक",
  material: "माल",
  payment: "पेमेंट",
  total: "एकूण",
  heroBody:
    "Every control an operator touches, in one place. A structured ledger look: white rows on a light canvas, money coloured by status, Marathi that never clips, and one orange for what matters.",
};
const rupees = (paise: number) => `₹${(paise / 100).toLocaleString("en-IN")}`;

/**
 * Page text sized by its classes. CabinText pins 16 px inline, which beats any `text-*` size class, so
 * the type scale and headings here would all render at one size.
 */
function Txt({ className = "", ...props }: ComponentProps<typeof Text>) {
  return (
    <Text className={`${/font-(strong|mid)/.test(className) ? "" : "font-sans "}${className}`} {...props} />
  );
}

// ─── Page ─────────────────────────────────────────────────────────────────────────────────────────

type Place = (id: SectionId) => (e: { nativeEvent: { layout: { y: number } } }) => void;

export function Components() {
  const { width } = useWindowDimensions();
  const wide = width >= 1180;
  const medium = width >= 860;
  const scroller = useRef<ScrollView>(null);
  const offsets = useRef<Partial<Record<SectionId, number>>>({});
  const [active, setActive] = useState<SectionId>("colour");
  const go = (id: SectionId) => {
    setActive(id);
    scroller.current?.scrollTo({ y: Math.max(0, (offsets.current[id] ?? 0) - 24), animated: true });
  };
  // Section positions come from onLayout (relative to the scrolling column), not measure().
  const place: Place = (id) => (e) => {
    offsets.current[id] = e.nativeEvent.layout.y;
  };

  return (
    <ToastHost bottom={24}>
      <View className="h-full w-full flex-row bg-background">
        {medium && <Sidebar active={active} onGo={go} />}
        <ScrollView ref={scroller} className="flex-1">
          <View className="w-full max-w-[720px] gap-14 self-center px-6 pt-10 pb-24">
            <Hero />
            {!wide && (
              <View className="items-center">
                <Phone />
              </View>
            )}
            <Docs place={place} />
          </View>
        </ScrollView>
        {wide && (
          <View className="w-[460px] items-center justify-center border-l border-border bg-muted">
            <Phone />
          </View>
        )}
      </View>
    </ToastHost>
  );
}

function Sidebar({ active, onGo }: { active: SectionId; onGo: (id: SectionId) => void }) {
  return (
    <View className="w-[248px] border-r border-border bg-card">
      <View className="gap-1 px-5 pt-7 pb-5">
        <BrandMark size={18} />
        <Txt className="text-sm text-muted-foreground">{copy.kit}</Txt>
      </View>
      <ScrollView contentContainerClassName="gap-5 px-3 pb-8">
        {sections.map((s) => (
          <View key={s.group} className="gap-0.5">
            <Txt className="font-mid px-3 pb-1 text-[11px] text-subtle uppercase">{s.group}</Txt>
            {s.items.map(([id, title]) => {
              const on = id === active;
              return (
                <Pressable
                  key={id}
                  accessibilityRole="link"
                  accessibilityState={{ selected: on }}
                  onPress={() => onGo(id)}
                  className={`min-h-9 justify-center rounded-lg px-3 ${on ? "bg-primary-soft" : "active:bg-muted"}`}
                >
                  <Txt
                    className={`text-sm ${on ? "font-strong text-accent-foreground" : "font-mid text-muted-foreground"}`}
                  >
                    {title}
                  </Txt>
                </Pressable>
              );
            })}
          </View>
        ))}
      </ScrollView>
    </View>
  );
}

function Hero() {
  return (
    <View className="gap-4">
      <View className="flex-row flex-wrap gap-2">
        <Pill text="Tailwind v4 · Uniwind" />
        <Pill text="Gluestack" />
        <Pill text="Reanimated 4" />
      </View>
      <Txt className="font-strong" style={{ fontSize: 32, lineHeight: 42, letterSpacing: -0.6 }}>
        {copy.heroTitle}
      </Txt>
      <Txt className="text-base text-muted-foreground" style={{ maxWidth: 560 }}>
        {copy.heroBody}
      </Txt>
      <View className="flex-row flex-wrap gap-10 pt-1">
        <Fact value="50 px" label="Buttons; fields are 48 px" />
        <Fact value="1 orange" label="#F76A15, the only brand colour" />
        <Fact value="< 300 ms" label="Every UI animation" />
      </View>
    </View>
  );
}

function Pill({ text }: { text: string }) {
  return (
    <View className="rounded-md border border-border bg-card px-2.5 py-1">
      <Txt className="font-mid text-xs text-muted-foreground">{text}</Txt>
    </View>
  );
}

function Fact({ value, label }: { value: string; label: string }) {
  return (
    <View>
      <Txt className="font-strong text-lg text-foreground">{value}</Txt>
      <Txt className="text-xs text-subtle">{label}</Txt>
    </View>
  );
}

// ─── Building blocks of the docs ──────────────────────────────────────────────────────────────────

function Section({
  id,
  place,
  eyebrow,
  title,
  use,
  from,
  children,
}: {
  id: SectionId;
  place: Place;
  eyebrow: string;
  title: string;
  use: string;
  from: string;
  children: ReactNode;
}) {
  return (
    <View onLayout={place(id)} className="gap-4">
      <View className="gap-1.5">
        <Txt className="font-strong text-xs text-accent-foreground uppercase">{eyebrow}</Txt>
        <Txt
          accessibilityRole="header"
          className="font-strong"
          style={{ fontSize: 21, lineHeight: 30, letterSpacing: -0.3 }}
        >
          {title}
        </Txt>
        <Txt className="text-sm leading-[22px] text-muted-foreground" style={{ maxWidth: 600 }}>
          {use}
        </Txt>
        <View className="self-start rounded-md border border-border bg-card px-2 py-1">
          <Txt selectable className="text-xs text-foreground" style={mono}>
            {from}
          </Txt>
        </View>
      </View>
      {children}
    </View>
  );
}

/** A grey stage the demos sit on, so white cards and grey inputs both read as they do in the app. */
function Stage({ children, flush }: { children: ReactNode; flush?: boolean }) {
  return (
    <View
      className={`flex-row flex-wrap gap-x-4 gap-y-4 overflow-hidden rounded-2xl border border-border ${
        flush ? "bg-background py-4" : "bg-foreground/3 p-4"
      }`}
    >
      {children}
    </View>
  );
}

/** One labelled state of a control (Default, Error, Disabled); `half` puts two side by side. */
function State({ label, children, half }: { label: string; children: ReactNode; half?: boolean }) {
  return (
    <View className="gap-2" style={half ? { flexGrow: 1, flexBasis: 260 } : { width: "100%" }}>
      <Txt className="font-mid text-[11px] text-subtle uppercase">{label}</Txt>
      {children}
    </View>
  );
}

// ─── Sections ─────────────────────────────────────────────────────────────────────────────────────

function Docs({ place }: { place: Place }) {
  const toast = useToast();
  const [name, setName] = useState("सुरेश पाटील");
  const [phone, setPhone] = useState("98765");
  const [material, setMaterial] = useState<string>("m0");
  const [picking, setPicking] = useState(false);
  const [modes, setModes] = useState<string[]>(["cash"]);
  const [gst, setGst] = useState(true);
  const [pay, setPay] = useState("cash");
  const [print, setPrint] = useState(true);
  const [dialog, setDialog] = useState(false);
  const [sheet, setSheet] = useState(false);
  const [tab, setTab] = useState("trips");
  const [range, setRange] = useState("today");
  const toggle = (id: string) => setModes((m) => (m.includes(id) ? m.filter((x) => x !== id) : [...m, id]));

  return (
    <>
      <Section
        id="colour"
        place={place}
        eyebrow="Foundations"
        title="Colour"
        use="Crisp neutrals, one orange for action, near-black for selection, and green, amber and red only for status. Screens use these token classes, never raw hex."
        from="src/global.css · palette in components/cabin.tsx"
      >
        <View className="flex-row flex-wrap gap-3">
          {swatches.map(([token, cls, hex, use]) => (
            <Panel
              key={token}
              className="flex-row items-center gap-3 p-2.5"
              style={{ flexGrow: 1, flexBasis: 200 }}
            >
              <View className={`size-10 rounded-lg border border-border ${cls}`} />
              <View className="min-w-0 flex-1">
                <Txt numberOfLines={1} className="font-mid text-[13px] text-foreground">
                  {token}
                </Txt>
                <Txt selectable className="text-[11px] text-subtle" style={mono}>
                  {hex}
                </Txt>
                <Txt numberOfLines={2} className="text-[11px] leading-4 text-subtle">
                  {use}
                </Txt>
              </View>
            </Panel>
          ))}
        </View>
      </Section>

      <Section
        id="type"
        place={place}
        eyebrow="Foundations"
        title="Typography"
        use="Two faces. Noto Sans Devanagari for every word, at 1.35× line height or more so matras are never cut. Inter for numbers: rupee amounts and KPI figures in bold with tabular figures and -0.025em tracking (the ₹ at 0.82em semibold, grey on secondary figures, so the digits lead), and plates and times inside grey meta lines."
        from="CabinText · components/cabin.tsx"
      >
        <Panel>
          {typeScale.map(([role, spec, sample, cls], i) => (
            <View
              key={role}
              className={`flex-row items-center gap-4 px-4 py-3 ${i ? "border-t border-border" : ""}`}
            >
              <View className="w-[130px]">
                <Txt className="font-mid text-[13px] text-foreground">{role}</Txt>
                <Txt className="text-xs text-muted-foreground" style={mono}>
                  {spec}
                </Txt>
              </View>
              <Txt
                className={`flex-1 ${cls}`}
                style={
                  role === "Money"
                    ? { fontFamily: "InterBold", letterSpacing: -0.65, fontVariant: ["tabular-nums"] }
                    : role === "Plate · time"
                      ? { fontFamily: "InterMedium", letterSpacing: -0.15 }
                      : undefined
                }
              >
                {sample}
              </Txt>
            </View>
          ))}
        </Panel>
      </Section>

      <Section
        id="buttons"
        place={place}
        eyebrow="Actions"
        title="Buttons"
        use="50 px tall. One solid orange button per screen for the main action; next to it, a soft orange-tinted secondary. White outlined buttons for utilities, red only for delete. Loading keeps the orange with a white spinner; disabled is grey with no shadow."
        from="CabinButton · components/cabin.tsx"
      >
        <Stage>
          <State label="Primary" half>
            <CabinButton tone="primary" icon="check" title="सेव्ह करा" onPress={none} />
          </State>
          <State label="Soft secondary" half>
            <CabinButton tone="soft" icon="printer" title="सेव्ह + प्रिंट" onPress={none} />
          </State>
          <State label="Outline / utility" half>
            <CabinButton icon="share-2" title="शेअर करा" onPress={none} />
          </State>
          <State label="Danger" half>
            <CabinButton tone="danger" icon="trash-2" title="हटवा" onPress={none} />
          </State>
          <State label="Ghost" half>
            <CabinButton ghost icon="plus" title="नवीन ग्राहक" onPress={none} />
          </State>
          <State label="Loading" half>
            <CabinButton tone="primary" loading title="सेव्ह होत आहे" onPress={none} />
          </State>
          <State label="Disabled" half>
            <CabinButton tone="primary" disabled title="सेव्ह करा" onPress={none} />
          </State>
        </Stage>
      </Section>

      <Section
        id="fab"
        place={place}
        eyebrow="Actions"
        title="Floating button"
        use="The page's one main action, floating over a long list. Extended with a label when there is room; a 48 px square when the list needs the space. See it on the phone."
        from="Fab · components/controls.tsx"
      >
        <Stage>
          <State label="Extended" half>
            <View className="h-16">
              <Fab icon="user-plus" label="नवीन ग्राहक" extended bottom={0} onPress={none} />
            </View>
          </State>
          <State label="Compact" half>
            <View className="h-16">
              <Fab icon="plus" label="नवीन ट्रिप" bottom={0} onPress={none} />
            </View>
          </State>
        </Stage>
      </Section>

      <Section
        id="fields"
        place={place}
        eyebrow="Inputs"
        title="Text field"
        use="Label always visible above the box, never only a placeholder. White with a soft hairline and a faint inner shadow at rest; an orange border and a 3 px orange halo while typing; a red border, red tint and the reason under it on error."
        from="TextField · components/controls.tsx"
      >
        <Stage>
          <State label="Filled" half>
            <TextField label="ग्राहकाचे नाव" value={name} onChangeText={setName} />
          </State>
          <State label="Empty with hint" half>
            <TextField
              label="GST नंबर"
              value=""
              onChangeText={none}
              placeholder="27ABCDE1234F1Z5"
              hint="नसल्यास रिकामे ठेवा"
            />
          </State>
          <State label="Error" half>
            <TextField
              label="फोन"
              icon="phone"
              keyboard="phone-pad"
              value={phone}
              onChangeText={setPhone}
              error={phone.length === 10 ? undefined : "10 अंकी नंबर टाका"}
            />
          </State>
          <State label="Disabled" half>
            <TextField label="प्लांट कोड" value="A1" onChangeText={none} disabled />
          </State>
        </Stage>
      </Section>

      <Section
        id="stepper"
        place={place}
        eyebrow="Inputs"
        title="Quantity stepper"
        use="For brass, tons and trips: people tap instead of typing. Big − and + around the number and its unit, and the usual amounts as plain choices that set the number and light up when picked. The number can still be typed."
        from="Stepper · components/controls.tsx"
      >
        <Stage>
          <View className="w-full max-w-[360px]">
            <StepperDemo />
          </View>
        </Stage>
      </Section>

      <Section
        id="dropdown"
        place={place}
        eyebrow="Inputs"
        title="Dropdown"
        use="For choosing from a long or growing list: customer, vehicle, material. Opens a searchable list next to the box; the current choice is ticked."
        from="SelectBox + PickerSheet · components/app.tsx"
      >
        <Stage>
          <State label="Chosen" half>
            <SelectBox
              icon="layers"
              placeholder="माल निवडा"
              value={materials.find((m) => m.id === material)?.title}
              open={picking}
              onPress={() => setPicking(true)}
            />
          </State>
          <State label="Empty" half>
            <SelectBox icon="truck" placeholder="गाडी निवडा" onPress={none} />
          </State>
        </Stage>
        <PickerSheet
          open={picking}
          title="माल"
          searchPlaceholder="शोधा"
          emptyText="काही नाही"
          options={materials}
          current={material}
          onChoose={(id) => {
            setMaterial(id);
            setPicking(false);
          }}
          onClose={() => setPicking(false)}
        />
      </Section>

      <Section
        id="choice"
        place={place}
        eyebrow="Inputs"
        title="Checkbox · Radio · Switch"
        use="Checkbox for a yes/no saved with the form. Radio for one of a few options, each on its own full-width row. Switch for a setting that applies at once; it is the phone's own switch."
        from="Check · app.tsx   RadioGroup, SwitchRow · controls.tsx"
      >
        <Stage>
          <State label="Checkbox" half>
            <Panel className="px-4 py-1">
              <Check label="GST बिल" value={gst} onChange={setGst} />
            </Panel>
          </State>
          <State label="Switch" half>
            <Panel className="px-4">
              <SwitchRow label="सेव्ह होताच प्रिंट" value={print} onChange={setPrint} />
              <View className="border-t border-border" />
              <SwitchRow label="रक्कम लपवा" value={false} onChange={none} disabled />
            </Panel>
          </State>
          <State label="Radio">
            <Panel className="px-3 py-1">
              <RadioGroup
                label="पेमेंट"
                value={pay}
                onChange={setPay}
                options={[
                  { id: "cash", title: "रोख" },
                  { id: "upi", title: "UPI", hint: "PhonePe, GPay, Paytm" },
                  { id: "credit", title: "उधार" },
                  { id: "cheque", title: "चेक", hint: "लवकरच", disabled: true },
                ]}
              />
            </Panel>
          </State>
        </Stage>
      </Section>

      <Section
        id="chips"
        place={place}
        eyebrow="Selection"
        title="Chips"
        use="Short options you can see all at once. Tap to toggle; the chosen ones turn near-black, so orange stays for actions. Status tags are small read-only labels with a dot, next to an amount. Everything is rectangular with soft corners; only dots and radios are round."
        from="Chip · app.tsx   Tag · blocks.tsx"
      >
        <Stage>
          <State label="Toggle">
            <ChipRow>
              {(
                [
                  ["cash", "रोख"],
                  ["upi", "UPI"],
                  ["credit", "उधार"],
                ] as const
              ).map(([id, title]) => (
                <Chip key={id} title={title} on={modes.includes(id)} onPress={() => toggle(id)} />
              ))}
              <Chip title="चेक" disabled onPress={none} />
            </ChipRow>
          </State>
          <State label="Status tags">
            <View className="flex-row flex-wrap gap-2">
              <Tag title="रोख" tone="success" />
              <Tag title="उधार" tone="warning" />
              <Tag title="थकीत" tone="danger" />
              <Tag title="दर नाही" tone="muted" />
            </View>
          </State>
        </Stage>
      </Section>

      <Section
        id="filters"
        place={place}
        eyebrow="Selection"
        title="Filter chips"
        use="Three or more filters scroll sideways as compact chips, never squeezed into a row of dropdowns. A filter with a choice turns near-black; Clear appears in orange once anything is set."
        from="FilterPillBar · components/blocks.tsx"
      >
        <Stage>
          <View className="w-full px-4">
            <FilterPillBar
              pills={["customer", "material", "payment", "status"].map((id) => ({
                id,
                title: id === "material" ? "खडी 20 मिमी" : t(`trips.${id}`),
                active: id === "material",
                onPress: none,
              }))}
              clear={{ id: "clear", title: t("trips.clear"), active: true, onPress: none }}
            />
          </View>
        </Stage>
      </Section>

      <Section
        id="tabs"
        place={place}
        eyebrow="Selection"
        title="Tabs · Segmented"
        use="Tabs switch between views of one page and can scroll; the active one is bold with an orange bar. Segmented is for two to four equal, short modes: a white thumb on a 40 px tinted track. Neither animates: they are used dozens of times a day."
        from="Tabs · controls.tsx   Segmented · kit.tsx"
      >
        <Stage>
          <State label="Tabs">
            <Panel className="overflow-hidden">
              <Tabs
                value={tab}
                onChange={setTab}
                tabs={[
                  { id: "trips", title: "ट्रिप्स", count: 18 },
                  { id: "payments", title: "पेमेंट", count: 4 },
                  { id: "bills", title: "बिले" },
                  { id: "ledger", title: "खातेवही" },
                ]}
              />
            </Panel>
          </State>
          <State label="Segmented">
            <Segmented
              value={range}
              onChange={setRange}
              options={["today", "yesterday", "week"].map((id) => ({ id, title: t(`trips.${id}`) }))}
            />
          </State>
        </Stage>
      </Section>

      <Section
        id="overlays"
        place={place}
        eyebrow="Feedback"
        title="Dialog · Sheet"
        use="A dialog asks one question that needs an answer, usually before something is removed. A sheet rises from the bottom for a list or a short form. Both close with the back button."
        from="Dialog · controls.tsx   CabinSheet · cabin.tsx"
      >
        <Stage>
          <State label="Dialog" half>
            <CabinButton tone="danger" icon="trash-2" title="ट्रिप हटवा" onPress={() => setDialog(true)} />
          </State>
          <State label="Sheet" half>
            <CabinButton icon="truck" title="वाहन निवडा" onPress={() => setSheet(true)} />
          </State>
        </Stage>
        <Dialog
          open={dialog}
          danger
          icon="trash-2"
          eyebrow="ट्रिप हटवा"
          title="ही ट्रिप हटवायची?"
          message="हटवलेली ट्रिप बिलात आणि खातेवहीत दिसणार नाही."
          summary={[
            { label: "ग्राहक", value: "सुरेश पाटील" },
            { label: "गाडी", value: "MH-20-AT-8766" },
            { label: "रक्कम", value: "₹9,000" },
          ]}
          helper="30 दिवसांपर्यंत कचरापेटीतून परत आणता येईल"
          cancel={{ title: "रद्द करा", onPress: () => setDialog(false) }}
          confirm={{
            title: "हटवा",
            onPress: () => {
              setDialog(false);
              toast({ text: "ट्रिप हटवली", action: { title: "परत आणा", onPress: none } });
            },
          }}
        />
        {sheet && (
          <CabinSheet title="वाहन निवडा" t={t} onClose={() => setSheet(false)}>
            {["MH-20-AT-8766", "MH-20-Z-6666", "MH-21-BH-1290"].map((reg) => (
              <CabinButton key={reg} icon="truck" title={reg} onPress={() => setSheet(false)} />
            ))}
          </CabinSheet>
        )}
      </Section>

      <Section
        id="toast"
        place={place}
        eyebrow="Feedback"
        title="Toast · Snackbar"
        use="A short note after something happened. It rises from the bottom, stays 3 s and never covers the main button. With one action (Undo, Retry) it becomes a snackbar and stays 6 s."
        from="ToastHost + useToast() · components/controls.tsx"
      >
        <Stage>
          <State label="Toast" half>
            <CabinButton
              icon="check-circle"
              title="सेव्ह झाले दाखवा"
              onPress={() => toast({ text: "ट्रिप सेव्ह झाली", tone: "success" })}
            />
          </State>
          <State label="Snackbar" half>
            <CabinButton
              icon="rotate-ccw"
              title="परत आणा दाखवा"
              onPress={() =>
                toast({
                  text: "ट्रिप हटवली",
                  action: {
                    title: "परत आणा",
                    onPress: () => toast({ text: "ट्रिप परत आणली", tone: "success" }),
                  },
                })
              }
            />
          </State>
        </Stage>
      </Section>

      <Section
        id="tooltip"
        place={place}
        eyebrow="Feedback"
        title="Tooltip"
        use="An ⓘ next to a field that needs a line of explanation. Tap to show, tap anywhere to close. There is no hover on a phone, so it never hides anything important."
        from="Tooltip · components/controls.tsx"
      >
        <Stage>
          <Panel className="w-full flex-row items-center gap-2 px-4 py-3">
            <Txt className="font-strong flex-1 text-base">{copy.royalty}</Txt>
            <Tooltip label="माहिती" text="खाणीतून दगड आणताना लागणारा सरकारी पास. ट्रिपसोबत छापला जातो." />
          </Panel>
        </Stage>
      </Section>

      <Section
        id="cards"
        place={place}
        eyebrow="Data"
        title="Cards"
        use="White cards on the grey canvas with a crisp #ECEEF2 hairline and a soft shadow, always in a 2 × 2 grid. Every figure gets a tinted icon badge and a caption, so no card is an empty rectangle."
        from="Panel, KpiCard, KpiGrid · components/blocks.tsx"
      >
        <Stage>
          <View className="w-full">
            <KpiGrid>
              <KpiCard
                icon="trending-up"
                label={t("cabin.todaySales")}
                value="₹1,24,500"
                note="कालपेक्षा +12%"
              />
              <KpiCard icon="truck" label={t("dashboard.tripsToday")} value={18} note="कालपेक्षा +3" />
              <KpiCard icon="layers" label={t("dashboard.brassSold")} value="71" note="खडी 20 मिमी सर्वाधिक" />
              <KpiCard
                icon="users"
                label={t("dashboard.totalUdhari")}
                value="₹25,000"
                note="3 ग्राहकांकडे"
                tone="danger"
              />
            </KpiGrid>
          </View>
        </Stage>
      </Section>

      <Section
        id="ledger"
        place={place}
        eyebrow="Data"
        title="Ledger entries"
        use="Trips and payments grouped under date strips with the day's total. Each entry is a full-width white row read in one glance, with one bold thing: the customer and the amount (coloured by status), then material • vehicle in grey with one status tag, then the time and what is still due."
        from="DateStrip, LedgerEntry · components/blocks.tsx"
      >
        <Stage flush>
          <View className="w-full">
            <TripGroups list={trips.slice(0, 4)} onOpen={none} />
          </View>
        </Stage>
      </Section>

      <Section
        id="table"
        place={place}
        eyebrow="Data"
        title="Data table"
        use="On a phone a table is a ledger list: full-width white rows with a round orange monogram, name and meta, the balance coloured by status (green settled, amber udhar, red overdue) and a ⋮ menu. No column headers. Search ignores spaces and dashes, so “mh 20” finds MH-20-AT-8766. Sort chips order it; long lists grow page by page."
        from="DataTable · controls.tsx   tableRows · core/cabin-ui.ts"
      >
        <Stage flush>
          <View className="w-full">
            <DataTable<Customer>
              rows={customers}
              text={(c) => `${c.name} ${c.place}`}
              row={(c) => ({ ...customerRow(c), onPress: none, onMenu: none })}
              sorts={[
                { id: "due", title: "बाकी", by: (c) => c.due, desc: true },
                { id: "name", title: "नाव", by: (c) => c.name },
                { id: "trips", title: "ट्रिप्स", by: (c) => c.trips, desc: true },
              ]}
              searchLabel="नाव किंवा गाव शोधा"
              empty="काही सापडले नाही"
              countText={(n, total) => `${n} / ${total} ग्राहक`}
              moreText="आणखी दाखवा"
              page={4}
            />
          </View>
        </Stage>
      </Section>

      <Section
        id="nav"
        place={place}
        eyebrow="Data"
        title="Bottom navigation"
        use="A white bar with a soft upward shadow. Four places and New trip in the middle, the one action used all day, as a 48 px orange squircle lifted above the bar. The active tab is larger and orange on a soft orange tile. Switching never slides."
        from="TabBar · components/cabin.tsx"
      >
        <Stage>
          {/* Room above for the lifted New trip button; a phone-width strip so tabs keep their spacing. */}
          <View className="w-full items-center">
            <View className="w-full max-w-[390px] overflow-hidden rounded-b-2xl pt-3">
              <NavBar selected="home" onGo={none} />
            </View>
          </View>
        </Stage>
      </Section>
    </>
  );
}

function customerRow(c: Customer): TableRow {
  return {
    key: c.name,
    title: c.name,
    avatar: monogram(c.name),
    detail: `${c.place} • ${c.trips} ट्रिप्स`,
    amount: rupees(c.due),
    tone: c.overdue ? "danger" : c.due ? "warning" : "success",
  };
}

type Mode = "cash" | "upi" | "credit";
type Trip = {
  id: string;
  day: 0 | 1;
  customer: string;
  vehicle: string;
  material: string;
  mode: Mode;
  amount: number;
  balance?: number;
  overdue?: boolean;
  time: string;
};
const trips: Trip[] = [
  {
    id: "t1",
    day: 0,
    customer: "सुरेश पाटील",
    vehicle: "MH-20-AT-8766",
    material: "खडी 20 मिमी",
    mode: "credit",
    amount: 9_000_00,
    balance: 13_000_00,
    time: "3:04 pm",
  },
  {
    id: "t2",
    day: 0,
    customer: "गणेश कन्स्ट्रक्शन",
    vehicle: "MH-20-Z-6666",
    material: "क्रश सँड",
    mode: "cash",
    amount: 7_200_00,
    time: "2:41 pm",
  },
  {
    id: "t3",
    day: 0,
    customer: "ओम crusher",
    vehicle: "MH-21-BH-1290",
    material: "खडी 10 मिमी",
    mode: "upi",
    amount: 5_400_00,
    time: "1:15 pm",
  },
  {
    id: "t4",
    day: 0,
    customer: "महालक्ष्मी बिल्डर्स",
    vehicle: "MH-20-EE-4410",
    material: "जीएसबी",
    mode: "credit",
    amount: 6_300_00,
    balance: 18_500_00,
    overdue: true,
    time: "11:52 am",
  },
  {
    id: "t5",
    day: 1,
    customer: "राजू जाधव",
    vehicle: "MH-20-CT-2208",
    material: "डस्ट",
    mode: "cash",
    amount: 3_600_00,
    time: "5:20 pm",
  },
  {
    id: "t6",
    day: 1,
    customer: "सुरेश पाटील",
    vehicle: "MH-20-AT-8766",
    material: "खडी 20 मिमी",
    mode: "upi",
    amount: 9_000_00,
    time: "10:08 am",
  },
];
const days = ["आज • 18 डिसेंबर", "काल • 17 डिसेंबर"] as const;
const modeTag = {
  cash: { title: "रोख", tone: "info" },
  upi: { title: "UPI", tone: "info" },
  credit: { title: "उधार", tone: "warning" },
} as const;

function TripEntry({ trip, onPress }: { trip: Trip; onPress: () => void }) {
  return (
    <LedgerEntry
      title={trip.customer}
      detail={`${trip.material} • ${trip.vehicle}`}
      tag={trip.overdue ? { title: "थकीत", tone: "danger" } : modeTag[trip.mode]}
      amount={rupees(trip.amount)}
      tone={trip.overdue ? "danger" : trip.mode === "credit" ? "warning" : "success"}
      {...(trip.balance ? { balance: `बाकी ${rupees(trip.balance)}` } : {})}
      time={trip.time}
      onPress={onPress}
    />
  );
}

function TripGroups({ list, onOpen }: { list: Trip[]; onOpen: (t: Trip) => void }) {
  return (
    <>
      {days.map((title, day) => {
        const rows = list.filter((trip) => trip.day === day);
        if (!rows.length) return null;
        const total = rows.reduce((sum, trip) => sum + trip.amount, 0);
        return (
          <View key={title}>
            <DateStrip title={title} right={rupees(total)} />
            <View className="border-t border-border">
              {rows.map((trip) => (
                <TripEntry key={trip.id} trip={trip} onPress={() => onOpen(trip)} />
              ))}
            </View>
          </View>
        );
      })}
    </>
  );
}

type Screen = "home" | "trips" | "customers" | "trip";

function NavBar({ selected, onGo }: { selected: Screen; onGo: (s: Screen) => void }) {
  return (
    <TabBar
      main={{
        id: "trip",
        testID: "trip",
        title: t("trip.title"),
        icon: "plus",
        selected: selected === "trip",
        onPress: () => onGo("trip"),
      }}
      tabs={(
        [
          ["home", t("cabin.tab.home"), "home"],
          ["trips", t("cabin.tab.trips"), "truck"],
          ["customers", t("nav.customers"), "users"],
          ["more", t("nav.more"), "more-horizontal"],
        ] as const
      ).map(([id, title, icon]) => ({
        id,
        testID: id,
        title,
        icon,
        selected: id === selected,
        onPress: () => id !== "more" && onGo(id),
      }))}
    />
  );
}

// ─── The phone: real screens made only from the kit; the bottom bar switches between them ────────

function Phone() {
  const [screen, setScreen] = useState<Screen>("home");
  return (
    <View className="items-center gap-3">
      <Txt className="font-strong text-xs text-muted-foreground uppercase">{copy.live}</Txt>
      <View
        className="overflow-hidden rounded-[48px] border-[10px] border-foreground bg-card"
        style={{ width: 390, height: 800, boxShadow: "0px 24px 60px rgba(9, 9, 11, 0.25)" }}
      >
        <ToastHost bottom={156}>
          <View className="flex-1 bg-background">
            <View className="h-7 flex-row items-center justify-between bg-card px-6">
              <Txt className="font-strong text-xs text-foreground">{copy.clock}</Txt>
              <View className="h-2.5 w-6 rounded-sm bg-foreground" />
            </View>
            {screen === "trip" ? (
              <NewTripScreen onClose={() => setScreen("home")} />
            ) : (
              <>
                <PlantHeader />
                {screen === "home" && <HomeScreen onGo={setScreen} />}
                {screen === "trips" && <TripsScreen />}
                {screen === "customers" && <CustomersScreen />}
                <NavBar selected={screen} onGo={setScreen} />
              </>
            )}
          </View>
        </ToastHost>
      </View>
      <View className="flex-row gap-1.5">
        {(["home", "trips", "customers", "trip"] as const).map((id) => (
          <Pressable
            key={id}
            onPress={() => setScreen(id)}
            className={`rounded-md border px-2.5 py-1 ${screen === id ? "border-inverse bg-inverse" : "border-input bg-card"}`}
          >
            <Txt
              className={`font-mid text-xs ${screen === id ? "text-inverse-foreground" : "text-muted-foreground"}`}
            >
              {screenNames[id]}
            </Txt>
          </Pressable>
        ))}
      </View>
    </View>
  );
}
const screenNames = { home: "Home", trips: "Trips", customers: "Customers", trip: "New trip" } as const;

function PlantHeader() {
  return (
    <View className="min-h-14 flex-row items-center gap-2.5 border-b border-border bg-card px-4">
      <View className="size-8 items-center justify-center rounded-lg bg-primary">
        <Txt className="font-strong text-base text-primary-foreground">{copy.logo}</Txt>
      </View>
      <View className="flex-1">
        <Txt className="font-mid text-[15px] leading-5">{copy.plant}</Txt>
        <Txt numberOfLines={1} className="text-xs text-subtle">
          {copy.company}
        </Txt>
      </View>
      <StatusPill testID="sync" title="सर्व सेव्ह झाले" tone="success" onPress={none} />
    </View>
  );
}

function HomeScreen({ onGo }: { onGo: (s: Screen) => void }) {
  const toast = useToast();
  const today = trips.filter((trip) => trip.day === 0);
  return (
    <ScrollView className="flex-1" contentContainerClassName="gap-4 pt-4 pb-8">
      <View className="px-4">
        <KpiGrid>
          <KpiCard icon="truck" label={t("dashboard.tripsToday")} value={18} note="कालपेक्षा +3" />
          <KpiCard icon="layers" label={t("dashboard.brassSold")} value="71" note="खडी 20 मिमी सर्वाधिक" />
          <KpiCard
            icon="trending-up"
            label={t("cabin.todaySales")}
            value={rupees(42_500_00)}
            note="18 ट्रिप्स"
          />
          <KpiCard
            icon="users"
            label={t("dashboard.totalUdhari")}
            value={rupees(25_000_00)}
            note="4 थकीत"
            tone="danger"
          />
        </KpiGrid>
      </View>
      <View className="flex-row gap-2 px-4">
        <CabinButton
          tone="primary"
          icon="plus"
          title="नवीन ट्रिप"
          onPress={() => onGo("trip")}
          style={{ flex: 1 }}
        />
        <CabinButton
          tone="soft"
          icon="credit-card"
          title="पेमेंट घ्या"
          onPress={() => toast({ text: "पेमेंट नोंद उघडेल" })}
          style={{ flex: 1 }}
        />
      </View>
      <View>
        <DateStrip title={days[0]} right={`${today.length} ट्रिप्स`} />
        <View className="border-t border-border">
          {today.slice(0, 3).map((trip) => (
            <TripEntry key={trip.id} trip={trip} onPress={() => onGo("trips")} />
          ))}
        </View>
        <View className="px-4 pt-2">
          <CabinButton ghost height={44} title="सर्व ट्रिप्स पहा" onPress={() => onGo("trips")} />
        </View>
      </View>
    </ScrollView>
  );
}

function TripsScreen() {
  const toast = useToast();
  const [tab, setTab] = useState("all");
  const [material, setMaterial] = useState(false);
  const list = trips.filter(
    (trip) =>
      (tab === "all" || (tab === "credit" ? trip.mode === "credit" : trip.mode !== "credit")) &&
      (!material || trip.material === "खडी 20 मिमी"),
  );
  return (
    <>
      <Tabs
        value={tab}
        onChange={setTab}
        tabs={[
          { id: "all", title: "सर्व", count: trips.length },
          { id: "paid", title: "जमा", count: trips.filter((trip) => trip.mode !== "credit").length },
          { id: "credit", title: "उधार", count: trips.filter((trip) => trip.mode === "credit").length },
        ]}
      />
      <ScrollView className="flex-1" contentContainerClassName="pb-8" keyboardShouldPersistTaps="handled">
        <View className="px-4 pt-2 pb-1">
          <FilterPillBar
            pills={["customer", "material", "status"].map((id) => ({
              id,
              title: id === "material" && material ? "खडी 20 मिमी" : t(`trips.${id}`),
              active: id === "material" && material,
              onPress: () => id === "material" && setMaterial(!material),
            }))}
            clear={{
              id: "clear",
              title: t("trips.clear"),
              active: material,
              onPress: () => setMaterial(false),
            }}
          />
        </View>
        {list.length ? (
          <TripGroups list={list} onOpen={(trip) => toast({ text: `${trip.customer} · ट्रिप उघडेल` })} />
        ) : (
          <Txt className="px-4 py-10 text-center text-sm text-subtle">{copy.noTrips}</Txt>
        )}
      </ScrollView>
    </>
  );
}

function CustomersScreen() {
  const toast = useToast();
  const [tab, setTab] = useState("all");
  const rows = customers.filter((c) => (tab === "due" ? c.due > 0 : tab === "overdue" ? c.overdue : true));
  return (
    <View className="flex-1">
      <Tabs
        value={tab}
        onChange={setTab}
        tabs={[
          { id: "all", title: "सर्व", count: customers.length },
          { id: "due", title: "बाकी", count: customers.filter((c) => c.due > 0).length },
          { id: "overdue", title: "थकीत", count: customers.filter((c) => c.overdue).length },
        ]}
      />
      <ScrollView
        className="flex-1"
        contentContainerClassName="gap-4 pt-4 pb-28"
        keyboardShouldPersistTaps="handled"
      >
        <View className="px-4">
          <KpiGrid>
            <KpiCard
              icon="users"
              label="एकूण उधारी"
              value={rupees(25_000_00)}
              note="3 ग्राहकांकडे"
              tone="danger"
            />
            <KpiCard icon="credit-card" label="आज जमा" value={rupees(6_500_00)} note="4 पेमेंट" />
          </KpiGrid>
        </View>
        <DataTable<Customer>
          rows={rows}
          text={(c) => `${c.name} ${c.place}`}
          row={(c) => ({
            ...customerRow(c),
            onPress: () => toast({ text: `${c.name} · खातेवही उघडेल` }),
            onMenu: () => toast({ text: `${c.name} · पर्याय` }),
          })}
          sorts={[
            { id: "due", title: "बाकी", by: (c) => c.due, desc: true },
            { id: "name", title: "नाव", by: (c) => c.name },
          ]}
          searchLabel="ग्राहक शोधा"
          empty="काही सापडले नाही"
          countText={(n, total) => `${n} / ${total} ग्राहक`}
          moreText="आणखी दाखवा"
        />
      </ScrollView>
      <Fab
        icon="user-plus"
        label="नवीन ग्राहक"
        extended
        bottom={24}
        onPress={() =>
          toast({ text: "नवीन ग्राहक जोडला", tone: "success", action: { title: "उघडा", onPress: none } })
        }
      />
    </View>
  );
}

const RATE = 1_800_00;

function NewTripScreen({ onClose }: { onClose: () => void }) {
  const toast = useToast();
  const [customer, setCustomer] = useState<string>();
  const [material, setMaterial] = useState("m0");
  const [brass, setBrass] = useState(0);
  const [mode, setMode] = useState<Mode>("cash");
  const rateLine = `दर • ${rupees(RATE)} / ब्रास`;
  const qtyLine = `${brass} ब्रास`;
  const save = (print: boolean) => {
    toast({ text: print ? "ट्रिप सेव्ह झाली, प्रिंट होत आहे" : "ट्रिप सेव्ह झाली", tone: "success" });
    onClose();
  };
  return (
    <View className="flex-1 bg-card">
      <View className="min-h-14 flex-row items-center gap-2 border-b border-border px-2">
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="बंद करा"
          onPress={onClose}
          className="size-11 items-center justify-center rounded-xl active:bg-muted"
        >
          <Icon name="x" size={22} />
        </Pressable>
        <Txt className="font-strong text-[17px] leading-7">{t("trip.title")}</Txt>
      </View>
      <ScrollView
        className="flex-1"
        contentContainerClassName="gap-5 p-4"
        keyboardShouldPersistTaps="handled"
      >
        <View className="gap-1.5">
          <Txt className="font-mid text-[13px] text-muted-foreground">{copy.customer}</Txt>
          <SelectBox
            icon="user"
            placeholder="ग्राहक निवडा"
            value={customer}
            onPress={() => setCustomer(customer ? undefined : "सुरेश पाटील")}
          />
        </View>
        <View className="gap-1.5">
          <Txt className="font-mid text-[13px] text-muted-foreground">{copy.material}</Txt>
          <ChipRow>
            {materials.slice(0, 4).map((m) => (
              <Chip
                key={m.id}
                role="radio"
                title={m.title}
                on={m.id === material}
                onPress={() => setMaterial(m.id)}
              />
            ))}
          </ChipRow>
        </View>
        <Stepper label="किती ब्रास?" unit="ब्रास" value={brass} onChange={setBrass} presets={[1, 2, 3, 5]} />
        <View className="gap-1.5">
          <Txt className="font-mid text-[13px] text-muted-foreground">{copy.payment}</Txt>
          <Segmented
            value={mode}
            onChange={(id) => setMode(id as Mode)}
            options={[
              { id: "cash", title: "रोख" },
              { id: "upi", title: "UPI" },
              { id: "credit", title: "उधार" },
            ]}
          />
        </View>
        <View className="gap-1.5 rounded-xl border border-border bg-background p-3.5">
          <View className="flex-row justify-between">
            <Txt className="text-sm text-subtle">{rateLine}</Txt>
            <Txt className="text-sm text-subtle">{qtyLine}</Txt>
          </View>
          <View className="flex-row items-center justify-between">
            <Txt className="font-mid text-[15px] text-muted-foreground">{copy.total}</Txt>
            <Txt className="text-xl text-foreground" style={{ fontFamily: "CabinNotoBold" }}>
              {rupees(Math.round(brass * RATE))}
            </Txt>
          </View>
        </View>
      </ScrollView>
      <View className="flex-row gap-2 border-t border-border bg-card px-4 pt-3 pb-4">
        <CabinButton
          tone="soft"
          icon="printer"
          title="सेव्ह + प्रिंट"
          disabled={!brass}
          onPress={() => save(true)}
          style={{ flex: 1 }}
        />
        <CabinButton
          tone="primary"
          icon="check"
          title="सेव्ह करा"
          disabled={!brass}
          onPress={() => save(false)}
          style={{ flex: 1 }}
        />
      </View>
    </View>
  );
}

function StepperDemo() {
  const [brass, setBrass] = useState(2);
  return <Stepper label="किती ब्रास?" unit="ब्रास" value={brass} onChange={setBrass} presets={[1, 2, 3, 5]} />;
}
