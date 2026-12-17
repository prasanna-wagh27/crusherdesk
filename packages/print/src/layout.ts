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

export interface SlipBoulder {
  id: string;
  entryNo: string | null;
  plantName: string;
  plantAddress?: string | null;
  businessName?: string | null;
  deviceAt: string;
  vehicleReg: string;
  /** Null for own quarry. */
  supplierName: string | null;
  transporterName?: string | null;
  billing: "per_ton" | "per_trip";
  /** Supplier's own slip / royalty-weighbridge number. */
  slipNo?: string | null;
  grossKg?: number | null;
  tareKg?: number | null;
  netKg?: number | null;
  tonsMilli?: number | null;
  reprintCount?: number;
  ratePaise?: number | null;
  transportPaise?: number | null;
  amountPaise?: number | null;
  paidNowPaise?: number | null;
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
  pair("challan.vehicle", trip.vehicleReg || t("challan.customerVehicle"));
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

/**
 * The numbered boulder inward slip (Fuel & Boulder spec §3.2): one copy, same bitmap pipeline as a
 * dispatch challan. Reprints are stamped DUPLICATE; amounts print only when `print_amounts` is on and
 * never from a Hide Money device.
 */
export function buildBoulderSlipLayout(
  entry: SlipBoulder,
  settings: Omit<SlipSettings, "copies">,
  profile: PrinterProfile = SAFE_PRINTER,
): SlipLayout {
  if (!entry.entryNo) throw new Error("entry_number_pending");
  const t = translator(settings.challan_lang);
  const showMoney = settings.print_amounts && !settings.hide_money;
  const rows: SlipRow[] = [];
  const pair = (key: string, value: string, bold = false) => {
    rows.push({ type: "pair", label: t(key), value, bold });
  };
  pair("challan.entryNo", entry.entryNo, true);
  pair("challan.date", formatISTDateTime(entry.deviceAt, settings.challan_lang));
  pair("challan.vehicle", entry.vehicleReg);
  pair("challan.supplier", entry.supplierName ?? t("challan.ownQuarry"), true);
  if (entry.transporterName) pair("challan.transporter", entry.transporterName);
  if (entry.slipNo) pair("challan.supplierSlipNo", entry.slipNo);
  rows.push({ type: "rule" });
  if (entry.grossKg != null && entry.tareKg != null) {
    pair("challan.gross", `${entry.grossKg} ${t("units.kg")}`);
    pair("challan.tare", `${entry.tareKg} ${t("units.kg")}`);
    pair("challan.net", `${entry.netKg ?? entry.grossKg - entry.tareKg} ${t("units.kg")}`, true);
  } else if (entry.billing === "per_trip") {
    pair("challan.qty", t("challan.perTrip"), true);
  }
  if (entry.tonsMilli != null && entry.grossKg == null)
    pair("challan.qty", `${formatQuantity(entry.tonsMilli)} ${t("units.ton")}`);
  if (showMoney) {
    rows.push({ type: "rule" });
    if (entry.ratePaise) pair("challan.rate", formatPaise(entry.ratePaise));
    if (entry.transportPaise) pair("challan.transport", formatPaise(entry.transportPaise));
    if (entry.amountPaise != null) pair("challan.total", formatPaise(entry.amountPaise), true);
    if (entry.paidNowPaise) pair("challan.paid", formatPaise(entry.paidNowPaise));
  }
  rows.push(
    { type: "qr", value: entry.id, modules: qrModules(entry.id), quietModules: 4 },
    textRow(t("challan.signature"), false, "center"),
  );
  const heading: SlipRow[] = [textRow(entry.businessName ?? entry.plantName, true, "center")];
  if (entry.businessName) heading.push(textRow(entry.plantName, false, "center"));
  if (entry.plantAddress) heading.push(textRow(entry.plantAddress, false, "center"));
  heading.push(textRow(t("print.boulderIn"), true, "center"));
  if ((entry.reprintCount ?? 0) > 0) heading.push(textRow(t("print.duplicate"), true, "center"));
  return {
    width: profile.width,
    language: settings.challan_lang,
    fonts: ["Noto Sans Devanagari", "Noto Sans"],
    rows: [...heading, { type: "rule" }, ...rows],
  };
}

export function qrModules(value: string) {
  const qr = qrcode(0, "M");
  qr.addData(value);
  qr.make();
  return Array.from({ length: qr.getModuleCount() }, (_, y) =>
    Array.from({ length: qr.getModuleCount() }, (_, x) => qr.isDark(y, x)),
  );
}
