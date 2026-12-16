import { translator } from "@crusherdesk/i18n";
import { expect, it } from "vitest";
import app from "../app.json" with { type: "json" };
import { appVersionLabel } from "../src/core/cabin-ui.ts";
import { soldQuantities } from "../src/core/operations.ts";

it("the Brass sold tile shows only units actually entered, never the converted tons", () => {
  // 24 brass typed: the server also stores ~108 t as a conversion, which must not appear.
  expect(
    soldQuantities({
      qty_brass_milli: 24_000,
      qty_entered_milli: { brass: 24_000, ton: 0, cft: 0 },
    }),
  ).toEqual({ brass: 24_000, others: [] });
  // Trips really entered in tons and cubic feet each get their own line.
  expect(
    soldQuantities({
      qty_brass_milli: 30_000,
      qty_entered_milli: { brass: 24_000, ton: 6_500, cft: 120_000 },
    }),
  ).toEqual({
    brass: 24_000,
    others: [
      { unit: "ton", milli: 6_500 },
      { unit: "cft", milli: 120_000 },
    ],
  });
  // Figures cached before the server sent per-unit totals: brass alone.
  expect(soldQuantities({ qty_brass_milli: 24_000 })).toEqual({ brass: 24_000, others: [] });
});

it("Settings shows the app version and the APK build number from app.json", () => {
  const { version, android } = app.expo;
  expect(appVersionLabel(translator("en"))).toBe(
    `CrusherDesk · Version ${version} (build ${android.versionCode})`,
  );
  expect(appVersionLabel(translator("mr"))).toBe(
    `CrusherDesk · आवृत्ती ${version} (बिल्ड ${android.versionCode})`,
  );
});
