import { computeTotals, DAY_MS, lineAmount, startOfDay } from "./calc";
import { demoGstin, demoPhone } from "./fictional";
import { fyLabel } from "./format";
import type {
  Customer,
  CustomerType,
  Expense,
  Material,
  PartyPass,
  Payment,
  PaymentMode,
  Plant,
  PlantId,
  Purchase,
  RoyaltyPurchase,
  Settings,
  StockEntry,
  Trip,
  TripLine,
  TripStatus,
  Vehicle,
  VehicleOwner,
  Weighing,
} from "./types";

/* ------------------------------------------------------------------ */
/* Deterministic random                                                */
/* ------------------------------------------------------------------ */
function mulberry32(seed: number) {
  let a = seed;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export const COMPANY = {
  name: "Shree Samarth Stone Crusher",
  address: "Gat No. 214, Kharabwadi, Tal. Khed, Dist. Pune – 410501",
  phone: demoPhone(10),
  gstin: demoGstin("ABCFS4821K"),
  owner: "Rajendra Pawar",
};

export const PLANTS: Plant[] = [
  { id: "p1", name: "Plant 1 – Chakan", short: "Chakan", place: "Kharabwadi, Chakan" },
  { id: "p2", name: "Plant 2 – Shikrapur", short: "Shikrapur", place: "Pimple Jagtap, Shikrapur" },
];

export const PLANT_CODE: Record<PlantId, string> = { p1: "CHK", p2: "SKP" };

export const MATERIALS: Material[] = [
  {
    id: "m20",
    key: "m20",
    tonsPerBrass: 4.5,
    defaultRate: 3200,
    mineral: "Stone (Khadi)",
    openingBrass: 420,
    producedPerDayBrass: 52,
  },
  {
    id: "m10",
    key: "m10",
    tonsPerBrass: 4.4,
    defaultRate: 3000,
    mineral: "Stone (Khadi)",
    openingBrass: 310,
    producedPerDayBrass: 34,
  },
  {
    id: "m40",
    key: "m40",
    tonsPerBrass: 4.6,
    defaultRate: 2800,
    mineral: "Stone (Khadi)",
    openingBrass: 180,
    producedPerDayBrass: 14,
  },
  {
    id: "csand",
    key: "csand",
    tonsPerBrass: 4.4,
    defaultRate: 4200,
    mineral: "Crushed Sand",
    openingBrass: 30,
    producedPerDayBrass: 40,
  },
  {
    id: "psand",
    key: "psand",
    tonsPerBrass: 4.3,
    defaultRate: 4500,
    mineral: "Crushed Sand",
    openingBrass: 95,
    producedPerDayBrass: 12,
  },
  {
    id: "murum",
    key: "murum",
    tonsPerBrass: 4.0,
    defaultRate: 1800,
    mineral: "Murum",
    openingBrass: 140,
    producedPerDayBrass: 10,
  },
  {
    id: "gsb",
    key: "gsb",
    tonsPerBrass: 4.5,
    defaultRate: 2200,
    mineral: "Stone (Khadi)",
    openingBrass: 210,
    producedPerDayBrass: 18,
  },
  {
    id: "dust",
    key: "dust",
    tonsPerBrass: 4.2,
    defaultRate: 2000,
    mineral: "Stone Dust",
    openingBrass: 120,
    producedPerDayBrass: 12,
  },
];

const ROLE_PERMS = [
  "viewDashboard",
  "createTrip",
  "editTrip",
  "deleteTrip",
  "viewRates",
  "receivePayment",
  "viewReports",
  "manageSettings",
];

export function defaultSettings(): Settings {
  const yes = (keys: string[]) => Object.fromEntries(ROLE_PERMS.map((k) => [k, keys.includes(k)]));
  return {
    royaltyMode: "per_trip",
    royaltyOnBillDefault: true,
    royaltyRatePerBrass: 600,
    gstByPlant: { p1: false, p2: false },
    gstRate: 5,
    challanFormat: "thermal",
    printLanguage: "mr",
    whatsappAddon: true,
    whatsappAutoSend: false,
    whatsappDailySummary: true,
    whatsappDueReminders: false,
    defaultUnit: "brass",
    openingCash: { p1: 18500, p2: 12000 },
    materialUnits: Object.fromEntries(MATERIALS.map((m) => [m.id, "brass"])),
    permissions: {
      owner: yes(ROLE_PERMS),
      partner: yes(ROLE_PERMS.filter((k) => k !== "manageSettings")),
      accountant: yes(["viewDashboard", "viewRates", "receivePayment", "viewReports", "editTrip"]),
      operator: yes(["createTrip", "viewRates"]),
      staff: yes(["createTrip"]),
    },
  };
}

/* ------------------------------------------------------------------ */
/* Customers                                                           */
/* ------------------------------------------------------------------ */
type CSeed = [name: string, type: CustomerType, city: string, limit: number, days: number, opening: number];
const CUSTOMER_SEEDS: CSeed[] = [
  ["Patil Constructions", "contractor", "Chakan", 800000, 30, 185000],
  ["Jadhav Builders", "builder", "Wagholi", 600000, 30, 142000],
  ["Shinde Infra", "contractor", "Ranjangaon", 1000000, 45, 268000],
  ["Kale RMC", "rmc", "Bhosari", 900000, 15, 96000],
  ["Pawar Developers", "builder", "Moshi", 500000, 30, 78000],
  ["Deshmukh Road Lines", "contractor", "Talegaon", 700000, 30, 212000],
  ["Gaikwad Brothers", "contractor", "Shikrapur", 300000, 21, 64000],
  ["Bhosale Buildcon", "builder", "Alandi", 400000, 30, 51000],
  ["More & Sons", "contractor", "Rajgurunagar", 250000, 15, 118000],
  ["Kulkarni Associates", "builder", "Pimpri", 500000, 30, 36000],
  ["Wagh Earthmovers", "contractor", "Koregaon Bhima", 350000, 21, 92000],
  ["Sawant RMC", "rmc", "Chikhali", 800000, 15, 74000],
  ["Chavan Infra Projects", "contractor", "Sanaswadi", 600000, 30, 158000],
  ["Thorat Constructions", "contractor", "Khed", 200000, 15, 41000],
  ["Kadam Builders", "builder", "Dighi", 300000, 30, 22000],
  ["Jagtap Ready Mix", "rmc", "Bhosari", 700000, 15, 88000],
  ["Salunkhe Housing", "builder", "Charholi", 400000, 30, 57000],
  ["Mane Contractors", "contractor", "Shirur", 250000, 21, 99000],
  ["Dhumal Infra", "contractor", "Ranjangaon", 300000, 30, 0],
  ["Shirke Constructions", "contractor", "Chakan", 350000, 30, 27000],
  ["Lokhande Builders", "builder", "Talawade", 250000, 30, 15000],
  ["Nikam Supply Co.", "contractor", "Wagholi", 150000, 15, 0],
  ["Cash – Walk-in", "cash", "—", 0, 0, 0],
  ["Ganesh Hardware", "cash", "Chakan", 0, 0, 0],
  ["Sai Krupa Traders", "cash", "Shikrapur", 50000, 7, 8000],
];

/* Which materials each customer usually buys */
const CUSTOMER_MIX: Record<string, string[]> = {
  "Patil Constructions": ["m20", "csand", "m10"],
  "Jadhav Builders": ["csand", "psand", "m20"],
  "Shinde Infra": ["gsb", "m40", "murum", "m20"],
  "Kale RMC": ["m20", "m10", "csand"],
  "Sawant RMC": ["m20", "m10", "csand"],
  "Jagtap Ready Mix": ["m20", "csand", "m10"],
  "Deshmukh Road Lines": ["gsb", "m40", "dust"],
  "Wagh Earthmovers": ["murum", "gsb"],
  "Chavan Infra Projects": ["gsb", "m20", "m40"],
};

const TRANSPORTERS = [
  "Om Sai Transport",
  "Balaji Roadlines",
  "Jai Malhar Carriers",
  "Siddhivinayak Logistics",
];
const DRIVERS = [
  "Santosh",
  "Ramesh",
  "Ganesh",
  "Sachin",
  "Vitthal",
  "Dnyaneshwar",
  "Balu",
  "Sunil",
  "Raju",
  "Ashok",
  "Dattatray",
  "Pandurang",
  "Mahesh",
  "Tukaram",
  "Nitin",
];
const SERIES = ["KQ", "EF", "HD", "GT", "BX", "LP", "FZ", "DT", "CU", "JN", "AR", "MS"];

export interface SeedData {
  plants: Plant[];
  materials: Material[];
  customers: Customer[];
  vehicles: Vehicle[];
  trips: Trip[];
  payments: Payment[];
  expenses: Expense[];
  purchases: Purchase[];
  royaltyPurchases: RoyaltyPurchase[];
  partyPasses: PartyPass[];
  weighings: Weighing[];
  stockEntries: StockEntry[];
  settings: Settings;
  challanCounter: Record<PlantId, number>;
  passCounter: number;
}

export function passNumber(n: number, d: Date) {
  const yy = String(d.getFullYear()).slice(2);
  const mm = String(d.getMonth() + 1).padStart(2, "0");
  return `TP${yy}${mm}PUN${String(n).padStart(7, "0")}`;
}

export function challanNumber(plant: PlantId, n: number, d: Date) {
  return `${PLANT_CODE[plant]}/${fyLabel(d)}/${String(n).padStart(4, "0")}`;
}

export function generateSeed(nowInput: Date = new Date()): SeedData {
  const rnd = mulberry32(20261128);
  const pick = <T>(arr: T[]): T => arr[Math.floor(rnd() * arr.length)];
  const between = (a: number, b: number) => a + rnd() * (b - a);
  const now = new Date(nowInput);
  const today0 = startOfDay(now).getTime();
  const iso = (t: number) => new Date(t).toISOString();
  const daysAgo = (n: number, h = 10, m = 0) => {
    const d = new Date(today0 - n * DAY_MS);
    d.setHours(h, m, 0, 0);
    return d.toISOString();
  };
  const settings = defaultSettings();

  /* Customers ------------------------------------------------------ */
  const customers: Customer[] = CUSTOMER_SEEDS.map(([name, type, city, limit, days, opening], i) => {
    const id = `c${String(i + 1).padStart(2, "0")}`;
    const mix = CUSTOMER_MIX[name] ?? (type === "cash" ? ["csand", "m20", "dust"] : ["m20", "csand", "m10"]);
    const discount = type === "rmc" ? 200 : type === "cash" ? -100 : type === "builder" ? 0 : 100;
    const rates =
      type === "cash" && limit === 0
        ? []
        : mix.map((mid) => {
            const m = MATERIALS.find((x) => x.id === mid)!;
            return {
              materialId: mid,
              rate: Math.max(1600, m.defaultRate - discount - Math.round(rnd() * 3) * 50),
              unit: (type === "rmc" && mid !== "csand" ? "ton" : "brass") as "ton" | "brass",
              effectiveFrom: daysAgo(30 + Math.floor(rnd() * 90)),
            };
          });
    // RMC buyers buy by ton: convert rate to per-ton
    for (const r of rates) {
      if (r.unit === "ton") {
        const m = MATERIALS.find((x) => x.id === r.materialId)!;
        r.rate = Math.round(r.rate / m.tonsPerBrass / 5) * 5;
      }
    }
    rnd(); // the old random phone's draw, so the rest of the seeded data stays the same
    return {
      id,
      name,
      type,
      phone: demoPhone(101 + i),
      city,
      // PAN: series, holder type (C company for builders and RMC, F firm for contractors), name initial.
      gstin:
        type === "cash"
          ? undefined
          : demoGstin(
              `${["AAB", "AAC", "ABF", "AAF"][i % 4]}${type === "contractor" ? "F" : "C"}${name[0]}${1200 + i * 37}${"PQRS"[i % 4]}`,
            ),
      creditLimit: limit,
      creditDays: days,
      openingBalance: opening,
      openingDate: daysAgo(18 + Math.floor(rnd() * 50)),
      sites: [],
      rates,
    };
  });

  const byName = (n: string) => customers.find((c) => c.name === n)!;
  const patil = byName("Patil Constructions");
  patil.sites = [
    {
      id: "s1",
      name: "Site 1 – Talegaon Dabhade",
      address: "Om Residency, Talegaon Dabhade",
      distanceKm: 28,
      freightMode: "separate",
      freightAmount: 2500,
    },
    {
      id: "s2",
      name: "Site 2 – Chakan MIDC",
      address: "Plot B-14, Chakan MIDC Phase 2",
      distanceKm: 9,
      freightMode: "included",
      freightAmount: 0,
    },
  ];
  patil.rates.push(
    { materialId: "m20", siteId: "s1", rate: 3650, unit: "brass", effectiveFrom: daysAgo(40) },
    { materialId: "m20", siteId: "s2", rate: 3400, unit: "brass", effectiveFrom: daysAgo(40) },
    { materialId: "csand", siteId: "s2", rate: 4400, unit: "brass", effectiveFrom: daysAgo(25) },
  );
  const jadhav = byName("Jadhav Builders");
  jadhav.sites = [
    {
      id: "s3",
      name: "Wagholi – Jadhav Heights",
      address: "Gat 1180, Wagholi–Kesnand Road",
      distanceKm: 22,
      freightMode: "separate",
      freightAmount: 2200,
    },
  ];
  jadhav.rates.push({
    materialId: "csand",
    siteId: "s3",
    rate: 4300,
    unit: "brass",
    effectiveFrom: daysAgo(20),
  });
  const shinde = byName("Shinde Infra");
  shinde.sites = [
    {
      id: "s4",
      name: "Ranjangaon MIDC Road",
      address: "Ch. 4+200, Ranjangaon MIDC Road",
      distanceKm: 18,
      freightMode: "included",
      freightAmount: 0,
    },
    {
      id: "s5",
      name: "Shikrapur Bypass",
      address: "NH-753F Shikrapur Bypass, Pkg 2",
      distanceKm: 6,
      freightMode: "separate",
      freightAmount: 1200,
    },
  ];
  shinde.rates.push({
    materialId: "gsb",
    siteId: "s4",
    rate: 2300,
    unit: "brass",
    effectiveFrom: daysAgo(35),
  });

  /* Vehicles ------------------------------------------------------- */
  const vehicles: Vehicle[] = [];
  const kinds: [string, number][] = [
    ["Tipper 6W", 2],
    ["Tipper 10W", 3.5],
    ["Tipper 10W", 4],
    ["Hyva 12W", 5],
    ["Tractor trolley", 1],
  ];
  const creditCustomers = customers.filter((c) => c.type !== "cash");
  for (let i = 0; i < 30; i++) {
    const owner: VehicleOwner = i < 8 ? "own" : i < 20 ? "customer" : "transporter";
    const rto = rnd() < 0.55 ? "12" : "14";
    const series = SERIES[i % SERIES.length];
    const num = String(1000 + Math.floor(rnd() * 8999));
    const [kind, cap] = owner === "customer" && i % 5 === 0 ? kinds[4] : kinds[1 + (i % 3)];
    const cust = owner === "customer" ? creditCustomers[(i - 8) % creditCustomers.length] : undefined;
    vehicles.push({
      id: `v${String(i + 1).padStart(2, "0")}`,
      number: `MH ${rto} ${series} ${num}`,
      owner,
      ownerName: owner === "own" ? COMPANY.name : owner === "customer" ? cust!.name : TRANSPORTERS[i % 4],
      customerId: cust?.id,
      kind,
      capacityBrass: cap,
      driver: DRIVERS[i % DRIVERS.length],
    });
  }

  /* Party-wise passes --------------------------------------------- */
  let passCounter = 48213;
  const partyPasses: PartyPass[] = [
    {
      id: "pp1",
      passNo: passNumber(passCounter++, now),
      customerId: shinde.id,
      mineral: "Stone (Khadi)",
      qtyBrass: 60,
      validTill: iso(today0 + 10 * DAY_MS),
      issuedAt: daysAgo(5, 9),
    },
    {
      id: "pp2",
      passNo: passNumber(passCounter++, now),
      customerId: byName("Kale RMC").id,
      mineral: "Stone (Khadi)",
      qtyBrass: 40,
      validTill: iso(today0 + 6 * DAY_MS),
      issuedAt: daysAgo(3, 9),
    },
  ];

  /* Trips ---------------------------------------------------------- */
  const trips: Trip[] = [];
  const counter: Record<PlantId, number> = { p1: 1386, p2: 812 };
  const perDay = [31, 27, 33, 24, 29, 30]; // 6..1 days ago
  const nowMs = now.getTime();
  const todayStart = Math.min(today0 + 6.5 * 3600 * 1000, nowMs - 3 * 3600 * 1000);
  const todayEnd = nowMs - 6 * 60 * 1000;

  const timesFor = (dayOffset: number, count: number) => {
    const out: number[] = [];
    if (dayOffset === 0) {
      for (let i = 0; i < count; i++) {
        const f = (i + rnd() * 0.8) / count;
        out.push(todayStart + f * (todayEnd - todayStart));
      }
    } else {
      const base = today0 - dayOffset * DAY_MS;
      for (let i = 0; i < count; i++) {
        const f = (i + rnd() * 0.8) / count;
        out.push(base + (6.5 + f * 12) * 3600 * 1000);
      }
    }
    return out;
  };

  const schedule: { t: number; day: number }[] = [];
  perDay.forEach((count, idx) => {
    for (const t of timesFor(6 - idx, count)) schedule.push({ t, day: 6 - idx });
  });
  for (const t of timesFor(0, 35)) schedule.push({ t, day: 0 });
  schedule.sort((a, b) => a.t - b.t);

  const weightedCustomers: Customer[] = [];
  for (const c of customers) {
    const w =
      c.type === "cash"
        ? 3
        : ["Patil Constructions", "Shinde Infra", "Kale RMC", "Jadhav Builders"].includes(c.name)
          ? 4
          : 1;
    for (let i = 0; i < w; i++) weightedCustomers.push(c);
  }

  const partyUsed: Record<string, number> = { pp1: 0, pp2: 0 };
  let todayIdx = 0;

  for (const { t, day } of schedule) {
    const plantId: PlantId = rnd() < 0.58 ? "p1" : "p2";
    const customer = pick(weightedCustomers);
    const ownVehicles = vehicles.filter((v) => v.customerId === customer.id);
    const vehicle =
      ownVehicles.length && rnd() < 0.7
        ? pick(ownVehicles)
        : pick(vehicles.filter((v) => v.owner !== "customer"));
    const site = customer.sites.length && rnd() < 0.75 ? pick(customer.sites) : undefined;
    const mix = customer.rates.length
      ? [...new Set(customer.rates.map((r) => r.materialId))]
      : ["csand", "m20", "dust", "m10"];
    const matId = pick(mix);
    const mat = MATERIALS.find((m) => m.id === matId)!;
    const rateInfo = (() => {
      const site_ = site
        ? customer.rates.find((r) => r.materialId === mat.id && r.siteId === site.id)
        : undefined;
      const base = customer.rates.find((r) => r.materialId === mat.id && !r.siteId);
      const r = site_ ?? base;
      if (r) return { rate: r.rate, unit: r.unit };
      return { rate: mat.defaultRate + (customer.type === "cash" ? 100 : 0), unit: "brass" as const };
    })();
    const qtyBrass = vehicle.capacityBrass * (rnd() < 0.8 ? 1 : 0.75);
    const unit = rateInfo.unit;
    const qty = unit === "ton" ? Math.round(qtyBrass * mat.tonsPerBrass * 100) / 100 : qtyBrass;
    const lines: TripLine[] = [
      { materialId: mat.id, qty, unit, rate: rateInfo.rate, rateUnit: rateInfo.unit, amount: 0 },
    ];
    // ~8% trips carry a second material
    if (rnd() < 0.08 && vehicle.capacityBrass >= 3.5) {
      const second = MATERIALS.find((m) => m.id === (mat.id === "csand" ? "m20" : "csand"))!;
      lines[0].qty = Math.round((lines[0].qty / 2) * 100) / 100;
      const r = customer.rates.find((x) => x.materialId === second.id && !x.siteId);
      lines.push({
        materialId: second.id,
        qty: Math.round((qtyBrass / 2) * 100) / 100,
        unit: "brass",
        rate: r && r.unit === "brass" ? r.rate : second.defaultRate,
        rateUnit: "brass",
        amount: 0,
      });
    }
    for (const l of lines) l.amount = lineAmount(l, MATERIALS.find((m) => m.id === l.materialId)!);

    const freightMode = site?.freightMode ?? (rnd() < 0.25 ? "separate" : "included");
    const freightAmount =
      freightMode === "separate" ? (site?.freightAmount ?? Math.round(between(8, 20)) * 100) : 0;
    const discount = rnd() < 0.1 ? Math.round(between(1, 5)) * 100 : 0;

    // Royalty
    let royalty: Trip["royalty"];
    const created = new Date(t);
    const partyPass = partyPasses.find(
      (p) =>
        p.customerId === customer.id &&
        new Date(p.issuedAt).getTime() < t &&
        partyUsed[p.id] + qtyBrass <= p.qtyBrass,
    );
    if (partyPass && rnd() < 0.85) {
      partyUsed[partyPass.id] += qtyBrass;
      royalty = {
        passNo: partyPass.passNo,
        vehicleNo: vehicle.number,
        mineral: partyPass.mineral,
        qtyBrass,
        validTill: partyPass.validTill,
        source: "party",
        partyPassId: partyPass.id,
        onBill: false,
        amount: Math.round(qtyBrass * settings.royaltyRatePerBrass),
      };
    } else if (rnd() < (customer.type === "cash" ? 0.45 : 0.82)) {
      royalty = {
        passNo: passNumber(passCounter++, created),
        vehicleNo: vehicle.number,
        mineral: mat.mineral,
        qtyBrass: Math.ceil(qtyBrass),
        validTill: iso(t + (site ? 6 : 4) * 3600 * 1000),
        source: rnd() < 0.7 ? "scan" : "manual",
        onBill: rnd() < 0.8,
        amount: Math.round(Math.ceil(qtyBrass) * settings.royaltyRatePerBrass),
      };
    }

    const totals = computeTotals({ lines, freightMode, freightAmount, discount, royalty, gstRate: 0 });

    // Payment
    let paymentMode: PaymentMode;
    const r = rnd();
    if (customer.type === "cash" && customer.creditLimit === 0) paymentMode = r < 0.6 ? "cash" : "upi";
    else paymentMode = r < 0.2 ? "cash" : r < 0.35 ? "upi" : r < 0.88 ? "credit" : "partial";
    const paidAmount =
      paymentMode === "partial" ? Math.round((totals.total * between(0.3, 0.6)) / 1000) * 1000 : 0;

    // Weight: weighbridge reading on ~65% trips
    const hasWeight = rnd() < 0.65;
    const tons = lines.reduce((s, l) => {
      const m = MATERIALS.find((x) => x.id === l.materialId)!;
      return s + (l.unit === "ton" ? l.qty : l.qty * m.tonsPerBrass);
    }, 0);
    const tareKg = Math.round(between(6800, 11500) / 10) * 10;
    const weight = hasWeight
      ? {
          tareKg,
          grossKg: tareKg + Math.round((tons * 1000) / 10) * 10,
          netKg: Math.round((tons * 1000) / 10) * 10,
          manual: false,
        }
      : undefined;

    const status: TripStatus =
      day >= 3
        ? "ledgered"
        : day >= 1
          ? rnd() < 0.7
            ? "invoiced"
            : "ledgered"
          : rnd() < 0.6
            ? "checked"
            : "open";

    counter[plantId]++;
    const trip: Trip = {
      id: `t${trips.length + 1}`,
      challanNo: challanNumber(plantId, counter[plantId], created),
      plantId,
      createdAt: iso(t),
      vehicleId: vehicle.id,
      customerId: customer.id,
      siteId: site?.id,
      lines,
      freightMode,
      freightAmount,
      discount,
      royalty,
      gst: 0,
      subtotal: totals.subtotal,
      total: totals.total,
      paymentMode,
      paidAmount,
      paidVia: rnd() < 0.7 ? "cash" : "upi",
      weight,
      status,
      edits: [],
      createdBy: rnd() < 0.85 ? "operator" : "owner",
      printCount: 1,
    };

    if (day === 0) {
      // Flags for the attention card
      if (todayIdx === 6 || todayIdx === 17 || todayIdx === 27) {
        trip.weight = {
          tareKg,
          grossKg: tareKg + Math.round((tons * 1000) / 10) * 10,
          netKg: Math.round((tons * 1000) / 10) * 10,
          manual: true,
        };
      }
      if (todayIdx === 9) {
        const old = trip.lines[0].rate;
        trip.lines[0].rate = old - 200;
        trip.lines[0].amount = lineAmount(trip.lines[0], mat);
        const tt = computeTotals({
          lines: trip.lines,
          freightMode,
          freightAmount,
          discount,
          royalty,
          gstRate: 0,
        });
        trip.subtotal = tt.subtotal;
        trip.total = tt.total;
        trip.edits.push({
          at: iso(t + 40 * 60 * 1000),
          by: "owner",
          reason: "Rate negotiated by customer on phone",
          change: `Rate ₹${old} → ₹${old - 200}`,
        });
      }
      if (todayIdx === 21) {
        const oldQty = trip.lines[0].qty;
        trip.lines[0].qty = Math.round(oldQty * 0.875 * 100) / 100;
        trip.lines[0].amount = lineAmount(trip.lines[0], mat);
        const tt = computeTotals({
          lines: trip.lines,
          freightMode,
          freightAmount,
          discount,
          royalty,
          gstRate: 0,
        });
        trip.subtotal = tt.subtotal;
        trip.total = tt.total;
        trip.edits.push({
          at: iso(t + 25 * 60 * 1000),
          by: "operator",
          reason: "Typing mistake in quantity",
          change: `Qty ${oldQty} → ${trip.lines[0].qty} ${trip.lines[0].unit}`,
        });
      }
      if (todayIdx === 14) {
        trip.deletedAt = iso(t + 12 * 60 * 1000);
        trip.deleteReason = "Duplicate entry – same vehicle entered twice";
      }
      todayIdx++;
    }

    trips.push(trip);
    vehicle.lastUsedAt = trip.createdAt;
  }

  /* Payments ------------------------------------------------------- */
  const payments: Payment[] = [];
  const payers: [string, number, number, "cash" | "upi" | "cheque", PlantId][] = [
    ["Patil Constructions", 6, 150000, "cheque", "p1"],
    ["Shinde Infra", 5, 200000, "cheque", "p2"],
    ["Jadhav Builders", 4, 75000, "upi", "p1"],
    ["Kale RMC", 4, 50000, "upi", "p1"],
    ["Deshmukh Road Lines", 3, 100000, "cheque", "p1"],
    ["Gaikwad Brothers", 3, 25000, "cash", "p2"],
    ["Chavan Infra Projects", 2, 80000, "upi", "p2"],
    ["Pawar Developers", 2, 40000, "upi", "p1"],
    ["Jagtap Ready Mix", 1, 60000, "cheque", "p1"],
    ["Sawant RMC", 1, 45000, "upi", "p1"],
    ["Wagh Earthmovers", 0, 20000, "cash", "p2"],
    ["Bhosale Buildcon", 0, 30000, "upi", "p1"],
    ["Mane Contractors", 0, 15000, "cash", "p2"],
  ];
  payers.forEach(([name, d, amount, mode, plantId], i) => {
    payments.push({
      id: `pay${i + 1}`,
      customerId: byName(name).id,
      plantId,
      date:
        d === 0 ? iso(Math.max(todayStart, nowMs - (i + 1) * 47 * 60 * 1000)) : daysAgo(d, 11 + (i % 6), 15),
      amount,
      mode,
      reference:
        mode === "cheque"
          ? `Chq ${400100 + i * 17} · SBI`
          : mode === "upi"
            ? `UPI ${612000 + i * 311}`
            : undefined,
    });
  });
  payments.push({
    id: "pay-adv1",
    customerId: byName("Dhumal Infra").id,
    plantId: "p2",
    date: daysAgo(2, 12),
    amount: 50000,
    mode: "upi",
    reference: "Advance for GSB supply",
    isAdvance: true,
  });

  /* Expenses ------------------------------------------------------- */
  const todayAt = (h: number, m: number) => {
    const d = new Date(today0);
    d.setHours(h, m, 0, 0);
    return iso(Math.min(d.getTime(), nowMs - 10 * 60 * 1000));
  };
  const expenses: Expense[] = [
    {
      id: "e1",
      plantId: "p1",
      date: todayAt(8, 10),
      category: "diesel",
      amount: 8500,
      note: "Loader (JCB 3DX) – 90 L",
      billPhoto: "seed",
    },
    {
      id: "e2",
      plantId: "p1",
      date: todayAt(10, 30),
      category: "tea",
      amount: 350,
      note: "Tea & snacks – drivers",
    },
    {
      id: "e3",
      plantId: "p2",
      date: todayAt(9, 0),
      category: "labour",
      amount: 4800,
      note: "Daily wages – 8 workers",
    },
    {
      id: "e4",
      plantId: "p2",
      date: todayAt(11, 45),
      category: "repairs",
      amount: 3750,
      note: "Conveyor belt joint",
    },
    {
      id: "e5",
      plantId: "p1",
      date: daysAgo(1, 17),
      category: "labour",
      amount: 6000,
      note: "Daily wages – 10 workers",
    },
    {
      id: "e6",
      plantId: "p1",
      date: daysAgo(2, 15),
      category: "repairs",
      amount: 2400,
      note: "Jaw plate bolt welding",
      billPhoto: "seed",
    },
    { id: "e7", plantId: "p2", date: daysAgo(1, 9), category: "diesel", amount: 5200, note: "Genset – 55 L" },
    { id: "e8", plantId: "p2", date: daysAgo(3, 16), category: "tea", amount: 280, note: "Tea – staff" },
  ];

  /* Purchases (boulders) ----------------------------------------- */
  const purchases: Purchase[] = [
    {
      id: "pu1",
      plantId: "p1",
      date: daysAgo(6, 10),
      supplier: "Balaji Quarry, Kadus",
      item: "Boulder",
      qtyTon: 180,
      rate: 520,
      amount: 93600,
    },
    {
      id: "pu2",
      plantId: "p2",
      date: daysAgo(5, 12),
      supplier: "Mhaske Stone Suppliers",
      item: "Boulder",
      qtyTon: 140,
      rate: 540,
      amount: 75600,
    },
    {
      id: "pu3",
      plantId: "p1",
      date: daysAgo(3, 11),
      supplier: "Balaji Quarry, Kadus",
      item: "Boulder",
      qtyTon: 200,
      rate: 520,
      amount: 104000,
    },
    {
      id: "pu4",
      plantId: "p2",
      date: daysAgo(1, 14),
      supplier: "Kanifnath Minerals",
      item: "Boulder",
      qtyTon: 120,
      rate: 560,
      amount: 67200,
    },
  ];

  /* Royalty bought ------------------------------------------------ */
  const used =
    trips
      .filter((t) => !t.deletedAt && t.royalty && t.royalty.source !== "party")
      .reduce((s, t) => s + t.royalty!.qtyBrass, 0) + partyPasses.reduce((s, p) => s + p.qtyBrass, 0);
  const balanceTarget = 72;
  const royaltyPurchases: RoyaltyPurchase[] = [
    {
      id: "rp1",
      date: daysAgo(7, 10),
      qtyBrass: Math.max(0, Math.round(used + balanceTarget - 500)),
      amount: Math.max(0, Math.round(used + balanceTarget - 500)) * settings.royaltyRatePerBrass,
      reference: "Opening balance",
    },
    {
      id: "rp2",
      date: daysAgo(4, 11),
      qtyBrass: 500,
      amount: 500 * settings.royaltyRatePerBrass,
      reference: "Mahakhanij challan GRN 26110483",
    },
  ];

  /* Weighbridge: trucks inside right now ------------------------- */
  const inside = vehicles.filter((v) => v.owner !== "customer").slice(2, 5);
  const weighings: Weighing[] = inside.map((v, i) => {
    const tareAt = iso(nowMs - (14 + i * 23) * 60 * 1000);
    const tareKg = 7200 + ((i * 1370) % 3800);
    const done = i === 2;
    return {
      id: `w${i + 1}`,
      plantId: i === 1 ? "p2" : "p1",
      vehicleId: v.id,
      tareKg,
      tareAt,
      grossKg: done ? tareKg + 13460 : undefined,
      grossAt: done
        ? iso(Math.min(nowMs - 4 * 60 * 1000, new Date(tareAt).getTime() + 18 * 60 * 1000))
        : undefined,
      manual: false,
    };
  });

  /* Stock: production entered each day ---------------------------- */
  const stockEntries: StockEntry[] = [];
  const elapsed = Math.min(1, Math.max(0.2, (nowMs - today0 - 7 * 3600 * 1000) / (11 * 3600 * 1000)));
  for (const m of MATERIALS) {
    for (let d = 6; d >= 0; d--) {
      const factor = d === 0 ? elapsed : 0.85 + ((d * 7 + m.openingBrass) % 30) / 100;
      stockEntries.push({
        id: `se-${m.id}-${d}`,
        materialId: m.id,
        date: d === 0 ? iso(Math.max(today0, nowMs - 60 * 60 * 1000)) : daysAgo(d, 19),
        qtyBrass: Math.round(m.producedPerDayBrass * factor),
        kind: "production",
        note: d === 0 ? "Morning shift" : "Day production",
      });
    }
  }

  return {
    plants: PLANTS,
    materials: MATERIALS.map((m) => ({ ...m })),
    customers,
    vehicles,
    trips,
    payments,
    expenses,
    purchases,
    royaltyPurchases,
    partyPasses,
    weighings,
    stockEntries,
    settings,
    challanCounter: counter,
    passCounter,
  };
}
