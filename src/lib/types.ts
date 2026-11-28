export type PlantId = "p1" | "p2";
export type PlantFilter = PlantId | "all";
export type Unit = "brass" | "ton";
export type Lang = "en" | "mr" | "hi";
export type Role = "owner" | "operator";
export type PaymentMode = "cash" | "upi" | "credit" | "partial";
export type TripStatus = "open" | "checked" | "invoiced" | "ledgered";
export type CustomerType = "contractor" | "builder" | "rmc" | "cash";
export type VehicleOwner = "own" | "customer" | "transporter";
export type ExpenseCategory = "diesel" | "labour" | "tea" | "repairs" | "electricity" | "other";

export interface Plant {
  id: PlantId;
  name: string;
  short: string;
  place: string;
}

export interface Material {
  id: string;
  /** i18n key under materials.* */
  key: string;
  tonsPerBrass: number;
  defaultRate: number;
  /** mineral name as printed on a DigiTP pass */
  mineral: string;
  openingBrass: number;
  producedPerDayBrass: number;
}

export interface Site {
  id: string;
  name: string;
  address: string;
  distanceKm: number;
  freightMode: "included" | "separate";
  freightAmount: number;
}

export interface Rate {
  materialId: string;
  siteId?: string;
  rate: number;
  unit: Unit;
  effectiveFrom: string;
}

export interface Customer {
  id: string;
  name: string;
  type: CustomerType;
  phone: string;
  city: string;
  gstin?: string;
  creditLimit: number;
  creditDays: number;
  openingBalance: number;
  openingDate: string;
  sites: Site[];
  rates: Rate[];
}

export interface Vehicle {
  id: string;
  number: string;
  owner: VehicleOwner;
  ownerName: string;
  customerId?: string;
  kind: string;
  capacityBrass: number;
  driver: string;
  lastUsedAt?: string;
}

export interface TripLine {
  materialId: string;
  qty: number;
  unit: Unit;
  rate: number;
  rateUnit: Unit;
  amount: number;
}

export interface RoyaltyInfo {
  passNo: string;
  vehicleNo: string;
  mineral: string;
  qtyBrass: number;
  validTill: string;
  source: "scan" | "manual" | "party";
  partyPassId?: string;
  onBill: boolean;
  amount: number;
}

export interface WeightInfo {
  tareKg: number;
  grossKg: number;
  netKg: number;
  manual: boolean;
}

export interface TripEdit {
  at: string;
  by: Role;
  reason: string;
  change: string;
}

export interface Trip {
  id: string;
  challanNo: string;
  plantId: PlantId;
  createdAt: string;
  vehicleId: string;
  customerId: string;
  siteId?: string;
  lines: TripLine[];
  freightMode: "included" | "separate";
  freightAmount: number;
  discount: number;
  royalty?: RoyaltyInfo;
  gst: number;
  subtotal: number;
  total: number;
  paymentMode: PaymentMode;
  paidAmount: number;
  paidVia: "cash" | "upi";
  weight?: WeightInfo;
  photo?: string;
  status: TripStatus;
  edits: TripEdit[];
  deletedAt?: string;
  deleteReason?: string;
  createdBy: Role;
  pendingSync?: boolean;
  printCount: number;
}

export interface Payment {
  id: string;
  customerId: string;
  plantId: PlantId;
  date: string;
  amount: number;
  mode: "cash" | "upi" | "cheque";
  reference?: string;
  isAdvance?: boolean;
}

export interface Expense {
  id: string;
  plantId: PlantId;
  date: string;
  category: ExpenseCategory;
  amount: number;
  note: string;
  billPhoto?: string;
}

export interface Purchase {
  id: string;
  plantId: PlantId;
  date: string;
  supplier: string;
  item: string;
  qtyTon: number;
  rate: number;
  amount: number;
}

export interface RoyaltyPurchase {
  id: string;
  date: string;
  qtyBrass: number;
  amount: number;
  reference: string;
}

export interface PartyPass {
  id: string;
  passNo: string;
  customerId: string;
  mineral: string;
  qtyBrass: number;
  validTill: string;
  issuedAt: string;
}

export interface Settings {
  royaltyMode: "per_trip" | "per_customer" | "off";
  royaltyOnBillDefault: boolean;
  royaltyRatePerBrass: number;
  gstByPlant: Record<PlantId, boolean>;
  gstRate: number;
  challanFormat: "thermal" | "a4";
  printLanguage: Lang;
  whatsappAddon: boolean;
  whatsappAutoSend: boolean;
  whatsappDailySummary: boolean;
  whatsappDueReminders: boolean;
  defaultUnit: Unit;
  permissions: Record<string, Record<string, boolean>>;
  openingCash: Record<PlantId, number>;
  materialUnits: Record<string, Unit>;
}

/** One truck on the weighbridge: tare on the way in, gross on the way out */
export interface Weighing {
  id: string;
  plantId: PlantId;
  vehicleId: string;
  tareKg: number;
  tareAt: string;
  grossKg?: number;
  grossAt?: string;
  manual: boolean;
  tripId?: string;
}

/** Production added to stock, or a manual correction */
export interface StockEntry {
  id: string;
  materialId: string;
  date: string;
  qtyBrass: number;
  kind: "production" | "adjust";
  note: string;
}
