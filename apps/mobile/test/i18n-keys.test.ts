import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { dictionaries } from "@crusherdesk/i18n";
import { PAY_MODES, TRIP_BIN_REASONS, TRIP_EDIT_REASONS } from "@crusherdesk/shared";
import { describe, expect, it } from "vitest";

/** Every fixed `t("key")` in the app must exist in all three languages, or the screen shows the raw key. */
const files = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? files(join(dir, e.name)) : /\.tsx?$/.test(e.name) ? [join(dir, e.name)] : [],
  );

const used = new Set<string>();
for (const file of files(join(import.meta.dirname, "../src")))
  for (const m of readFileSync(file, "utf8").matchAll(/\bt\(\s*"([^"]+)"/g)) used.add(m[1]!);
// Keys built from a fixed list in the screens (template literals the scan cannot read).
const built = [
  ...["expense", "in", "out", "handover"].flatMap((k) => [`mobile.cash.${k}`, `mobile.cash.${k}Hint`]),
  ...["customer", "supplier", "transporter"].map((k) => `mobile.add.${k}`),
  ...["cash", "upi", "credit"].map((k) => `cabin.diesel.pay.${k}`),
  ...["byTon", "byBrass", "byTrip", "ratePerBrass", "qty", "qtyEach", "typeTons"].map(
    (k) => `mobile.boulder.${k}`,
  ),
  "mobile.cash.from",
  "mobile.cash.to",
  // Trip edit and Move to Bin sheets: reason chips, pay mode tabs, and the errors they raise.
  ...[...TRIP_EDIT_REASONS, ...TRIP_BIN_REASONS].map((k) => `tripChange.reason.${k}`),
  ...PAY_MODES.map((k) => `payment.${k}`),
  "trip.needVehicle",
  "trip.pickMaterial",
  "cabin.positiveAmount",
  "tripChange.pickReason",
];

describe("translations", () => {
  it("has every key the mobile app asks for, in Marathi, Hindi and English", () => {
    const missing = [...used, ...built].flatMap((key) =>
      (["mr", "hi", "en"] as const)
        .filter((lang) => !Object.hasOwn(dictionaries[lang], key))
        .map((l) => `${l}:${key}`),
    );
    expect(missing).toEqual([]);
  });

  it("gives every month and weekday list the right length", () => {
    for (const lang of ["mr", "hi", "en"] as const) {
      expect(dictionaries[lang]["mobile.months"]?.split(",")).toHaveLength(12);
      expect(dictionaries[lang]["mobile.monthsShort"]?.split(",")).toHaveLength(12);
      expect(dictionaries[lang]["mobile.weekdaysShort"]?.split(",")).toHaveLength(7);
    }
  });
});
