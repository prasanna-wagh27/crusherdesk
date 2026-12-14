import { dictionaries, translator } from "@crusherdesk/i18n";
import { buildSlipLayouts, SAFE_PRINTER } from "@crusherdesk/print";
import { expect, it } from "vitest";
import { marathi, mobileTranslator } from "../src/core/labels.ts";

const t = mobileTranslator("mr");

it("keeps cabin wording local and preserves placeholders and other languages", () => {
  for (const [key, value] of Object.entries(marathi)) {
    expect(dictionaries.mr[key], key).toBeDefined();
    expect(dictionaries.en[key], key).not.toMatch(/\{\w+\}/);
    expect(t(key)).toBe(value);
    expect(value).not.toMatch(/\uFFFD|\u094D$|\u00AD/);
    for (const lang of ["en", "hi"] as const) expect(mobileTranslator(lang)(key)).toBe(translator(lang)(key));
  }
  expect(t("cabin.company", { code: "ABC" })).toContain("ABC");
  expect(t("dashboard.overdueDays", { n: 3 })).toBe("3 दिवसांची थकबाकी");
  expect(t("cabin.waiting", { count: 0 })).toBe("इंटरनेट बंद आहे");
  expect(t("cabin.waiting", { count: 1 })).toBe("१ नोंद पाठवायची आहे");
  expect(t("cabin.waiting", { count: 15 })).toBe("१५ नोंदी पाठवायच्या आहेत");
});

it("gives each owner alert a specific label", () => {
  const categories = [
    "rate_missing",
    "unsigned",
    "drawer_difference",
    "meter_rollback",
    "diesel_efficiency",
    "clock_drift",
    "delete",
    "edit",
    "low_royalty",
    "low_stock",
    "ocr_difference",
    "offline_breach",
    "override",
    "pass_short",
    "sync_rejected",
    "tons_unknown",
    "totals_mismatch",
    "vehicle_doc",
  ];
  for (const category of categories) {
    const key = `cabin.attention.${category}`;
    expect(t(key), key).toMatch(/[\u0900-\u097f]/);
    expect(t(key)).not.toBe(t("cabin.needsAttention"));
  }
});

it("uses डिस्काउंट on the chip, entry sheet and mobile slip without changing shared defaults", () => {
  expect(t("cabin.chip.discount")).toBe("+ डिस्काउंट");
  expect(t("cabin.number.discount")).toBe("डिस्काउंट");
  const trip = {
    id: "trip",
    challanNo: "T-1",
    deviceAt: "2026-12-14T12:00:00Z",
    plantName: "खडी",
    vehicleReg: "MH123",
    partyName: "ग्राहक",
    items: [],
    discountPaise: 100,
  };
  const settings = { challan_lang: "mr", copies: 1, hide_money: false, print_amounts: true } as const;
  const layout = buildSlipLayouts(trip, settings, SAFE_PRINTER, t)[0]!;
  expect(layout.rows).toContainEqual(expect.objectContaining({ label: "डिस्काउंट", value: "-₹1" }));
  expect(buildSlipLayouts(trip, settings)[0]!.rows).toContainEqual(
    expect.objectContaining({ label: dictionaries.mr["challan.discount"] }),
  );
  expect(
    JSON.stringify(buildSlipLayouts(trip, { ...settings, hide_money: true }, SAFE_PRINTER, t)),
  ).not.toContain("डिस्काउंट");
});
