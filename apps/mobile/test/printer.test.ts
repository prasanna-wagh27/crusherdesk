import { dictionaries } from "@crusherdesk/i18n";
import { SAFE_PRINTER, type SlipLayout } from "@crusherdesk/print";
import { storeNumberBlocks } from "@crusherdesk/sync";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { openMemory } from "../../../packages/local-db/test/sqlite.ts";
import { installCabinTables } from "../src/core/catalog.ts";
import {
  type PrinterPort,
  printBoulderSlip,
  printerController,
  printReceipt,
  within,
} from "../src/core/printer.ts";
import { type Plant, receiptOf, saveTrip, selectVehicle } from "../src/core/trip.ts";

let fixture: ReturnType<typeof openMemory>;
const db = () => fixture.db;
const now = new Date("2026-12-05T06:20:00Z");
beforeEach(() => {
  fixture = openMemory();
  installCabinTables(db());
  storeNumberBlocks(db(), [
    {
      id: "block",
      series_id: "series",
      plant_id: "plant",
      prefix: "P1N-",
      start_no: 1,
      end_no: 9,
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
  mode: "weighbridge",
  state: "MH",
  gst: false,
  royaltyMode: "off",
  billRoyalty: false,
  printAmounts: false,
  copies: 1,
  language: "mr",
  paper: "58mm",
};
const material = {
  id: "stone",
  name: "Stone",
  unit: "brass" as const,
  factor: 4500,
  rate: 120000,
  gst: 0,
  royalty: null,
};
const party = { id: "buyer", name: "Buyer", gst: 0, state: "MH", credit: "ok" as const };
const save = () =>
  saveTrip(db(), "001", {
    draft: {
      ...selectVehicle(null, "MH12AB4567", undefined, [party], [material]),
      party,
      material,
      gross: "18000",
      tare: "9000",
    },
    plant,
    hideMoney: true,
    canOverrideCredit: false,
    rates: [],
    now,
  });
// A tall slip, so it goes out in several Bluetooth chunks.
const capture = vi.fn(async (layout: SlipLayout) => ({
  width: layout.width,
  height: 64,
  data: new Uint8Array(layout.width * 64 * 4),
}));

function printer(failAt: (call: number) => boolean) {
  let calls = 0;
  const port: PrinterPort = {
    paired: vi.fn(),
    connected: vi.fn(async () => true),
    connect: vi.fn(),
    write: vi.fn(async () => {
      calls++;
      if (failAt(calls)) throw new Error("printer turned off");
    }),
  };
  return {
    port,
    controller: printerController(
      port,
      () => "00:00",
      vi.fn(),
      async () => {},
    ),
  };
}
const job = (id: string, controller: ReturnType<typeof printerController>, partial = vi.fn()) => ({
  db: db(),
  id,
  plant,
  hideMoney: true,
  profile: SAFE_PRINTER,
  printer: controller,
  capture,
  active: () => true,
  partial,
});

it("a print that fails on its first chunk is not counted, so the retry is the original", async () => {
  const receipt = save();
  const { port, controller } = printer((call) => call === 1);
  const partial = vi.fn();
  await expect(printReceipt(job(receipt.id, controller, partial))).resolves.toBe(false);
  expect(port.write).toHaveBeenCalledOnce();
  expect(partial).not.toHaveBeenCalled();
  expect(receiptOf(db(), receipt.id)).toMatchObject({ status: "entered", reprints: 0 });
  await expect(printReceipt(job(receipt.id, controller))).resolves.toBe(true);
  expect(JSON.stringify(capture.mock.calls.at(-1)?.[0].rows)).not.toContain(
    dictionaries.mr["print.duplicate"],
  );
  expect(receiptOf(db(), receipt.id)).toMatchObject({ status: "printed", reprints: 0 });
});

it("a print that fails after paper came out is recorded and the next print says DUPLICATE", async () => {
  const receipt = save();
  // Count the chunks of one slip, then fail on the last one.
  const probe = printer(() => false);
  await printReceipt(job(save().id, probe.controller));
  const chunks = vi.mocked(probe.port.write).mock.calls.length;
  expect(chunks).toBeGreaterThan(1);
  const { controller } = printer((call) => call === chunks);
  const partial = vi.fn();
  const result = vi.fn();
  await expect(printReceipt({ ...job(receipt.id, controller, partial), result })).resolves.toBe(false);
  expect(partial).toHaveBeenCalledOnce();
  expect(result).toHaveBeenCalledWith(false, expect.any(String));
  expect(receiptOf(db(), receipt.id)).toMatchObject({ status: "printed", reprints: 0 });
  await expect(printReceipt(job(receipt.id, printer(() => false).controller))).resolves.toBe(true);
  expect(JSON.stringify(capture.mock.calls.at(-1)?.[0].rows)).toContain(dictionaries.mr["print.duplicate"]);
  expect(receiptOf(db(), receipt.id)).toMatchObject({ status: "printed", reprints: 1 });
});

it("a boulder slip that fails after paper came out counts as printed; one that never wrote does not", async () => {
  db().replace("boulder_entries", {
    id: "b1",
    plantId: "plant",
    entryNo: "P1IN-001-000001",
    vehicleReg: "MH12AB1",
    deviceAt: now.toISOString(),
    billing: "per_trip",
  });
  const boulder = (controller: ReturnType<typeof printerController>, partial = vi.fn()) =>
    printBoulderSlip({ ...job("b1", controller, partial) });
  await expect(boulder(printer((call) => call === 1).controller)).resolves.toBe(false);
  expect(db().state("cabin.boulderPrints:b1")).toBeUndefined();
  const partial = vi.fn();
  await expect(boulder(printer((call) => call === 2).controller, partial)).resolves.toBe(false);
  expect(partial).toHaveBeenCalledOnce();
  expect(db().state("cabin.boulderPrints:b1")).toBe("1");
  await expect(boulder(printer(() => false).controller)).resolves.toBe(true);
  expect(JSON.stringify(capture.mock.calls.at(-1)?.[0].rows)).toContain(dictionaries.mr["print.duplicate"]);
  expect(db().state("cabin.boulderPrints:b1")).toBe("2");
});

it("a job stopped by sign-out records nothing even if a chunk went out", async () => {
  const receipt = save();
  let live = true;
  const { controller } = printer((call) => {
    if (call === 2) live = false;
    return call === 2;
  });
  const partial = vi.fn();
  await expect(printReceipt({ ...job(receipt.id, controller, partial), active: () => live })).resolves.toBe(
    false,
  );
  expect(partial).not.toHaveBeenCalled();
  expect(receiptOf(db(), receipt.id)).toMatchObject({ status: "entered" });
});

it("fails a print whose printer stops answering, and the next print still goes out", async () => {
  vi.useFakeTimers();
  try {
    const dropped = vi.fn();
    let hang = true;
    const port: PrinterPort = {
      paired: async () => [],
      connected: async () => true,
      connect: async () => true,
      write: (_address, _bytes) =>
        hang ? within(8_000, new Promise<void>(() => undefined), dropped) : Promise.resolve(),
    };
    const status = vi.fn();
    const controller = printerController(
      port,
      () => "00:00",
      status,
      async () => undefined,
    );
    const layout = { width: 384 } as unknown as SlipLayout;
    const capture = async () => ({
      width: 384 as const,
      height: 8,
      data: new Uint8Array(384 * 8 * 4).fill(255),
    });
    const first = controller.send([layout], capture, SAFE_PRINTER, () => true);
    await vi.advanceTimersByTimeAsync(8_000);
    await expect(first).resolves.toBe(false);
    expect(dropped).toHaveBeenCalledOnce();
    expect(status).toHaveBeenLastCalledWith(false);
    hang = false;
    await expect(controller.send([layout], capture, SAFE_PRINTER, () => true)).resolves.toBe(true);
  } finally {
    vi.useRealTimers();
  }
});
