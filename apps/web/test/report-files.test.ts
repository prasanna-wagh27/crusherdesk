import { expect, it } from "vitest";
import { reportCsv, reportSheets } from "../src/screens/reports/report-files.ts";

it("keeps report totals and currency values and escapes formulas in CSV strings", () => {
  const sheets = reportSheets({
    rows: [{ party_id: "internal", party_name: ' =HYPERLINK("bad")', total_paise: -1200 }],
    totals: { amount_paise: -1200 },
    days: 1,
  });
  expect(sheets.map((sheet) => sheet.name)).toEqual(["rows", "totals", "summary"]);
  expect(sheets[0]?.header).toEqual(["party_name", "total_paise"]);
  expect(sheets[1]?.rows).toEqual([[-1200]]);
  expect(reportCsv(sheets)).toContain('"\' =HYPERLINK(""bad"")",-1200');
  expect(reportCsv(sheets)).not.toContain("internal");
});
