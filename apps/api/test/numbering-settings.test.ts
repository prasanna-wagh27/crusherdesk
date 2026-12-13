import { schema } from "@crusherdesk/db";
import { and, eq, isNull } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  addMember,
  addPlant,
  as,
  type Client,
  call,
  client,
  createTenant,
  type Harness,
  type Json,
  startHarness,
  type Tenant,
} from "./support.ts";

// A GST or royalty change hands every active handset a block in the plant's new series with the
// settings themselves (docs/spec/sync-numbering.md "Numbering"), so a phone that drops offline right
// after it learns of the change still numbers its challans.

let h: Harness;
let T: Tenant;
let P2: string;
let owner: Client;
let operator: Client; // trip creator at P2
let otherPlant: Client; // operator of the first plant only
let accountant: Client; // no trip.create
let noTrips: Client; // operator with trip.create switched off
let revoked: Client;
let stale: Client;

beforeAll(async () => {
  h = await startHarness();
  T = await createTenant(h, "Numbering Co", "+919800005001", "N1");
  P2 = await addPlant(h, T, "N2");
  const member = (phone: string, role: "operator" | "accountant", plantIds: string[], extra: Json = {}) =>
    addMember(h, T, { phone, role, plantIds, ...extra });
  await member("+919800005002", "operator", [P2]);
  await member("+919800005003", "operator", [T.plantId]);
  await member("+919800005004", "accountant", [P2]);
  await member("+919800005005", "operator", [P2], { permissions: { "trip.create": false } });
  await member("+919800005006", "operator", [P2]);
  await member("+919800005007", "operator", [P2]);
  owner = await client(h, T.ownerPhone);
  operator = await client(h, "+919800005002", "android");
  otherPlant = await client(h, "+919800005003", "android");
  accountant = await client(h, "+919800005004", "android");
  noTrips = await client(h, "+919800005005", "android");
  revoked = await client(h, "+919800005006", "android");
  stale = await client(h, "+919800005007", "android");
  await as(h, T, async (tx) => {
    await tx
      .update(schema.devices)
      .set({ revokedAt: new Date() })
      .where(eq(schema.devices.id, revoked.deviceId));
    await tx
      .update(schema.devices)
      .set({ lastSeenAt: new Date(Date.now() - 31 * 86_400_000) })
      .where(eq(schema.devices.id, stale.deviceId));
  });
});
afterAll(() => h.close());

const series = () =>
  as(h, T, (tx) =>
    tx
      .select()
      .from(schema.challanSeries)
      .where(and(eq(schema.challanSeries.plantId, P2), eq(schema.challanSeries.kind, "dispatch"))),
  );
const openBlocks = (device: Client) =>
  as(h, T, (tx) =>
    tx
      .select({ seriesId: schema.deviceNumberBlocks.seriesId, prefix: schema.challanSeries.prefix })
      .from(schema.deviceNumberBlocks)
      .innerJoin(schema.challanSeries, eq(schema.challanSeries.id, schema.deviceNumberBlocks.seriesId))
      .where(
        and(
          eq(schema.deviceNumberBlocks.deviceId, device.deviceId),
          eq(schema.challanSeries.plantId, P2),
          isNull(schema.deviceNumberBlocks.exhaustedAt),
        ),
      ),
  );
const prefixes = async (device: Client) => (await openBlocks(device)).map((b) => b.prefix).sort();
const put = (c: Client, body: Json) => call(h, c, "PUT", `/v1/plants/${P2}/settings`, body);

describe("challan blocks follow a plant's GST and royalty settings", () => {
  it("registration gives a trip creator a block in the plant's current series only", async () => {
    expect(await prefixes(operator)).toEqual(["N2N-"]);
    expect(await prefixes(accountant)).toEqual([]);
  });

  it("switching royalty on issues the new series' block to active trip creators, in the same pull", async () => {
    const pulled = await call(h, operator, "GET", "/v1/sync/pull?cursor=0");
    const cursor = pulled.json().next_cursor as number;
    expect((await put(owner, { royalty_mode: "per_trip" })).statusCode).toBe(200);
    expect(await prefixes(operator)).toEqual(["N2N-", "N2NR"]);
    for (const device of [otherPlant, accountant, noTrips, revoked, stale])
      expect(await prefixes(device)).not.toContain("N2NR");
    const page = (await call(h, operator, "GET", `/v1/sync/pull?cursor=${cursor}`)).json();
    const royalty = (page.rows.challan_series as Json[]).find((s) => s.prefix === "N2NR");
    expect(royalty).toBeTruthy();
    expect(page.rows.plant_settings).toEqual(
      expect.arrayContaining([expect.objectContaining({ plantId: P2, royaltyMode: "per_trip" })]),
    );
    expect(page.rows.device_number_blocks).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ seriesId: royalty!.id, deviceId: operator.deviceId }),
      ]),
    );
  });

  it("switching GST on adds the GST series' block; a series the handset already holds is not issued again", async () => {
    expect((await put(owner, { gst_enabled: true })).statusCode).toBe(200);
    expect(await prefixes(operator)).toEqual(["N2GR", "N2N-", "N2NR"]);
    expect((await series()).map((s) => s.prefix).sort()).toEqual(["N2GR", "N2N-", "N2NR"]);
  });

  it("switching back reuses the existing series and blocks; unrelated changes issue nothing", async () => {
    expect((await put(owner, { gst_enabled: false, royalty_mode: "off" })).statusCode).toBe(200);
    expect((await put(owner, { copies: 2 })).statusCode).toBe(200);
    expect(await prefixes(operator)).toEqual(["N2GR", "N2N-", "N2NR"]);
    expect(await series()).toHaveLength(3);
  });

  it("a refused settings change issues no blocks", async () => {
    const before = await prefixes(operator);
    expect((await put(operator, { royalty_mode: "bulk", gst_enabled: true })).statusCode).toBe(403);
    expect(await prefixes(operator)).toEqual(before);
    expect(await series()).toHaveLength(3);
  });

  it("a handset with a used-up block in the series gets a fresh one with the next change", async () => {
    await as(h, T, (tx) =>
      tx
        .update(schema.deviceNumberBlocks)
        .set({ exhaustedAt: new Date() })
        .where(eq(schema.deviceNumberBlocks.deviceId, operator.deviceId)),
    );
    expect((await put(owner, { royalty_mode: "bulk" })).statusCode).toBe(200);
    expect(await prefixes(operator)).toEqual(["N2NR"]);
    const [block] = await openBlocks(operator);
    const top = await as(h, T, (tx) =>
      tx
        .select()
        .from(schema.deviceNumberBlocks)
        .where(eq(schema.deviceNumberBlocks.seriesId, block!.seriesId)),
    );
    // never overlaps an earlier block of the series
    const sorted = top.sort((a, b) => a.startNo - b.startNo);
    for (let i = 1; i < sorted.length; i++) expect(sorted[i]!.startNo).toBe(sorted[i - 1]!.endNo + 1);
  });
});
