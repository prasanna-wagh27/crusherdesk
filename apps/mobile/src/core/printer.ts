import type { LocalDatabase } from "@crusherdesk/local-db";
import {
  buildBoulderSlipLayout,
  buildSlipLayouts,
  encodeEscPos,
  type ImagePixels,
  type PrinterProfile,
  rasterize,
  type SlipLayout,
  sendSpp,
} from "@crusherdesk/print";
import { newId } from "@crusherdesk/shared";
import { readLocalRow } from "@crusherdesk/sync";
import { saleValue } from "./activity.ts";
import { type Plant, receiptOf, recordPrint } from "./trip.ts";

export interface PairedPrinter {
  address: string;
  name: string;
}
export interface PrinterPort {
  paired(): Promise<PairedPrinter[]>;
  connect(address: string): Promise<boolean>;
  connected(address: string): Promise<boolean>;
  write(address: string, bytes: Uint8Array): Promise<void>;
}

export type SlipCapture = (layout: SlipLayout) => Promise<ImagePixels>;
/**
 * Bluetooth calls can hang when the printer is off, out of range or stalls mid-job. Without a limit the
 * slip stays "printing" forever and later prints are ignored, so a stalled call fails and can be retried.
 */
export const PRINTER_CONNECT_MS = 8_000;
export const PRINTER_WRITE_MS = 8_000;
export function within<T>(ms: number, work: Promise<T>, onTimeout?: () => void): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const limit = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      onTimeout?.();
      reject(new Error("Printer timed out"));
    }, ms);
  });
  return Promise.race([work, limit]).finally(() => clearTimeout(timer));
}
export const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

export function printerController(
  port: PrinterPort,
  address: () => string | null,
  onStatus: (connected: boolean) => void,
  delay: (ms: number) => Promise<void> = wait,
) {
  let seeking: Promise<boolean> | undefined;
  let current: string | null = null;
  let printing = false;

  async function reconnect() {
    const selected = address();
    if (!selected) {
      onStatus(false);
      return false;
    }
    if (seeking && current === selected) return seeking;
    current = selected;
    const run = (async () => {
      for (let attempt = 0; attempt < 3 && address() === selected; attempt++) {
        try {
          if ((await port.connected(selected)) || (await port.connect(selected))) {
            if (address() !== selected) return false;
            onStatus(true);
            return true;
          }
        } catch {
          // Connection failures are presented through the status pill and can be retried.
        }
        if (attempt < 2) await delay(250 * (attempt + 1));
      }
      if (address() === selected) onStatus(false);
      return false;
    })();
    seeking = run;
    try {
      return await run;
    } finally {
      if (seeking === run) seeking = undefined;
    }
  }

  return {
    reconnect,
    paired: () => port.paired(),
    async send(
      layouts: readonly SlipLayout[],
      capture: SlipCapture,
      profile: PrinterProfile,
      active: () => boolean,
      /** Called after each chunk the printer accepted: a failed job may still have printed paper. */
      wrote?: () => void,
    ) {
      if (printing || !active()) return false;
      printing = true;
      try {
        const selected = address();
        if (!selected || !(await reconnect())) return false;
        // Finish all raster work before writing, so a capture failure cannot print half the copies.
        const copies: Uint8Array[] = [];
        for (const layout of layouts) {
          if (!active()) return false;
          copies.push(encodeEscPos(rasterize(await capture(layout)), profile));
        }
        for (const bytes of copies)
          await sendSpp(
            bytes,
            async (chunk) => {
              if (!active() || address() !== selected) throw new Error("Printer connection changed");
              await port.write(selected, chunk);
              wrote?.();
            },
            delay,
            profile,
          );
        return true;
      } catch {
        onStatus(false);
        return false;
      } finally {
        printing = false;
      }
    },
  };
}

export async function printReceipt(input: {
  db: LocalDatabase;
  id: string;
  plant: Plant;
  hideMoney: boolean;
  profile: PrinterProfile;
  printer: ReturnType<typeof printerController>;
  capture: SlipCapture;
  active: () => boolean;
  result?: (ok: boolean, traceId: string) => void;
  /** The job failed after paper may have come out: ask the operator to check the printer. */
  partial?: () => void;
}) {
  const receipt = receiptOf(input.db, input.id);
  if (!receipt?.slip.challanNo || !input.active()) return false;
  const traceId = newId();
  const layouts = buildSlipLayouts(
    {
      ...receipt.slip,
      items: receipt.slip.items.map((item) =>
        item.ratePaise
          ? item
          : {
              ...item,
              ratePaise: null,
              totalPaise: saleValue(item.totalPaise),
            },
      ),
      reprintCount: receipt.status === "printed" ? receipt.reprints + 1 : 0,
    },
    {
      copies: input.plant.copies,
      challan_lang: input.plant.language,
      print_amounts:
        input.plant.printAmounts && saleValue(receipt.slip.totalPaise, receipt.slip.items) !== null,
      hide_money: input.hideMoney,
    },
    input.profile,
  );
  let wrote = false;
  const ok = await input.printer.send(layouts, input.capture, input.profile, input.active, () => {
    wrote = true;
  });
  if (input.active()) {
    // Part of the slip may be on paper: count it, so the next print is stamped DUPLICATE.
    if (ok || wrote) recordPrint(input.db, receipt, traceId);
    input.result?.(ok, traceId);
    if (!ok && wrote) input.partial?.();
  }
  return ok;
}

const printedKey = (id: string) => `cabin.boulderPrints:${id}`;

/**
 * Prints the numbered boulder inward slip of a saved entry (spec §3.2). Reprints are stamped
 * DUPLICATE from a device-local counter; the slip carries amounts only when the plant prints amounts
 * and this member sees money. An entry still waiting for its SRV number cannot print yet.
 */
export async function printBoulderSlip(input: {
  db: LocalDatabase;
  id: string;
  plant: Plant;
  hideMoney: boolean;
  profile: PrinterProfile;
  printer: ReturnType<typeof printerController>;
  capture: SlipCapture;
  active: () => boolean;
  partial?: () => void;
}) {
  const row = readLocalRow(input.db, "boulder_entries", input.id);
  if (!row?.entryNo || !input.active()) return false;
  const name = (id: unknown) =>
    typeof id === "string"
      ? (input.db.one<{ name: string }>("SELECT name FROM parties WHERE id = ?", id)?.name ?? null)
      : null;
  const num = (v: unknown) => (typeof v === "number" ? v : null);
  const printed = Number(input.db.state(printedKey(input.id)) ?? "0");
  const layout = buildBoulderSlipLayout(
    {
      id: input.id,
      entryNo: String(row.entryNo),
      plantName: input.plant.name,
      plantAddress: input.plant.address,
      deviceAt: String(row.deviceAt ?? new Date().toISOString()),
      vehicleReg: String(row.vehicleReg ?? ""),
      supplierName: name(row.supplierId),
      transporterName: name(row.transporterId),
      billing: row.billing === "per_ton" ? "per_ton" : "per_trip",
      slipNo: typeof row.slipNo === "string" ? row.slipNo : null,
      grossKg: num(row.grossKg),
      tareKg: num(row.tareKg),
      netKg: num(row.netKg),
      tonsMilli: num(row.tonsMilli),
      reprintCount: printed,
      ratePaise: num(row.ratePaise),
      transportPaise: num(row.transportPaise),
      amountPaise: num(row.amountPaise),
      paidNowPaise: num(row.paidNowPaise),
    },
    {
      challan_lang: input.plant.language,
      print_amounts: input.plant.printAmounts,
      hide_money: input.hideMoney,
    },
    input.profile,
  );
  let wrote = false;
  const ok = await input.printer.send([layout], input.capture, input.profile, input.active, () => {
    wrote = true;
  });
  if ((ok || wrote) && input.active()) {
    input.db.setState(printedKey(input.id), String(Math.min(99, printed + 1)));
    if (!ok) input.partial?.();
  }
  return ok;
}
