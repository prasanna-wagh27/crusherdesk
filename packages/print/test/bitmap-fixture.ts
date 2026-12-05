import { createRequire } from "node:module";
import type { Language } from "@crusherdesk/i18n";
import { createCanvas, GlobalFonts } from "@napi-rs/canvas";
import {
  buildSlipLayouts,
  type PrinterProfile,
  rasterize,
  SAFE_PRINTER,
  type SlipTrip,
} from "../src/index.ts";

const require = createRequire(import.meta.url);
for (const [pkg, family] of [
  ["noto-sans", "NotoSans"],
  ["noto-sans-devanagari", "NotoSansDevanagari"],
]) {
  for (const weight of ["400Regular", "700Bold"]) {
    const font = require.resolve(`@expo-google-fonts/${pkg}/${weight}/${family}_${weight}.ttf`);
    if (!GlobalFonts.registerFromPath(font, family)) throw new Error(`Failed to load ${family}`);
  }
}

export const sampleTrip: SlipTrip = {
  id: "019afa9d-1000-7000-8000-000000000007",
  challanNo: "P1NR-001-000021",
  plantName: "समर्थ स्टोन क्रशर",
  plantAddress: "चाकण, पुणे",
  deviceAt: "2026-12-03T08:45:00Z",
  vehicleReg: "MH 14 AB 1234",
  partyName: "श्री गणेश कन्स्ट्रक्शन",
  siteName: "पुणे",
  items: [
    { materialName: "खडी 20 मिमी", unit: "brass", qtyMilli: 1250, ratePaise: 260_000, totalPaise: 325_000 },
  ],
  grossKg: 17900,
  tareKg: 12200,
  netKg: 5700,
  totalPaise: 325_000,
  paidNowPaise: 210_000,
  payMode: "partial",
};

/** Mimics a platform renderer with pinned Latin and shaped Devanagari fonts for stable goldens. */
export function sampleBitmap(lang: Language, profile: PrinterProfile = SAFE_PRINTER) {
  const layout = buildSlipLayouts(
    sampleTrip,
    {
      challan_lang: lang,
      print_amounts: true,
      hide_money: false,
      copies: 1,
    },
    profile,
  )[0]!;
  const canvas = createCanvas(layout.width, 1000);
  const ctx = canvas.getContext("2d");
  ctx.fillStyle = "white";
  ctx.fillRect(0, 0, layout.width, 1000);
  ctx.fillStyle = "black";
  ctx.textBaseline = "alphabetic";
  let y = 18;
  for (const row of layout.rows) {
    ctx.font = `${"bold" in row && row.bold ? "700" : "400"} 16px NotoSansDevanagari, NotoSans`;
    if (row.type === "qr") {
      const size = 3;
      const start = Math.floor((layout.width - row.modules.length * size) / 2);
      y += row.quietModules * size;
      row.modules.forEach((line, i) => {
        line.forEach((black, j) => {
          if (black) ctx.fillRect(start + j * size, y + i * size, size, size);
        });
      });
      y += (row.modules.length + row.quietModules) * size + 18;
    } else if (row.type === "rule") {
      ctx.fillRect(12, y - 11, layout.width - 24, 1);
      y += 12;
    } else if (row.type === "text") {
      ctx.textAlign = row.align;
      ctx.fillText(row.text, row.align === "center" ? layout.width / 2 : 12, y);
      y += 24;
    } else {
      ctx.textAlign = "left";
      ctx.fillText(row.label, 12, y);
      ctx.textAlign = "right";
      ctx.fillText(row.value, layout.width - 12, y);
      y += 24;
    }
  }
  const pixels = ctx.getImageData(0, 0, layout.width, y);
  return rasterize({ width: layout.width, height: y, data: pixels.data });
}

export function pbm(bitmap: ReturnType<typeof sampleBitmap>) {
  return Buffer.concat([Buffer.from(`P4\n${bitmap.width} ${bitmap.height}\n`), bitmap.bytes]);
}
