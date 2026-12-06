import { formatISTDateTime, formatPaise, formatQuantity, type Language, translator } from "@crusherdesk/i18n";
import type { UnitCode } from "@crusherdesk/shared";
import qrcode from "qrcode-generator";
import { type PrinterProfile, SAFE_PRINTER } from "./profiles.ts";

export type SlipRow =
  | { type: "text"; text: string; align: "left" | "center"; bold: boolean }
  | { type: "pair"; label: string; value: string; bold: boolean }
  | { type: "rule" }
  | { type: "qr"; value: string; modules: boolean[][]; quietModules: 4 };

export interface SlipLayout {
  width: 384 | 576;
  language: Language;
  fonts: readonly ["Noto Sans Devanagari", "Noto Sans"];
  rows: SlipRow[];
}

export interface SlipSettings {
  print_amounts: boolean;
  challan_lang: Language;
  copies: number;
  hide_money: boolean;
}

export interface SlipTrip {
  id: string;
  challanNo: string | null;
  plantName: string;
  plantAddress?: string | null;
  businessName?: string | null;
  deviceAt: string;
  vehicleReg: string;
  partyName: string;
  siteName?: string | null;
  reprintCount?: number;
  royaltyPassNo?: string | null;
  royaltyValidTill?: string | null;
  items: readonly {
    materialName: string;
    qtyMilli: number;
    unit: UnitCode;
    ratePaise?: number | null;
    totalPaise?: number | null;
  }[];
  freightBilled?: boolean;
  freightAmountPaise?: number | null;
  royaltyLinePaise?: number | null;
  discountPaise?: number | null;
  totalPaise?: number | null;
  paidNowPaise?: number | null;
  cgstPaise?: number | null;
  sgstPaise?: number | null;
  igstPaise?: number | null;
  payMode?: "cash" | "upi" | "credit" | "partial";
  grossKg?: number | null;
  tareKg?: number | null;
  netKg?: number | null;
}

const copies = ["print.original", "print.customerCopy", "print.transportCopy"] as const;
const textRow = (text: string, bold = false, align: "left" | "center" = "left"): SlipRow => ({
  type: "text",
  text,
  bold,
  align,
});

export function buildSlipLayouts(
  trip: SlipTrip,
  settings: SlipSettings,
  profile: PrinterProfile = SAFE_PRINTER,
): SlipLayout[] {
  if (!trip.challanNo) throw new Error("challan_number_pending");
  if (!Number.isInteger(settings.copies) || settings.copies < 1 || settings.copies > copies.length)
    throw new RangeError("Invalid print copy count");

  const t = translator(settings.challan_lang);
  const showMoney = settings.print_amounts && !settings.hide_money;
  const rows: SlipRow[] = [];
  const pair = (key: string, value: string, bold = false) => {
    rows.push({ type: "pair", label: t(key), value, bold });
  };
  pair("challan.challanNo", trip.challanNo, true);
  pair("challan.date", formatISTDateTime(trip.deviceAt, settings.challan_lang));
  pair("challan.vehicle", trip.vehicleReg);
  pair("challan.customer", trip.partyName, true);
  if (trip.siteName) pair("challan.site", trip.siteName);
  rows.push({ type: "rule" });
  for (const item of trip.items) {
    rows.push(textRow(item.materialName, true));
    pair("challan.qty", `${formatQuantity(item.qtyMilli)} ${t(`units.${item.unit}`)}`);
    if (showMoney) {
      if (item.ratePaise != null) pair("challan.rate", formatPaise(item.ratePaise));
      if (item.totalPaise != null) pair("challan.amount", formatPaise(item.totalPaise));
    }
  }
  for (const [key, weight] of [
    ["gross", trip.grossKg],
    ["tare", trip.tareKg],
    ["net", trip.netKg],
  ] as const) {
    if (weight != null) pair(`challan.${key}`, `${weight} ${t("units.kg")}`, key === "net");
  }
  if (trip.royaltyPassNo) {
    pair("challan.pass", trip.royaltyPassNo);
    if (trip.royaltyValidTill)
      pair("challan.validTill", formatISTDateTime(trip.royaltyValidTill, settings.challan_lang));
  }
  if (showMoney) {
    rows.push({ type: "rule" });
    if (trip.freightBilled && trip.freightAmountPaise)
      pair("challan.freight", formatPaise(trip.freightAmountPaise));
    if (trip.discountPaise) pair("challan.discount", formatPaise(-trip.discountPaise));
    if (trip.royaltyLinePaise) pair("challan.royalty", formatPaise(trip.royaltyLinePaise));
    for (const [key, tax] of [
      ["CGST", trip.cgstPaise],
      ["SGST", trip.sgstPaise],
      ["IGST", trip.igstPaise],
    ] as const)
      if (tax) pair(key, formatPaise(tax));
    if (trip.totalPaise != null) pair("challan.total", formatPaise(trip.totalPaise), true);
    if (trip.payMode) pair("challan.paymentMode", t(`payment.${trip.payMode}`));
    if (trip.paidNowPaise) pair("challan.paid", formatPaise(trip.paidNowPaise));
  }

  const modules = qrModules(trip.id);
  rows.push(
    { type: "qr", value: trip.id, modules, quietModules: 4 },
    textRow(t("challan.signature"), false, "center"),
  );

  const heading: SlipRow[] = [textRow(trip.businessName ?? trip.plantName, true, "center")];
  if (trip.businessName) heading.push(textRow(trip.plantName, false, "center"));
  if (trip.plantAddress) heading.push(textRow(trip.plantAddress, false, "center"));
  heading.push(textRow(t("challan.delivery"), true, "center"));
  if ((trip.reprintCount ?? 0) > 0) heading.push(textRow(t("print.duplicate"), true, "center"));

  return copies.slice(0, settings.copies).map((copy) => ({
    width: profile.width,
    language: settings.challan_lang,
    fonts: ["Noto Sans Devanagari", "Noto Sans"],
    rows: [...heading, textRow(t(copy), true, "center"), { type: "rule" }, ...rows],
  }));
}

export function qrModules(value: string) {
  const qr = qrcode(0, "M");
  qr.addData(value);
  qr.make();
  return Array.from({ length: qr.getModuleCount() }, (_, y) =>
    Array.from({ length: qr.getModuleCount() }, (_, x) => qr.isDark(y, x)),
  );
}
