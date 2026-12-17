import { translate } from "@crusherdesk/i18n";
import { describe, expect, it } from "vitest";
import { cashTone, quickColumns, tagTone, tripMoney } from "../src/core/cabin-ui.ts";

describe("trip row money", () => {
  it("shows the amount for a priced trip", () => {
    expect(tripMoney(250_000, true, false)).toEqual({ kind: "amount", paise: 250_000 });
  });
  it("shows a no-rate pill for an unrated trip, never ₹0 or a blank", () => {
    expect(tripMoney(null, true, false)).toEqual({ kind: "noRate" });
    expect(translate("mr", "trips.noRate")).toBe("दर नाही");
    expect(translate("en", "trips.noRate")).toBe("No rate");
  });
  it("shows no money at all under Hide Money, and only the status on a cancelled trip", () => {
    expect(tripMoney(250_000, false, false)).toEqual({ kind: "hidden" });
    expect(tripMoney(null, false, false)).toEqual({ kind: "hidden" });
    expect(tripMoney(null, true, true)).toEqual({ kind: "hidden" });
  });
  it("maps trip statuses to list pill tones", () => {
    expect(tagTone("secondary")).toBe("muted");
    expect(tagTone("primary")).toBe("warning");
    expect(tagTone("danger")).toBe("danger");
  });
});

describe("cash book rows", () => {
  it("tell money in, money out and spending apart by icon and tint", () => {
    expect(cashTone("in")).toMatchObject({ icon: "arrow-down-left", tint: "in" });
    expect(cashTone("out")).toMatchObject({ icon: "arrow-up-right", tint: "out" });
    expect(cashTone("expense")).toMatchObject({ icon: "file-minus", tint: "neutral" });
    expect(cashTone("handover").icon).toBe("repeat");
    expect(cashTone("diesel").icon).toBe("droplet");
  });
});

describe("dashboard quick actions", () => {
  it("fit up to 4 in a row, otherwise rows of 3", () => {
    expect([1, 3, 4, 5, 6].map(quickColumns)).toEqual([1, 3, 4, 3, 3]);
    expect(quickColumns(0)).toBe(1);
  });
});
