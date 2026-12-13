/**
 * Real screenshots for the marketing site (apps/site). Starts the real API, worker and web app on a
 * throwaway database, fills it with a fictional crusher's month of trading through the API (so every
 * total is computed by the product itself), and captures the screens with Playwright.
 *
 *   TEST_DATABASE_ADMIN_URL=postgres://… TEST_WEB_VALKEY_URL=redis://…/14 \
 *     node apps/web/scripts/marketing-screenshots.ts apps/site/public/screens
 *
 * Every business, person and vehicle here is invented.
 */
import { type ChildProcess, spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createDb, schema, withTenantWrite } from "@crusherdesk/db";
import { createTestDatabase } from "@crusherdesk/db/testing";
import { buildSlipLayouts, PRINTER_PROFILES } from "@crusherdesk/print";
import { newId } from "@crusherdesk/shared";
import { chromium, type Page } from "@playwright/test";
import { createAccount } from "../../api/src/admin/create-account.ts";
import { createAuth } from "../../api/src/auth.ts";

const OUT = resolve(process.argv[2] ?? "screens");
const WEB = "http://127.0.0.1:5191";
const API = "http://127.0.0.1:3111";
const PASSWORD = "Marketing-shots-2026";
const OWNER = "+919890012345";
const DAYS = 30;

// Seeded random numbers: the same screenshots on every run.
let seed = 20261211;
const rnd = () => {
  seed = (seed * 1664525 + 1013904223) % 2 ** 32;
  return seed / 2 ** 32;
};
const pick = <T>(list: readonly T[]) => list[Math.floor(rnd() * list.length)]!;

const MATERIALS = [
  { nameMr: "खडी २० मिमी", nameEn: "Aggregate 20 mm", rate: 3_400, weight: 5 },
  { nameMr: "खडी १० मिमी", nameEn: "Aggregate 10 mm", rate: 3_200, weight: 3 },
  { nameMr: "क्रश सँड", nameEn: "Crush sand", rate: 4_600, weight: 4 },
  { nameMr: "डस्ट", nameEn: "Stone dust", rate: 1_600, weight: 2 },
  { nameMr: "जीएसबी", nameEn: "GSB", rate: 1_400, weight: 1 },
] as const;

const CUSTOMERS = [
  "Deshmukh Constructions",
  "Shinde Infra Projects",
  "Jadhav Ready Mix",
  "Kale Developers",
  "Pawar Road Works",
  "Gaikwad Brothers",
  "Sai Krupa Builders",
  "More Enterprises",
  "Om Sai Concrete",
  "Bhosale Housing",
] as const;

/** A customer who has not paid all month, on short credit terms, so the dashboard has a real overdue line. */
const SLOW_PAYER = "Om Sai Concrete";
const SLOW_PAYER_CREDIT_DAYS = 12;

const VEHICLES = [
  ["MH14HG4521", 9_800],
  ["MH12QW7730", 11_200],
  ["MH14KL2209", 10_400],
  ["MH42B8812", 8_900],
  ["MH14JP0617", 12_100],
  ["MH12RT5590", 9_300],
  ["MH16AY3104", 10_800],
  ["MH14GD9935", 11_600],
] as const;

async function waitFor(url: string) {
  for (let i = 0; i < 400; i++) {
    if (
      await fetch(url)
        .then((r) => r.ok)
        .catch(() => false)
    )
      return;
    await new Promise((r) => setTimeout(r, 150));
  }
  throw new Error(`Timed out waiting for ${url}`);
}

async function api(
  path: string,
  token: string,
  body?: unknown,
  extra: Record<string, string> = {},
  method = body === undefined ? "GET" : "POST",
) {
  const res = await fetch(`${API}${path}`, {
    method,
    headers: {
      authorization: `Bearer ${token}`,
      "content-type": "application/json",
      ...extra,
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`${path} → ${res.status} ${text}`);
  return text ? JSON.parse(text) : {};
}

const istDate = (daysAgo: number) =>
  new Date(Date.now() + 5.5 * 3600_000 - daysAgo * 86_400_000).toISOString().slice(0, 10);

async function main() {
  const valkey = process.env.TEST_WEB_VALKEY_URL;
  if (!valkey) throw new Error("Set TEST_WEB_VALKEY_URL");
  await mkdir(OUT, { recursive: true });
  const db = await createTestDatabase();
  const dir = await mkdtemp(join(tmpdir(), "crusherdesk-shots-"));
  const children: ChildProcess[] = [];
  const start = (path: string, vars: Record<string, string>, ...args: string[]) => {
    const child = spawn(process.execPath, [fileURLToPath(new URL(path, import.meta.url)), ...args], {
      cwd: fileURLToPath(new URL("..", import.meta.url)),
      env: { ...process.env, ...vars },
      stdio: ["ignore", "ignore", "inherit"],
    });
    children.push(child);
    return child;
  };
  const secret = randomBytes(32).toString("hex");
  const env = {
    NODE_ENV: "test",
    DATABASE_URL: db.appUrl,
    DIAG_DATABASE_URL: db.diagUrl,
    VALKEY_URL: valkey,
    PUBLIC_API_URL: WEB,
    CORS_ORIGINS: WEB,
    BETTER_AUTH_SECRET: secret,
    FILES_ROOT: join(dir, "files"),
    SUPPORT_ROOT: join(dir, "support"),
    PORT: "3111",
    HOST: "127.0.0.1",
    LOG_LEVEL: "warn",
    SYNC_PUSH_PER_SEC: "1000",
    RATE_LIMIT_PER_MIN: "100000",
  };
  try {
    // 1. The company, its masters and an owner, the way Outgrid onboarding creates them.
    const handle = createDb({ connectionString: db.appUrl });
    const auth = createAuth({
      db: handle.db,
      baseURL: WEB,
      secret,
      trustedOrigins: [WEB],
      production: false,
    });
    const account = await createAccount(
      { db: handle.db, auth },
      {
        accountName: "Shree Vighnaharta Stone Crusher",
        language: "en",
        ownerName: "Sanjay Kadam",
        ownerPhone: OWNER,
        ownerPassword: PASSWORD,
        plantName: "Chakan",
        plantCode: "CK",
        plan: "single_plant",
        status: "active",
      },
    );
    const { accountId, plantId } = account;
    const materials: { id: string; weight: number }[] = [];
    const customers: string[] = [];
    const vehicles: { id: string; tare: number }[] = [];
    await withTenantWrite(handle.db, accountId, async (tx) => {
      for (const m of MATERIALS) {
        const id = newId();
        materials.push({ id, weight: m.weight });
        await tx.insert(schema.materials).values({
          id,
          accountId,
          nameMr: m.nameMr,
          nameEn: m.nameEn,
          tonsPerBrassMilli: 4_500,
          defaultRatePaise: m.rate * 100,
        });
      }
      for (const [i, name] of CUSTOMERS.entries()) {
        const id = newId();
        customers.push(id);
        await tx.insert(schema.parties).values({
          id,
          accountId,
          type: "customer",
          name,
          phone: `+9198${String(22_000_000 + i * 731_457).padStart(8, "0")}`,
          creditDays: name === SLOW_PAYER ? SLOW_PAYER_CREDIT_DAYS : i % 3 === 0 ? 15 : 30,
          creditLimitPaise: (i % 2 === 0 ? 5 : 3) * 100_000_00,
          creditPolicy: "warn",
        });
      }
      for (const [regNo, tare] of VEHICLES) {
        const id = newId();
        vehicles.push({ id, tare });
        await tx.insert(schema.vehicles).values({
          id,
          accountId,
          regNo,
          tareKg: tare,
          ownerType: "hired",
          pucUntil: istDate(-40),
          insuranceUntil: istDate(-200),
          fitnessUntil: istDate(-9),
        });
      }
    });
    await handle.close();

    // 2. Real API, PDF worker and web app.
    start("../../api/src/server.ts", env);
    await waitFor(`${API}/readyz`);
    start("../../worker/src/worker.ts", env);
    start(
      "../node_modules/vite/bin/vite.js",
      { API_PROXY: API, NODE_ENV: "development" },
      "--host",
      "127.0.0.1",
      "--port",
      "5191",
      "--strictPort",
    );
    await waitFor(WEB);

    // 3. A month of trips through POST /v1/trips: the product prices, numbers and posts them.
    const signIn = await fetch(`${API}/v1/auth/sign-in/phone-number`, {
      method: "POST",
      headers: { "content-type": "application/json", origin: WEB },
      body: JSON.stringify({ phoneNumber: OWNER, password: PASSWORD }),
    });
    const token = signIn.headers.get("set-auth-token");
    if (!token) throw new Error(`sign-in failed: ${signIn.status}`);
    const device = await api("/v1/devices/register", token, { platform: "web" });
    const h = { "x-device-id": device.id };
    const weighted = materials.flatMap((m) => Array(m.weight).fill(m.id) as string[]);
    const slowPayer = customers[CUSTOMERS.indexOf(SLOW_PAYER)]!;
    const dated: { id: string; daysAgo: number; party: string }[] = [];
    const due = new Map<string, number>(); // credit sales not yet collected, per customer
    for (let daysAgo = DAYS; daysAgo >= 0; daysAgo--) {
      const count = daysAgo === 0 ? 26 : 14 + Math.floor(rnd() * 14);
      for (let k = 0; k < count; k++) {
        const v = pick(vehicles);
        const drawn = customers[Math.min(customers.length - 1, Math.floor(rnd() ** 1.6 * customers.length))]!;
        // The month's first truck is the slow payer's, and they buy only on credit, so their oldest due is a month old.
        const first = daysAgo === DAYS && k === 0;
        const party = first ? slowPayer : drawn;
        // A multiple of 9 kg converts to whole milli-brass (4.5 t per brass), so the gate
        // payment below equals the trip total exactly.
        const netKg = 9 * (1_200 + Math.round(rnd() * 1_600));
        const material = pick(weighted);
        const drawnMode = rnd() < 0.62 ? "credit" : rnd() < 0.55 ? "cash" : "upi";
        const mode = party === slowPayer ? "credit" : drawnMode;
        const totalPaise =
          (((netKg * 2) / 9) * MATERIALS[materials.findIndex((m) => m.id === material)]!.rate) / 10;
        const res = await api(
          "/v1/trips",
          token,
          {
            plant_id: plantId,
            vehicle_id: v.id,
            party_id: party,
            gross_kg: v.tare + netKg,
            tare_kg: v.tare,
            items: [{ material_id: material }],
            pay_mode: mode,
            ...(mode === "credit" ? {} : { gate_payment: { method: mode, amount_paise: totalPaise } }),
          },
          h,
        );
        dated.push({ id: res.trip.id, daysAgo, party });
        if (mode === "credit") due.set(party, (due.get(party) ?? 0) + totalPaise);
        if (daysAgo > 0 || k < 18) await api(`/v1/trips/${res.trip.id}/mark-printed`, token, {}, h);
      }
      // Running costs, recorded as cash-book expenses (an expenses op on /v1/sync/push).
      const costs: [string, number, string][] = [["Diesel", 14_000 + Math.round(rnd() * 9_000), "cash"]];
      if (daysAgo % 7 === 3) costs.push(["Labour wages", 62_000 + Math.round(rnd() * 18_000), "cash"]);
      if (rnd() < 0.2) costs.push(["Machine repair", 6_000 + Math.round(rnd() * 12_000), "cash"]);
      if (daysAgo === 12) costs.push(["Electricity bill", 186_400, "bank"]);
      const at = new Date().toISOString();
      const ops = costs.map(([category, rupees, method]) => {
        const id = newId();
        dated.push({ id, daysAgo, party: "" });
        return {
          op_id: newId(),
          entity: "expenses",
          entity_id: id,
          action: "upsert",
          device_at: at,
          payload: {
            plant_id: plantId,
            device_at: at,
            amount_paise: rupees * 100,
            note: null,
            category,
            method,
          },
        };
      });
      const spent = await api("/v1/sync/push", token, { ops }, h);
      for (const r of spent.results)
        if (r.status !== "applied") throw new Error(`expense: ${JSON.stringify(r)}`);
      // Collections: on most days a few customers pay part of what they owe, the way the owner
      // records it from the customer screen (a payments op on /v1/sync/push).
      for (const [party, owed] of due) {
        if (daysAgo === 0 || party === slowPayer || owed < 50_000_00 || rnd() > 0.3) continue;
        const amount = Math.floor((owed * (0.5 + rnd() * 0.4)) / 1_000_00) * 1_000_00;
        const id = newId();
        const deviceAt = new Date().toISOString();
        const method = rnd() < 0.7 ? "bank" : "upi";
        const { results } = await api(
          "/v1/sync/push",
          token,
          {
            ops: [
              {
                op_id: newId(),
                entity: "payments",
                entity_id: id,
                action: "upsert",
                device_at: deviceAt,
                payload: {
                  plant_id: plantId,
                  party_id: party,
                  amount_paise: amount,
                  direction: "in",
                  method,
                  reference: null,
                  device_at: deviceAt,
                },
              },
            ],
          },
          h,
        );
        if (results[0]?.status !== "applied" && results[0]?.status !== "accepted")
          throw new Error(`payment: ${JSON.stringify(results[0])}`);
        due.set(party, owed - amount);
        dated.push({ id, daysAgo, party });
      }
    }

    // 4. Spread the trips over the month. Only business dates move; every amount stays as the API
    //    computed it. Runs as the database owner on this throwaway database.
    const owner = createDb({ connectionString: db.adminUrl, max: 1 });
    const client = await owner.pool.connect();
    await client.query("BEGIN");
    {
      const run = (q: string) => client.query(q);
      await run(
        "CREATE TEMP TABLE shot_dates (id uuid PRIMARY KEY, d date NOT NULL, ago int NOT NULL) ON COMMIT DROP",
      );
      await run(
        `INSERT INTO shot_dates VALUES ${dated.map((t) => `('${t.id}', '${istDate(t.daysAgo)}', ${t.daysAgo})`).join(",")}`,
      );
      await run(
        "INSERT INTO shot_dates SELECT p.id, s.d, s.ago FROM payments p JOIN shot_dates s ON s.id = p.trip_id ON CONFLICT DO NOTHING",
      );
      const tables = (
        await run(`
        SELECT table_name::text AS name, array_agg(column_name::text) AS cols FROM information_schema.columns
        WHERE table_schema = 'public' GROUP BY table_name HAVING bool_or(column_name = 'business_date')`)
      ).rows as { name: string; cols: string[] }[];
      await run("SET LOCAL session_replication_role = replica"); // dates only: skip row triggers
      for (const t of tables) {
        for (const k of ["id", "trip_id", "source_id"].filter((c) => t.cols.includes(c))) {
          const shift = t.cols.includes("created_at")
            ? ", created_at = (s.d + (x.created_at at time zone 'Asia/Kolkata')::time) at time zone 'Asia/Kolkata'"
            : "";
          await run(
            `UPDATE ${t.name} x SET business_date = s.d${shift} FROM shot_dates s WHERE x.${k} = s.id AND s.ago > 0`,
          );
        }
      }
    }
    await client.query("COMMIT");
    client.release();
    await owner.close();

    // 5. Close every past day with the cash the cash book expects, oldest first.
    for (let daysAgo = DAYS; daysAgo >= 1; daysAgo--) {
      const date = istDate(daysAgo);
      const book = await api(`/v1/cashbook?plant=${plantId}&date=${date}`, token, undefined, h);
      await api(
        "/v1/day-closings",
        token,
        book.cash_in_hand_paise >= 0
          ? { plant_id: plantId, business_date: date, counted_cash_paise: book.cash_in_hand_paise }
          : {
              plant_id: plantId,
              business_date: date,
              counted_cash_paise: 0,
              difference_reason: "Owner topped up",
            },
        h,
      );
    }

    // 6. Monthly invoices for the two biggest customers.
    for (const party of customers.slice(0, 2)) {
      const ids = dated.filter((t) => t.party === party && t.daysAgo > 0).map((t) => t.id);
      const preview = await api(
        "/v1/invoices/preview",
        token,
        {
          party_id: party,
          plant_id: plantId,
          trip_ids: ids,
        },
        h,
      );
      const group = preview.groups[0];
      await api(
        "/v1/invoices",
        token,
        {
          party_id: party,
          plant_id: plantId,
          trip_ids: group.trips.map((t: { id: string }) => t.id),
          invoice_date: istDate(0),
          expected_total_paise: group.total_paise,
          period_from: istDate(DAYS),
          period_to: istDate(1),
        },
        h,
      );
    }

    // 7. The hero slip: a real trip laid out by packages/print, exactly as the phones print it.
    const { trips } = await api(`/v1/trips?plant=${plantId}&limit=5`, token, undefined, h);
    const sample = trips.find((t: { payMode: string }) => t.payMode === "cash") ?? trips[0];
    for (const lang of ["mr", "en"] as const) {
      const [slip] = buildSlipLayouts(
        {
          ...sample,
          plantName: "Chakan",
          businessName: "Shree Vighnaharta Stone Crusher",
          // English slips show the materials' English names, as a plant set up in English would.
          items: sample.items.map((i: { materialName: string }) => ({
            ...i,
            materialName:
              lang === "en"
                ? (MATERIALS.find((m) => m.nameMr === i.materialName)?.nameEn ?? i.materialName)
                : i.materialName,
          })),
        },
        { copies: 1, challan_lang: lang, print_amounts: true, hide_money: false },
        PRINTER_PROFILES["80mm"],
      );
      await writeFile(join(OUT, `slip-${lang}.json`), `${JSON.stringify(slip, null, 1)}\n`);
    }

    // 8. Screens.
    // --lang sets the browser's own locale, so native date inputs show dd/mm/yyyy as in India.
    const browser = await chromium.launch({
      executablePath: process.env.CHROMIUM_PATH,
      args: ["--lang=en-IN"],
    });
    async function session(lang: "en" | "mr", viewport: { width: number; height: number }) {
      const context = await browser.newContext({ viewport, deviceScaleFactor: 2, locale: "en-IN" });
      const page = await context.newPage();
      await page.addInitScript((l) => localStorage.setItem("crusherdesk.lang", l), lang);
      await page.goto(`${WEB}/`);
      await page.locator('input:not([type="password"])').first().fill(OWNER);
      await page.locator('input[type="password"]').fill(PASSWORD);
      await page.locator('button[type="submit"]').click();
      await page.waitForResponse((r) => r.url().endsWith("/v1/me") && r.ok());
      await page.waitForLoadState("networkidle");
      return { page, close: () => context.close() };
    }
    const shot = async (page: Page, name: string, path: string, ready?: (p: Page) => Promise<void>) => {
      await page.goto(`${WEB}${path}`);
      await page.waitForLoadState("networkidle");
      if (ready) await ready(page);
      await page.waitForTimeout(600);
      await page.screenshot({ path: join(OUT, `${name}.png`) });
      console.log(`captured ${name}`);
    };
    const desk = await session("en", { width: 1440, height: 900 });
    for (const [name, path] of [
      ["dashboard", "/"],
      ["trips", "/trips"],
      ["customers", "/customers"],
      ["billing", "/billing"],
      ["reports", "/reports"],
      ["cashbook", "/cashbook"],
      ["day-closing", "/day-closing"],
    ] as const) {
      await shot(desk.page, name, path).catch((e) => console.error(`skip ${name}: ${e}`));
    }
    await shot(desk.page, "ledger", "/customers", async (p) => {
      await p.getByRole("button", { name: CUSTOMERS[0], exact: true }).click();
      await p.waitForLoadState("networkidle");
    }).catch((e) => console.error(`skip ledger: ${e}`));
    await shot(desk.page, "trip-slip", "/trips", async (p) => {
      await p
        .getByRole("button", { name: /CKN--WEB-/ })
        .nth(12)
        .click();
      await p.waitForLoadState("networkidle");
    }).catch((e) => console.error(`skip trip-slip: ${e}`));
    await desk.close();
    const phoneEn = await session("en", { width: 390, height: 844 });
    await shot(phoneEn.page, "phone-dashboard", "/").catch((e) => console.error(`skip phone: ${e}`));
    await shot(phoneEn.page, "phone-trip-entry", "/trips/new").catch((e) =>
      console.error(`skip phone: ${e}`),
    );
    await phoneEn.close();
    await api("/v1/me/language", token, { language: "mr" }, h, "PUT");
    const mr = await session("mr", { width: 1440, height: 900 });
    await shot(mr.page, "dashboard-mr", "/").catch((e) => console.error(`skip dashboard-mr: ${e}`));
    await shot(mr.page, "trip-entry-mr", "/trips/new").catch((e) =>
      console.error(`skip trip-entry-mr: ${e}`),
    );
    await mr.close();
    const phone = await session("mr", { width: 390, height: 844 });
    await shot(phone.page, "phone-dashboard-mr", "/").catch((e) => console.error(`skip phone: ${e}`));
    await shot(phone.page, "phone-trip-entry-mr", "/trips/new").catch((e) =>
      console.error(`skip phone: ${e}`),
    );
    await phone.close();
    await browser.close();
  } finally {
    for (const c of children) c.kill("SIGTERM");
    await new Promise((r) => setTimeout(r, 1500));
    await db.drop();
    await rm(dir, { force: true, recursive: true });
  }
}

await main();
process.exit(0);
