import type { ClientRow, LocalDatabase } from "@crusherdesk/local-db";
import type { SlipTrip } from "@crusherdesk/print";
import {
  AppError,
  businessDateIST,
  challanSeriesPrefix,
  convertQty,
  FREIGHT_PAYEES,
  type FreightPayee,
  lookupRate,
  netKg,
  newId,
  normalizeReg,
  priceTrip,
  type RateCandidate,
  UNIT_CODES,
  type UnitCode,
} from "@crusherdesk/shared";
import { readLocalRow, stageNewTrip, stageOperation } from "@crusherdesk/sync";

export interface Vehicle {
  id: string;
  reg: string;
  tare: number | null;
  capacity: number | null;
}
export interface Party {
  phone?: string | null;
  address?: string | null;
  id: string;
  name: string;
  gst: number;
  state: string | null;
  credit: "ok" | "warn" | "block";
}
export interface Material {
  id: string;
  name: string;
  unit: UnitCode;
  factor: number;
  rate: number | null;
  gst: number | null;
  royalty: number | null;
}
export interface Plant {
  id: string;
  name: string;
  address: string | null;
  code: string;
  mode: "weighbridge" | "brass_only";
  state: string | null;
  gst: boolean;
  royaltyMode: string;
  billRoyalty: boolean;
  printAmounts: boolean;
  language: "mr" | "hi" | "en";
  paper: string;
  copies: number;
  defaultUnit?: UnitCode;
  photoRequired?: Record<string, boolean>;
  boulderIntake?: boolean;
  boulderSlipPrint?: boolean;
  /** Boulder typed in brass is saved as tons: 1 brass = this many tons x1000 (plant setting, default 4.5 t). */
  boulderTonsPerBrassMilli?: number;
  rejectedLoadTracking?: boolean;
}
export interface Hint {
  reg: string;
  vehicleId: string | null;
  partyId: string;
  partyName: string;
  siteId: string | null;
  siteName: string | null;
  materialId: string;
}
type Line = { material: Material; quantity: string };
type Method = "cash" | "upi";
type Pass = { id: string; no: string };
export interface Draft {
  vehicle: Vehicle | null;
  reg: string;
  /** The customer came in their own truck: no vehicle number. */
  customerVehicle?: boolean;
  newVehicleOwner?: "own" | "customer" | undefined;
  party: Party | null;
  site: { id: string; name: string } | null;
  material: Material | null;
  gross: string;
  tare: string;
  brass: string;
  extras: Line[];
  freight: string;
  freightBasis?: "fixed" | "per_unit" | "per_ton_km";
  freightBilled?: boolean;
  freightUnit?: UnitCode;
  freightKm?: string;
  freightPayee?: FreightPayee;
  transporter?: string;
  discount: string;
  gate: string;
  method: Method;
  pass: Pass | null;
}
export const emptyDraft = (): Draft => ({
  vehicle: null,
  reg: "",
  party: null,
  site: null,
  material: null,
  gross: "",
  tare: "",
  brass: "",
  extras: [],
  freight: "",
  discount: "",
  gate: "",
  method: "cash",
  pass: null,
});

/**
 * Required photos still missing, the one rule the Save button and the save share. A required photo is
 * waived while storage pauses photos (the server flags it); an optional one never blocks.
 */
export function missingPhotos(input: {
  draft: Pick<Draft, "gate">;
  required: { trip?: boolean; payment?: boolean } | undefined;
  photosAllowed: boolean;
  photo?: string;
  gatePhoto?: string;
}) {
  const { draft, required, photosAllowed } = input;
  return {
    trip: !!required?.trip && photosAllowed && !input.photo,
    gate: !!draft.gate && !!required?.payment && photosAllowed && !input.gatePhoto,
  };
}

/** Where a half-filled trip waits, per plant, so a lock, × or plant switch doesn't lose it. */
export const draftKey = (plantId: string) => `cabin.tripDraft:${plantId}`;

export const draftStarted = (draft: Draft) =>
  Boolean(
    draft.reg ||
      draft.customerVehicle ||
      draft.party ||
      draft.material ||
      draft.gross ||
      draft.brass ||
      draft.extras.length ||
      draft.freight ||
      draft.discount ||
      draft.gate,
  );

export const packDraft = (draft: Draft, day: string, id?: string) => JSON.stringify({ day, draft, id });

/** The kept draft's identity for the same business day; a camera photo recovered later must match it. */
export function draftIdOf(raw: string | undefined, day: string) {
  try {
    const saved = JSON.parse(raw ?? "") as { day?: unknown; id?: unknown };
    return saved?.day === day && typeof saved.id === "string" ? saved.id : undefined;
  } catch {
    return undefined;
  }
}

const text = (value: unknown) => (typeof value === "string" ? value : "");

/**
 * Brings back the same business day's unfinished trip. Vehicle, customer and materials are looked up
 * again by id so names, rates and credit are today's; anything since removed is left empty.
 * A royalty pass is not restored, because it may have been used on another trip meanwhile.
 */
export function unpackDraft(
  raw: string | undefined,
  day: string,
  data: { vehicles: Vehicle[]; parties: Party[]; materials: Material[] },
): Draft | null {
  if (!raw) return null;
  let saved: { day?: unknown; draft?: Partial<Record<keyof Draft, unknown>> };
  try {
    saved = JSON.parse(raw);
  } catch {
    return null;
  }
  const old = saved?.draft;
  if (saved?.day !== day || !old || typeof old !== "object") return null;
  const id = (value: unknown) =>
    value && typeof value === "object" && "id" in value && typeof value.id === "string"
      ? value.id
      : undefined;
  const material = (value: unknown) => data.materials.find((m) => m.id === id(value)) ?? null;
  const party = data.parties.find((p) => p.id === id(old.party)) ?? null;
  const site =
    party && old.site && typeof old.site === "object" && id(old.site) && "name" in old.site
      ? { id: id(old.site)!, name: text(old.site.name) }
      : null;
  const draft: Draft = {
    ...emptyDraft(),
    vehicle: data.vehicles.find((v) => v.id === id(old.vehicle)) ?? null,
    reg: text(old.reg),
    newVehicleOwner:
      old.newVehicleOwner === "own" || old.newVehicleOwner === "customer" ? old.newVehicleOwner : undefined,
    customerVehicle: old.customerVehicle === true && !text(old.reg),
    party,
    site,
    material: material(old.material),
    gross: text(old.gross),
    tare: text(old.tare),
    brass: text(old.brass),
    extras: Array.isArray(old.extras)
      ? old.extras.flatMap((line: unknown) => {
          const found = material(
            line && typeof line === "object" && "material" in line ? line.material : null,
          );
          const quantity = line && typeof line === "object" && "quantity" in line ? text(line.quantity) : "";
          return found ? [{ material: found, quantity }] : [];
        })
      : [],
    freight: text(old.freight),
    discount: text(old.discount),
    gate: text(old.gate),
    method: old.method === "upi" ? "upi" : "cash",
  };
  const pick = <V extends string>(value: unknown, allowed: readonly V[]) =>
    allowed.find((option) => option === value);
  draft.freightBasis = pick(old.freightBasis, ["fixed", "per_unit", "per_ton_km"] as const);
  draft.freightUnit = pick(old.freightUnit, UNIT_CODES);
  draft.freightPayee = pick(old.freightPayee, FREIGHT_PAYEES);
  if (typeof old.freightKm === "string") draft.freightKm = old.freightKm;
  if (typeof old.transporter === "string") draft.transporter = old.transporter;
  if (typeof old.freightBilled === "boolean") draft.freightBilled = old.freightBilled;
  return draftStarted(draft) ? draft : null;
}

/**
 * Picks the vehicle (or a typed plate) and keeps what was already chosen. Only the vehicle's own tare
 * comes with it: customer, material and quantity are always chosen by the operator, never pre-filled.
 */
export function selectVehicle(
  vehicle: Vehicle | null,
  registration: string,
  draft: Draft = emptyDraft(),
  owner?: Draft["newVehicleOwner"],
): Draft {
  return {
    ...draft,
    vehicle,
    reg: normalizeReg(vehicle?.reg ?? registration),
    customerVehicle: false,
    newVehicleOwner: vehicle ? undefined : owner,
    tare: vehicle?.tare?.toString() ?? "",
  };
}

export function selectParty(
  draft: Draft,
  party: Party,
  material: Material | null,
  site: Draft["site"] = null,
) {
  return { ...draft, party, site, material };
}

/** Paise as a price field shows it ("2800.50"), in integer math; `decimal(…, 2)` reads it back. */
export function rupees(paise: number) {
  return `${Math.trunc(paise / 100)}.${String(paise % 100).padStart(2, "0")}`;
}

export type MaterialForm = { nameMr: string; nameEn: string; unit: UnitCode; price: string };
/**
 * Sync payload of the phone's material form, or null while it cannot be saved. A new material gets
 * this plant and every field (a blank price starts at 0). An edit sends the name (the server needs it)
 * and only what changed, so a phone that has not synced yet never rewinds the owner's unit or price.
 * A comma is read as the decimal point (some Android keypads only offer one).
 */
export function materialPayload(
  form: MaterialForm,
  stored: { nameEn: string | null; unit: UnitCode; rate: number } | undefined,
  plantId: string,
): Record<string, unknown> | null {
  const typed = form.price.trim().replace(",", ".");
  const paise = typed ? decimal(typed, 2) : undefined;
  const nameMr = form.nameMr.trim();
  // An edit shows the stored price, so a blank field is a mistake rather than "keep it".
  if (!nameMr || paise === null || (stored && paise === undefined)) return null;
  const nameEn = form.nameEn.trim() || null;
  if (!stored)
    return {
      plant_id: plantId,
      name_mr: nameMr,
      name_en: nameEn,
      sell_unit: form.unit,
      ...(paise === undefined ? {} : { default_rate_paise: paise }),
    };
  return {
    name_mr: nameMr,
    ...(nameEn !== stored.nameEn ? { name_en: nameEn } : {}),
    ...(form.unit !== stored.unit ? { sell_unit: form.unit } : {}),
    ...(paise !== undefined && paise !== stored.rate ? { default_rate_paise: paise } : {}),
  };
}

export function decimal(value: string, scale: 0 | 1 | 2 | 3) {
  if (!/^\d+(?:\.\d+)?$/.test(value)) return null;
  const [integer, fraction = ""] = value.split(".");
  if (fraction.length > scale) return null;
  const scaled = Number(integer + fraction.padEnd(scale, "0"));
  return Number.isSafeInteger(scaled) ? scaled : null;
}

export function appendDigit(value: string, key: string, scale: 0 | 2 | 3) {
  if (key === "⌫") return value.slice(0, -1);
  if (key === ".") return scale > 0 && !value.includes(".") ? `${value || "0"}.` : value;
  if (
    !/^\d$/.test(key) ||
    value.length >= 10 ||
    ((value.split(".")[1]?.length ?? 0) >= scale && value.includes("."))
  )
    return value;
  return value === "0" ? key : value + key;
}

export function measured(draft: Draft, mode: Plant["mode"]) {
  const gross = decimal(draft.gross, 0);
  const tare = decimal(draft.tare, 0);
  if (mode === "brass_only") return { gross: null, tare: null, net: null, brass: decimal(draft.brass, 3) };
  const net = gross && tare && gross > tare ? netKg(gross, tare) : null;
  return {
    gross,
    tare,
    net,
    brass: net && draft.material ? convertQty(net, "ton", "brass", draft.material.factor) : null,
  };
}

/** The weighbridge net (kg = ton milli) in the plant's default unit, for the cabin readout. */
export function netInUnit(net: number | null, plant: Pick<Plant, "defaultUnit">, material: Material | null) {
  return net && material ? convertQty(net, "ton", plant.defaultUnit ?? "brass", material.factor) : null;
}

/** priceTrip, with a discount bigger than the bill turned into a message the cabin can show. */
function priceOrExplain(input: Parameters<typeof priceTrip>[0]) {
  try {
    return priceTrip(input);
  } catch (error) {
    if (
      error instanceof AppError &&
      Array.isArray(error.details.keys) &&
      error.details.keys.includes("discount_out_of_range")
    )
      throw new TripIssue("cabin.discountTooBig");
    throw error;
  }
}

export class TripIssue extends Error {
  constructor(readonly key: string) {
    super(key);
  }
}
const checkedAmount = (input: string) => {
  const amount = input ? decimal(input, 2) : 0;
  if (amount === null) throw new TripIssue("cabin.invalid");
  return amount;
};

export interface Receipt {
  id: string;
  plantId: string;
  traceId: string;
  payload: ClientRow;
  slip: SlipTrip;
  status: "entered" | "printed";
  reprints: number;
  seriesId: string;
}
type Candidate = RateCandidate & { materialId: string };

type TripInput = {
  draft: Draft;
  plant: Plant;
  hideMoney: boolean;
  canOverrideCredit: boolean;
  /** False for members who trip at the set rates only (operators): any typed discount is dropped. */
  canDiscount?: boolean;
  rates: readonly Candidate[];
  now: Date;
  id?: string;
  traceId?: string;
};
/** The preview shares the save calculation but allocates no IDs or records. */
export function quoteTrip(input: TripInput) {
  const { draft, plant, hideMoney, now } = input;
  const { party, material, vehicle } = draft;
  const reg = draft.customerVehicle ? "" : normalizeReg(draft.reg);
  if ((!reg && !draft.customerVehicle) || !party || !material) throw new TripIssue("cabin.incomplete");
  if (party.credit === "block" && !input.canOverrideCredit) throw new TripIssue("cabin.creditBlock");
  const quantity = measured(draft, plant.mode);
  const mainQuantity = plant.mode === "weighbridge" ? quantity.net : quantity.brass;
  if (!mainQuantity) throw new TripIssue("cabin.invalidWeight");
  const deviceAt = now.toISOString();
  const businessDate = businessDateIST(now);
  const gst = plant.gst && party.gst === 1;
  const royalty = plant.royaltyMode !== "off";
  const unit = plant.defaultUnit ?? "brass";
  const mainUnit = plant.mode === "weighbridge" ? "ton" : unit;
  const lines = [
    { material, raw: mainQuantity, unit: mainUnit as UnitCode },
    // Extra lines are typed in the plant's default unit, like the main quantity of a brass-only plant.
    ...draft.extras.map((line) => ({ material: line.material, raw: decimal(line.quantity, 3), unit })),
  ];
  const details = lines.map((line) => {
    if (!line.raw) throw new TripIssue("cabin.invalidWeight");
    const thisMaterial = line.material;
    const qty = convertQty(line.raw, line.unit, thisMaterial.unit, thisMaterial.factor);
    if (qty <= 0) throw new TripIssue("cabin.invalidWeight");
    const match = hideMoney
      ? null
      : lookupRate(
          input.rates.filter((r) => r.materialId === thisMaterial.id),
          {
            businessDate,
            plantId: plant.id,
            partyId: party.id,
            siteId: draft.site?.id ?? null,
          },
        );
    const rate = match?.ratePaise ?? thisMaterial.rate ?? 0;
    return { ...line, qty, rate, rateType: match?.type ?? ("ex_plant" as const) };
  });
  const discount = hideMoney || input.canDiscount === false ? 0 : checkedAmount(draft.discount);
  const freight = hideMoney ? 0 : checkedAmount(draft.freight);
  const basis = draft.freightBasis ?? "fixed";
  const km = basis === "per_ton_km" ? decimal(draft.freightKm ?? "", 1) : null;
  const payee = draft.freightPayee ?? "own";
  const billed = draft.freightBilled ?? true;
  // Say which freight field is missing; a generic "check the fields" left operators guessing.
  if (freight && basis === "per_ton_km" && !km) throw new TripIssue("cabin.freightKm");
  if (freight && payee === "transporter" && !draft.transporter)
    throw new TripIssue("cabin.freightTransporter");
  const paid = checkedAmount(draft.gate);
  const price = hideMoney
    ? null
    : priceOrExplain({
        items: details.map((v) => ({
          qtyMilli: v.qty,
          unit: v.material.unit,
          rateType: v.rateType,
          ratePaise: v.rate,
          gstBp: v.material.gst ?? 0,
          royaltyRatePaise: v.material.royalty,
          tonsPerBrassMilli: v.material.factor,
        })),
        discountPaise: discount,
        gst,
        interState: party.state !== null && party.state !== plant.state,
        freight: {
          basis: freight ? basis : "none",
          billed: freight > 0 && billed,
          amountPaise: basis === "fixed" ? freight : undefined,
          ratePaise: basis === "fixed" ? undefined : freight,
          unit: draft.freightUnit ?? "ton",
          kmX10: km,
        },
        royaltyAsBillLine: plant.billRoyalty,
      });
  const payMode: NonNullable<SlipTrip["payMode"]> = !paid
    ? "credit"
    : price && paid < price.totalPaise
      ? "partial"
      : draft.method;
  return {
    gst,
    royalty,
    price,
    details,
    party,
    vehicle,
    reg,
    quantity,
    discount,
    freight,
    basis,
    km,
    payee,
    billed,
    paid,
    payMode,
    deviceAt,
    businessDate,
  };
}
export function prepareTrip(input: TripInput) {
  const { draft, plant, hideMoney } = input;
  const {
    gst,
    royalty,
    price,
    details,
    party,
    vehicle,
    reg,
    quantity,
    discount,
    freight,
    basis,
    km,
    payee,
    billed,
    paid,
    payMode,
    deviceAt,
    businessDate,
  } = quoteTrip(input);
  const id = input.id ?? newId();
  const traceId = input.traceId ?? newId();
  const payload: ClientRow = {
    plant_id: plant.id,
    vehicle_id: vehicle?.id,
    vehicle_reg: vehicle || !reg ? undefined : reg,
    vehicle_owner: vehicle || !reg ? undefined : draft.newVehicleOwner,
    customer_vehicle: reg ? undefined : true,
    party_id: party.id,
    site_id: draft.site?.id,
    gross_kg: quantity.gross ?? undefined,
    tare_kg: quantity.tare ?? undefined,
    items: details.map((v) => ({ id: newId(), material_id: v.material.id, qty_milli: v.raw, unit: v.unit })),
    discount_paise: discount,
    freight: freight
      ? {
          basis,
          billed,
          payee,
          transporter_id: payee === "transporter" ? draft.transporter : undefined,
          amount_paise: basis === "fixed" ? freight : undefined,
          rate_paise: basis === "fixed" ? undefined : freight,
          km_x10: basis === "per_ton_km" ? km : undefined,
          unit: basis === "per_unit" ? (draft.freightUnit ?? "ton") : undefined,
        }
      : undefined,
    pay_mode: payMode,
    paid_now_paise: paid,
    royalty_pass_id: plant.royaltyMode === "per_trip" ? draft.pass?.id : undefined,
    device_at: deviceAt,
    status: "entered",
    reprint_count: 0,
  };
  const slip: SlipTrip = {
    id,
    challanNo: null,
    plantName: plant.name,
    plantAddress: plant.address,
    deviceAt,
    vehicleReg: reg,
    partyName: party.name,
    siteName: draft.site?.name,
    grossKg: quantity.gross,
    tareKg: quantity.tare,
    netKg: quantity.net,
    royaltyPassNo: plant.royaltyMode === "per_trip" ? draft.pass?.no : undefined,
    items: details.map((v, i) => ({
      materialName: v.material.name,
      qtyMilli: v.qty,
      unit: v.material.unit,
      ...(!hideMoney ? { ratePaise: v.rate, totalPaise: price?.items[i]?.totalPaise } : {}),
    })),
    ...(price
      ? {
          totalPaise: price.totalPaise,
          cgstPaise: price.cgstPaise,
          sgstPaise: price.sgstPaise,
          igstPaise: price.igstPaise,
          discountPaise: discount,
          royaltyLinePaise: price.royaltyLinePaise,
          freightBilled: price.freight.billed,
          freightAmountPaise: price.freight.amountPaise,
          payMode,
          paidNowPaise: paid,
        }
      : {}),
  };
  return {
    id,
    traceId,
    payload,
    slip,
    businessDate,
    prefix: challanSeriesPrefix(plant.code, gst, royalty),
    method: draft.method,
    paid,
  };
}

export function saveTrip(
  db: LocalDatabase,
  deviceCode: string,
  input: Parameters<typeof prepareTrip>[0] & {
    gateId?: string;
    proof?: string[];
    gateProof?: string[];
    /** Required photos waived because storage paused photos; the server flags them for the owner. */
    photoSkipped?: { trip: boolean; gate: boolean };
  },
) {
  const trip = prepareTrip(input);
  const seriesId =
    db.one<{ id: string }>(
      "SELECT id FROM challan_series WHERE prefix = ? AND deleted_at IS NULL",
      trip.prefix,
    )?.id ??
    db.one<{ series_id: string }>(
      "SELECT series_id FROM local_number_blocks WHERE prefix = ? LIMIT 1",
      trip.prefix,
    )?.series_id ??
    ""; // A plant settings change may introduce a series that has never been allocated on this device.
  const receipt: Receipt = {
    id: trip.id,
    traceId: trip.traceId,
    plantId: input.plant.id,
    seriesId,
    slip: trip.slip,
    payload: trip.payload,
    status: "entered",
    reprints: 0,
  };
  stageNewTrip(
    db,
    {
      entityId: trip.id,
      seriesId,
      deviceCode,
      traceId: trip.traceId,
      payload: {
        ...trip.payload,
        proof_ids: input.proof,
        ...(input.photoSkipped?.trip ? { photo_skipped: true } : {}),
      },
      optimisticRow: {
        id: trip.id,
        plantId: input.plant.id,
        businessDate: trip.businessDate,
        vehicleReg: trip.slip.vehicleReg || null,
        partyId: trip.payload.party_id,
        partyName: trip.slip.partyName,
      },
      afterStage(challanNo) {
        receipt.slip.challanNo = challanNo;
        receipt.payload.challan_no = challanNo;
        db.run(
          "INSERT INTO cabin_receipts (id, plant_id, saved_at, data) VALUES (?, ?, ?, ?)",
          receipt.id,
          receipt.plantId,
          receipt.slip.deviceAt,
          JSON.stringify(receipt),
        );
        if (trip.paid)
          stageOperation(
            db,
            {
              entity: "payments",
              entityId: input.gateId ?? newId(),
              action: "upsert",
              traceId: trip.traceId,
              payload: {
                plant_id: input.plant.id,
                party_id: trip.payload.party_id,
                direction: "in",
                method: trip.method,
                amount_paise: trip.paid,
                trip_id: trip.id,
                proof_ids: [...(input.proof ?? []), ...(input.gateProof ?? [])],
                ...(input.photoSkipped?.gate ? { photo_skipped: true } : {}),
                device_at: trip.slip.deviceAt,
              },
            },
            input.now,
          );
      },
    },
    input.now,
  );
  return receipt;
}

export function receiptOf(db: LocalDatabase, id: string): Receipt | null {
  const stored = db.one<{ data: string }>("SELECT data FROM cabin_receipts WHERE id = ?", id);
  const trip = readLocalRow(db, "trips", id);
  if (!trip || trip.deletedAt || ["cancelled", "rejected"].includes(String(trip.status))) return null;
  const saved = stored ? (JSON.parse(stored.data) as Receipt) : undefined;
  const items = db.all<SlipTrip["items"][number]>(
    `SELECT material_name AS materialName, qty_milli AS qtyMilli, unit, rate_paise AS ratePaise, total_paise AS totalPaise
      FROM trip_items WHERE trip_id = ? AND deleted_at IS NULL ORDER BY created_at, id`,
    id,
  );
  if (saved && !items.length) {
    saved.slip.challanNo = typeof trip.challanNo === "string" ? trip.challanNo : saved.slip.challanNo;
    saved.status = trip.status === "entered" ? "entered" : "printed";
    saved.reprints = typeof trip.reprintCount === "number" ? trip.reprintCount : saved.reprints;
    return saved;
  }
  if (typeof trip.plantId !== "string" || typeof trip.deviceAt !== "string") return null;
  const plant = db.row("plants", trip.plantId);
  const pass =
    typeof trip.royaltyPassId === "string" ? db.row("royalty_passes", trip.royaltyPassId) : undefined;
  const number = (key: string) => (typeof trip[key] === "number" ? (trip[key] as number) : null);
  return {
    id,
    plantId: trip.plantId,
    traceId: saved?.traceId ?? "",
    payload: saved?.payload ?? {},
    seriesId: String(trip.seriesId ?? ""),
    status: trip.status === "entered" ? "entered" : "printed",
    reprints: number("reprintCount") ?? 0,
    slip: {
      id,
      plantName: String(plant?.name ?? saved?.slip.plantName ?? ""),
      plantAddress: typeof plant?.address === "string" ? plant.address : null,
      challanNo: typeof trip.challanNo === "string" ? trip.challanNo : null,
      deviceAt: trip.deviceAt,
      vehicleReg: String(trip.vehicleReg ?? ""),
      partyName: String(trip.partyName ?? ""),
      siteName: typeof trip.siteName === "string" ? trip.siteName : null,
      royaltyPassNo: typeof pass?.passNo === "string" ? pass.passNo : null,
      grossKg: number("grossKg"),
      tareKg: number("tareKg"),
      netKg: number("netKg"),
      discountPaise: number("discountPaise"),
      totalPaise: number("totalPaise"),
      paidNowPaise: number("paidNowPaise"),
      cgstPaise: number("cgstPaise"),
      sgstPaise: number("sgstPaise"),
      igstPaise: number("igstPaise"),
      royaltyLinePaise: number("royaltyLinePaise"),
      freightAmountPaise: number("freightAmountPaise"),
      freightBilled: trip.freightBilled === true,
      payMode: trip.payMode as SlipTrip["payMode"],
      items,
    },
  };
}

export function recordPrint(db: LocalDatabase, receipt: Receipt, traceId: string, now = new Date()) {
  db.transaction(() => {
    const current = receiptOf(db, receipt.id);
    if (!current) return;
    const count = current.status === "printed" ? Math.min(99, current.reprints + 1) : 0;
    const status = readLocalRow(db, "trips", current.id)?.status;
    stageOperation(
      db,
      {
        entity: "trips",
        entityId: current.id,
        action: "upsert",
        traceId,
        payload: { print_only: true },
        optimisticRow: { status: status === "entered" ? "printed" : status, reprintCount: count },
      },
      now,
    );
  });
}
