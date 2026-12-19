import { translate } from "@crusherdesk/i18n";
import { describe, expect, it } from "vitest";
import {
  avatarIndex,
  cashTone,
  figureRuns,
  monogram,
  quickColumns,
  stepQty,
  tableRows,
  tagTone,
  tripMoney,
} from "../src/core/cabin-ui.ts";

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

describe("figureRuns", () => {
  it("marks plates and times, and keeps the text intact", () => {
    const text = "MH-20-AT-8766 · खडी 20 मिमी · 3:04 pm · 22-BH-1234-AA";
    const runs = figureRuns(text);
    expect(runs.map((r) => r.text).join("")).toBe(text);
    expect(runs.filter((r) => r.figure).map((r) => r.text)).toEqual([
      "MH-20-AT-8766",
      "3:04 pm",
      "22-BH-1234-AA",
    ]);
  });
  it("leaves plain words and bare numbers alone", () => {
    expect(figureRuns("खडी 20 मिमी • 5 ब्रास")).toEqual([{ text: "खडी 20 मिमी • 5 ब्रास", figure: false }]);
    expect(figureRuns("")).toEqual([]);
  });
});

describe("stepQty", () => {
  it("steps by the amount, keeps one decimal and stops at zero", () => {
    expect(stepQty(2, 1)).toBe(3);
    expect(stepQty(0.2, 0.1)).toBe(0.3);
    expect(stepQty(0.5, -1)).toBe(0);
  });
});

describe("monogram", () => {
  it("uses one letter for Devanagari and two initials for Latin names", () => {
    expect(monogram("सुरेश पाटील")).toBe("स");
    expect(monogram("  महालक्ष्मी  ")).toBe("म");
    expect(monogram("ओम crusher")).toBe("ओ");
    expect(monogram("ganesh traders ltd")).toBe("GT");
    expect(monogram("Raju")).toBe("R");
    expect(monogram("")).toBe("");
  });
});

describe("avatar tint", () => {
  it("gives a name the same tint every time, ignoring case and outer spaces", () => {
    expect(avatarIndex("Manoj crusher", 5)).toBe(avatarIndex("  manoj CRUSHER ", 5));
    for (const name of ["सुरेश पाटील", "ओम crusher", "ABc", ""]) {
      const i = avatarIndex(name, 5);
      expect(i).toBeGreaterThanOrEqual(0);
      expect(i).toBeLessThan(5);
    }
    expect(avatarIndex("x", 0)).toBe(0);
  });
  it("spreads different names over the tints", () => {
    const names = ["Manoj", "Ajay", "ओम", "पुणे", "ABc", "Ganesh", "Raju", "सुरेश"];
    expect(new Set(names.map((n) => avatarIndex(n, 5))).size).toBeGreaterThan(2);
  });
});

describe("searchable table", () => {
  const rows = [
    { name: "सुरेश पाटील", reg: "MH-20-AT-8766", paise: 250_000 },
    { name: "Ganesh", reg: "MH-21-BH-1290", paise: 150_000 },
    { name: "Raju", reg: "MH-20-Z-6666", paise: 330_000 },
  ];
  const text = (r: (typeof rows)[number]) => `${r.name} ${r.reg}`;
  it("finds vehicle numbers however they are typed, and names in any case", () => {
    expect(tableRows(rows, "mh 20", text).map((r) => r.name)).toEqual(["सुरेश पाटील", "Raju"]);
    expect(tableRows(rows, "mh20at", text)).toHaveLength(1);
    expect(tableRows(rows, "GANESH", text)[0]?.reg).toBe("MH-21-BH-1290");
    expect(tableRows(rows, "पाटील", text)).toHaveLength(1);
    expect(tableRows(rows, "  ", text)).toHaveLength(3);
    expect(tableRows(rows, "zzz", text)).toEqual([]);
  });
  it("sorts by numbers or text, either way, without touching the input", () => {
    const byAmount = tableRows(rows, "", text, { by: (r) => r.paise, desc: true });
    expect(byAmount.map((r) => r.paise)).toEqual([330_000, 250_000, 150_000]);
    expect(tableRows(rows, "", text, { by: (r) => r.reg }).map((r) => r.name)).toEqual([
      "सुरेश पाटील",
      "Raju",
      "Ganesh",
    ]);
    expect(rows[0]?.name).toBe("सुरेश पाटील");
  });
});
