import type { LocalDatabase } from "@crusherdesk/local-db";
import {
  buildSlipLayouts,
  encodeEscPos,
  type ImagePixels,
  type PrinterProfile,
  rasterize,
  type SlipLayout,
  sendSpp,
} from "@crusherdesk/print";
import { newId } from "@crusherdesk/shared";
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
}) {
  const receipt = receiptOf(input.db, input.id);
  if (!receipt?.slip.challanNo || !input.active()) return false;
  const traceId = newId();
  const layouts = buildSlipLayouts(
    {
      ...receipt.slip,
      reprintCount: receipt.status === "printed" ? receipt.reprints + 1 : 0,
    },
    {
      copies: input.plant.copies,
      challan_lang: input.plant.language,
      print_amounts: input.plant.printAmounts,
      hide_money: input.hideMoney,
    },
    input.profile,
  );
  const ok = await input.printer.send(layouts, input.capture, input.profile, input.active);
  if (input.active()) {
    if (ok) recordPrint(input.db, receipt, traceId);
    input.result?.(ok, traceId);
  }
  return ok;
}
