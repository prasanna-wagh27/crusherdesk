import { readFileSync } from "node:fs";
import { expect, it, vi } from "vitest";
import {
  buildSlipLayouts,
  encodeEscPos,
  PRINTER_PROFILES,
  printerProfile,
  rasterize,
  SAFE_PRINTER,
  sendSpp,
  sppChunks,
} from "../src/index.ts";
import { pbm, sampleBitmap, sampleTrip } from "./bitmap-fixture.ts";

it.each(["mr", "hi", "en"] as const)(
  "renders %s into the golden 58 mm raster and byte-exact print job",
  (lang) => {
    const bitmap = sampleBitmap(lang);
    expect(pbm(bitmap).equals(readFileSync(new URL(`./fixtures/${lang}-58mm.pbm`, import.meta.url)))).toBe(
      true,
    );
    const expected = [Buffer.from([27, 64])];
    for (let offset = 0; offset < bitmap.height; offset += 256) {
      const rows = Math.min(256, bitmap.height - offset);
      expected.push(Buffer.from([29, 118, 48, 0, 48, 0, rows % 256, rows === 256 ? 1 : 0]));
      expected.push(Buffer.from(bitmap.bytes.subarray(offset * 48, (offset + rows) * 48)));
    }
    expected.push(Buffer.from([27, 100, 4]));
    expect(Buffer.from(encodeEscPos(bitmap)).equals(Buffer.concat(expected))).toBe(true);
  },
);

it("renders 80 mm output and sends cutter commands only for a cutter profile", () => {
  const safe = printerProfile("unknown");
  expect(safe).toBe(SAFE_PRINTER);
  const cutter = printerProfile("80mm-with-cutter");
  const bitmap = sampleBitmap("mr", cutter);
  expect(pbm(bitmap).equals(readFileSync(new URL("./fixtures/mr-80mm.pbm", import.meta.url)))).toBe(true);
  const bytes = encodeEscPos(bitmap, { ...cutter, densityCommand: [0x1d, 0x28] });
  expect([...bytes.slice(0, 12)]).toEqual([27, 64, 29, 40, 29, 118, 48, 0, 72, 0, 0, 1]);
  expect([...bytes.slice(-7)]).toEqual([27, 100, 4, 29, 86, 66, 0]);
  expect([...encodeEscPos(bitmap, PRINTER_PROFILES["80mm"]).slice(-3)]).toEqual([27, 100, 4]);
  expect(() => encodeEscPos(bitmap)).toThrow("does not fit");
  expect(() => encodeEscPos(bitmap, { ...cutter, bandRows: 257 })).toThrow("band height");
  expect(() => encodeEscPos(bitmap, { ...cutter, densityCommand: [-1] })).toThrow("density");
});

it("packs leftmost bits first and treats a transparent pixel as paper", () => {
  const d = new Uint8ClampedArray(384 * 4);
  d.set([0, 0, 0, 255], 0);
  d.set([159, 159, 159, 255], 4);
  d.set([160, 160, 160, 255], 8);
  const bitmap = rasterize({ width: 384, height: 1, data: d });
  expect(bitmap.bytes[0]).toBe(0b11000000);
  expect(bitmap.bytes.slice(1).every((byte) => byte === 0)).toBe(true);
  expect(() => rasterize({ width: 384, height: 2, data: d })).toThrow("dimensions");
  expect(() => rasterize({ width: 384, height: 1, data: d }, { threshold: 256 })).toThrow("threshold");
  const gray = new Uint8ClampedArray(384 * 4).fill(149);
  for (let i = 3; i < gray.length; i += 4) gray[i] = 255;
  const plain = rasterize({ width: 384, height: 1, data: gray });
  const dithered = rasterize({ width: 384, height: 1, data: gray }, { dither: true });
  expect(plain.bytes[0]).toBe(255);
  expect(dithered.bytes[0]).toBe(170);
});

it("covers the money override, copy labels, pending challans, and QR payload", () => {
  const settings = { print_amounts: true, challan_lang: "mr", copies: 3, hide_money: true } as const;
  const copies = buildSlipLayouts({ ...sampleTrip, reprintCount: 1 }, settings);
  expect(copies.map((copy) => copy.rows.filter((row) => row.type === "text").map((row) => row.text))).toEqual(
    expect.arrayContaining([
      expect.arrayContaining(["मूळ प्रत"]),
      expect.arrayContaining(["ग्राहक प्रत"]),
      expect.arrayContaining(["वाहतूक प्रत"]),
    ]),
  );
  const rows = copies[0]!.rows;
  expect(JSON.stringify(rows)).toContain("दुबार प्रत");
  expect(JSON.stringify(rows)).not.toContain("₹");
  expect(rows.find((row) => row.type === "qr")).toMatchObject({ value: sampleTrip.id, quietModules: 4 });
  expect(() => buildSlipLayouts({ ...sampleTrip, challanNo: null }, settings)).toThrow(
    "challan_number_pending",
  );
  expect(() => buildSlipLayouts(sampleTrip, { ...settings, copies: 4 })).toThrow("copy count");
  const charges = buildSlipLayouts(
    {
      ...sampleTrip,
      businessName: "Owner",
      royaltyPassNo: "RP-3",
      royaltyValidTill: "2026-12-04T12:00:00Z",
      freightBilled: true,
      freightAmountPaise: 2500,
      discountPaise: 1000,
      royaltyLinePaise: 100,
      cgstPaise: 500,
      sgstPaise: 500,
    },
    { ...settings, hide_money: false },
  )[0]!;
  for (const part of ["₹25", "-₹10", "₹1", "CGST", "SGST", "Owner", "RP-3"])
    expect(JSON.stringify(charges)).toContain(part);
});

it("chunks at 512 bytes and waits only between Bluetooth writes", async () => {
  const payload = new Uint8Array(1025);
  expect([...sppChunks(payload)].map((chunk) => chunk.length)).toEqual([512, 512, 1]);
  const bytes = vi.fn(async (_chunk: Uint8Array) => {});
  const wait = vi.fn(async (_ms: number) => {});
  await sendSpp(payload, bytes, wait);
  expect(bytes).toHaveBeenCalledTimes(3);
  expect(wait.mock.calls).toEqual([[20], [20]]);
  expect(() => [...sppChunks(payload, { ...SAFE_PRINTER, chunkBytes: 513 })]).toThrow("chunk size");
});
