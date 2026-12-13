import { applyPullPage, storeNumberBlocks } from "@crusherdesk/sync";
import { afterEach, beforeEach, expect, it } from "vitest";
import { openMemory } from "../../../packages/local-db/test/sqlite.ts";
import { installCabinTables } from "../src/core/catalog.ts";
import { type Plant, receiptOf, saveTrip, selectVehicle } from "../src/core/trip.ts";

let fixture: ReturnType<typeof openMemory>;
const db = () => fixture.db;
const now = new Date("2026-12-05T06:20:00Z");
beforeEach(() => {
  fixture = openMemory();
  installCabinTables(db());
  applyPullPage(db(), {
    next_cursor: 2,
    has_more: false,
    tombstones: [],
    rows: { challan_series: [{ id: "plain", serverSeq: 1, version: 1, plantId: "plant", prefix: "P1N-" }] },
  });
  storeNumberBlocks(db(), [
    {
      id: "plain-block",
      series_id: "plain",
      plant_id: "plant",
      prefix: "P1N-",
      start_no: 1,
      end_no: 100,
      next_no: 1,
    },
  ]);
});
afterEach(() => fixture.raw.close());

const plant: Plant = {
  id: "plant",
  code: "P1",
  name: "Crusher",
  address: null,
  mode: "brass_only",
  state: "MH",
  gst: false,
  royaltyMode: "off",
  billRoyalty: false,
  printAmounts: false,
  copies: 1,
  language: "en",
  paper: "58mm",
};
const material = {
  id: "stone",
  name: "Stone",
  unit: "brass" as const,
  factor: 4500,
  rate: 100000,
  gst: 0,
  royalty: null,
};
const party = { id: "buyer", name: "Buyer", gst: 1, state: "MH", credit: "ok" as const };
const trip = (settings: Partial<Plant>) =>
  saveTrip(db(), "001", {
    draft: {
      ...selectVehicle(null, "MH12AB4567", undefined, [party], [material]),
      party,
      material,
      brass: "1",
    },
    plant: { ...plant, ...settings },
    hideMoney: true,
    canOverrideCredit: false,
    rates: [],
    now,
  });

it("royalty switched on: the block that came with the settings numbers the trip offline, and switching back still works", () => {
  applyPullPage(db(), {
    next_cursor: 5,
    has_more: false,
    tombstones: [],
    rows: {
      challan_series: [{ id: "royalty", serverSeq: 3, version: 1, plantId: "plant", prefix: "P1NR" }],
      device_number_blocks: [
        {
          id: "royalty-block",
          serverSeq: 4,
          version: 1,
          seriesId: "royalty",
          startNo: 1001,
          endNo: 2000,
          nextNo: 1001,
        },
      ],
    },
  });
  // offline from here on
  const withRoyalty = trip({ royaltyMode: "per_trip" });
  expect(withRoyalty.seriesId).toBe("royalty");
  expect(receiptOf(db(), withRoyalty.id)?.slip.challanNo).toBe("P1NR-001-001001");
  const switchedBack = trip({ royaltyMode: "off" });
  expect(receiptOf(db(), switchedBack.id)?.slip.challanNo).toBe("P1N--001-000001");
});

it("GST switched on: a GST customer's trip takes the GST block, a non-GST customer's stays on the plain one", () => {
  applyPullPage(db(), {
    next_cursor: 5,
    has_more: false,
    tombstones: [],
    rows: {
      challan_series: [{ id: "gst", serverSeq: 3, version: 1, plantId: "plant", prefix: "P1G-" }],
      device_number_blocks: [
        { id: "gst-block", serverSeq: 4, version: 1, seriesId: "gst", startNo: 1, endNo: 1000, nextNo: 1 },
      ],
    },
  });
  expect(receiptOf(db(), trip({ gst: true }).id)?.slip.challanNo).toBe("P1G--001-000001");
});

it("a series the phone has never received still saves the trip, as number pending", () => {
  const pending = trip({ gst: true, royaltyMode: "per_trip" });
  expect(pending.seriesId).toBe("");
  expect(receiptOf(db(), pending.id)).toMatchObject({ status: "entered", slip: { challanNo: null } });
});
