import type { Trip } from "@crusherdesk/api-client";
import { buildSlipLayouts, PRINTER_PROFILES, type SlipLayout, type SlipRow } from "@crusherdesk/print";
import { useEffect, useState } from "react";
import { createPortal, flushSync } from "react-dom";
import type { Identity } from "@/lib/identity.ts";
import { useReady } from "@/lib/session.tsx";

export function tripSlip(trip: Trip, identity: Identity, passNo?: string) {
  const plant = identity.plants.find((p) => p.id === trip.plantId);
  const options = identity.settings[trip.plantId];
  if (!plant || !options) throw new Error("Missing trip print settings");
  return buildSlipLayouts(
    {
      ...trip,
      vehicleReg: trip.vehicleReg ?? "",
      plantName: plant.name,
      plantAddress: plant.address,
      royaltyPassNo: passNo,
      items: trip.items,
    },
    {
      copies: options.copies,
      challan_lang: options.challanLang,
      print_amounts: options.printAmounts,
      hide_money: identity.hideMoney,
    },
    PRINTER_PROFILES["80mm"],
  );
}

function PrintRow({ row }: { row: SlipRow }) {
  if (row.type === "rule") return <hr />;
  if (row.type === "pair")
    return (
      <div className="slip-pair" style={{ fontWeight: row.bold ? 700 : 400 }}>
        <span>{row.label}</span>
        <span>{row.value}</span>
      </div>
    );
  if (row.type === "qr") {
    const size = row.modules.length + 2 * row.quietModules;
    const path = row.modules
      .flatMap((line, y) =>
        line.map((black, x) => (black ? `M${x + row.quietModules} ${y + row.quietModules}h1v1h-1z` : "")),
      )
      .join("");
    return (
      <svg viewBox={`0 0 ${size} ${size}`} aria-hidden="true" shapeRendering="crispEdges">
        <path d={path} />
      </svg>
    );
  }
  return <p style={{ textAlign: row.align, fontWeight: row.bold ? 700 : 400 }}>{row.text}</p>;
}

export function useTripPrint() {
  const { api, identity } = useReady();
  const [job, setJob] = useState<{ copies: SlipLayout[]; paper: "58mm" | "80mm" | "a4" }>();

  useEffect(() => {
    const clear = () => setJob(undefined);
    window.addEventListener("afterprint", clear);
    return () => window.removeEventListener("afterprint", clear);
  }, []);

  async function print(trip: Trip, paper: "58mm" | "80mm" | "a4") {
    const pass = trip.royaltyPassId
      ? (await api.searchMasters("royalty_passes", { plant: trip.plantId, id: trip.royaltyPassId, limit: 1 }))
          .rows[0]
      : undefined;
    const copies = tripSlip(trip, identity, typeof pass?.passNo === "string" ? pass.passNo : undefined);
    flushSync(() => setJob({ copies, paper }));
    await document.fonts.load('400 12px "Noto Sans Devanagari"', "चालान");
    await document.fonts.load('700 12px "Noto Sans Devanagari"', "चालान");
    window.print();
  }

  return {
    print,
    document:
      job &&
      createPortal(
        <div className={`trip-print-document trip-print-${job.paper}`}>
          <style>
            {job.paper !== "a4"
              ? `@media print { @page { size: ${job.paper} 297mm; size: ${job.paper} auto; margin: 4mm } }`
              : "@media print { @page { size: A4; margin: 12mm } }"}
          </style>
          {job.copies.map((copy, index) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: copies retain their order in an immutable print job.
            <section key={index} lang={copy.language}>
              {copy.rows.map((row, n) => (
                // biome-ignore lint/suspicious/noArrayIndexKey: rows retain their order in an immutable print job.
                <PrintRow key={n} row={row} />
              ))}
            </section>
          ))}
        </div>,
        document.body,
      ),
  };
}
