import { strToU8, zipSync } from "fflate";
import { describe, expect, it } from "vitest";
import {
  bool,
  CellError,
  date,
  integer,
  milli,
  oneOf,
  paise,
  phone,
  scaled,
  text,
} from "../src/import/parse.ts";
import { readXlsx, XlsxError } from "../src/import/xlsx-read.ts";

const codeOf = (fn: () => unknown) => {
  try {
    fn();
  } catch (e) {
    if (e instanceof CellError) return e.code;
    throw e;
  }
  return null;
};

describe("cell parsers", () => {
  it("scaled/paise/milli keep integers and refuse extra decimals", () => {
    expect(paise(1234.5)).toBe(123_450);
    expect(paise("₹ 1,23,456.78")).toBe(12_345_678);
    expect(paise(0.1)).toBe(10);
    expect(paise(-250)).toBe(-25_000);
    expect(paise("12.500")).toBe(1250); // trailing zeros are not extra precision
    expect(milli(4.5)).toBe(4500);
    expect(milli("0.001")).toBe(1);
    expect(scaled(null, 2)).toBeNull();
    expect(codeOf(() => paise(1.234))).toBe("too_many_decimals");
    expect(codeOf(() => paise("12.345"))).toBe("too_many_decimals");
    expect(codeOf(() => paise("abc"))).toBe("not_a_number");
    expect(codeOf(() => paise(Number.NaN))).toBe("not_a_number");
    expect(codeOf(() => paise(-1, { min: 0 }))).toBe("out_of_range");
    expect(codeOf(() => paise(1e20))).toBe("out_of_range");
    expect(codeOf(() => integer(400, 0, 365))).toBe("out_of_range");
    expect(integer("30", 0, 365)).toBe(30);
  });

  it("text trims and limits", () => {
    expect(text("  Patil  ", 10)).toBe("Patil");
    expect(text(null, 10)).toBeNull();
    expect(text(12345, 10)).toBe("12345");
    expect(codeOf(() => text("x".repeat(11), 10))).toBe("too_long");
  });

  it("bool and oneOf accept the usual words", () => {
    expect(bool("Yes")).toBe(true);
    expect(bool(1)).toBe(true);
    expect(bool("no")).toBe(false);
    expect(bool(null)).toBeNull();
    expect(codeOf(() => bool("maybe"))).toBe("not_yes_no");
    expect(oneOf("Per Trip", ["per_trip", "bulk"] as const)).toBe("per_trip");
    expect(oneOf(null, ["a"] as const)).toBeNull();
    expect(codeOf(() => oneOf("zzz", ["a"] as const))).toBe("not_allowed");
  });

  it("phone normalizes to +91 and refuses other shapes", () => {
    expect(phone("98765 43210")).toBe("+919876543210");
    expect(phone(9876543210)).toBe("+919876543210");
    expect(phone("+91 98765-43210")).toBe("+919876543210");
    expect(phone("919876543210")).toBe("+919876543210");
    expect(phone(null)).toBeNull();
    expect(codeOf(() => phone("12345"))).toBe("bad_phone");
    expect(codeOf(() => phone("+14155550123"))).toBe("bad_phone");
  });

  it("date reads ISO, dd/mm/yyyy and Excel serial numbers", () => {
    expect(date("2026-12-05")).toBe("2026-12-05");
    expect(date("5/12/2026")).toBe("2026-12-05");
    expect(date("05-12-2026")).toBe("2026-12-05");
    expect(date(46_361)).toBe("2026-12-05"); // 1899-12-30 + 46361 days
    expect(date(46_361.75)).toBe("2026-12-05");
    expect(date(null)).toBeNull();
    for (const bad of ["2026-13-01", "31/02/2026", "tomorrow", 12, 999_999])
      expect(
        codeOf(() => date(bad as never)),
        String(bad),
      ).toBe("bad_date");
  });
});

const wrap = (inner: string) =>
  `<?xml version="1.0"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>${inner}</sheetData></worksheet>`;

function zip(parts: Record<string, string>) {
  return zipSync(Object.fromEntries(Object.entries(parts).map(([k, v]) => [k, strToU8(v)])));
}

const WORKBOOK = (target: string) => ({
  "xl/workbook.xml": `<workbook xmlns:r="x"><sheets><sheet name="Data" sheetId="1" r:id="rId9"/></sheets></workbook>`,
  "xl/_rels/workbook.xml.rels": `<Relationships><Relationship Id="rId1" Type="x" Target="other.xml"/><Relationship Id="rId9" Type="x" Target="${target}"/></Relationships>`,
});

describe("readXlsx", () => {
  it("checks workbook dimensions before allocating sparse rows or cells", () => {
    const make = (rows: string) =>
      zip({
        "xl/workbook.xml": "<workbook/>",
        "xl/worksheets/sheet1.xml": wrap(rows),
      });
    expect(readXlsx(make('<row r="10001"><c r="BL10001"><v>1</v></c></row>')).at(-1)).toHaveLength(64);
    expect(() => readXlsx(make('<row r="10002"><c r="A10002"><v>1</v></c></row>'))).toThrow(
      expect.objectContaining({ reason: "sheet_too_large" }),
    );
    expect(() => readXlsx(make('<row r="1"><c r="BM1"><v>1</v></c></row>'))).toThrow(
      expect.objectContaining({ reason: "sheet_too_large" }),
    );
  });

  it("applies the decompression budget across XML parts", () => {
    const padding = " ".repeat(11 * 1024 * 1024);
    const bytes = zip({
      "xl/workbook.xml": `<workbook>${padding}</workbook>`,
      "xl/worksheets/sheet1.xml": wrap(padding),
    });
    expect(() => readXlsx(bytes)).toThrow(expect.objectContaining({ reason: "sheet_too_large" }));
  });

  it("reads shared strings (with rich text and entities), numbers, sparse cells, and the sheet the workbook names", () => {
    const bytes = zip({
      ...WORKBOOK("worksheets/data1.xml"),
      "xl/sharedStrings.xml": `<sst><si><t>name</t></si><si><r><t>Pa</t></r><r><t xml:space="preserve">til &amp; Sons</t></r></si><si><t>&#x924;&#2350;</t></si></sst>`,
      "xl/worksheets/data1.xml": wrap(
        `<row r="1"><c r="A1" t="s"><v>0</v></c><c r="C1" t="s"><v>2</v></c></row>` +
          `<row r="2"/><row r="3"><c r="A3" t="s"><v>1</v></c><c r="B3"><v>46361</v></c><c r="D3" t="b"><v>1</v></c><c r="E3" t="str"><v>x &lt; y</v></c><c r="F3" t="inlineStr"><is><t>   </t></is></c><c r="G3"/></row>`,
      ),
      "xl/worksheets/sheet1.xml": wrap(`<row r="1"><c r="A1"><v>999</v></c></row>`), // decoy
    });
    expect(readXlsx(bytes)).toEqual([
      ["name", null, "तम"],
      [],
      ["Patil & Sons", 46_361, null, 1, "x < y", null, null],
    ]);
  });

  it("falls back to sheet1 without relationships and tolerates rows without r attributes", () => {
    const bytes = zip({
      "xl/workbook.xml": "<workbook><sheets><sheet name='A'/></sheets></workbook>",
      "xl/worksheets/sheet1.xml": wrap(
        `<row><c t="inlineStr"><is><t>a</t></is></c><c><v>2</v></c></row><row><c><v>3</v></c></row>`,
      ),
    });
    expect(readXlsx(bytes)).toEqual([["a", 2], [3]]);
  });

  it("rejects things that are not a workbook", () => {
    const reason = (b: Uint8Array) => {
      try {
        readXlsx(b);
      } catch (e) {
        return e instanceof XlsxError ? e.reason : "other";
      }
      return null;
    };
    expect(reason(strToU8("not a zip"))).toBe("not_xlsx");
    expect(reason(zip({ "readme.txt": "hi" }))).toBe("not_xlsx");
    expect(reason(zip({ "xl/workbook.xml": "<workbook/>" }))).toBe("no_sheet");
  });

  it("refuses a numeric entity past U+10FFFF as not a workbook, and reads the largest valid one", () => {
    const sheet = (text: string) =>
      zip({
        "xl/workbook.xml": "<workbook/>",
        "xl/worksheets/sheet1.xml": wrap(
          `<row r="1"><c r="A1" t="inlineStr"><is><t>${text}</t></is></c></row>`,
        ),
      });
    for (const bad of ["&#x110000;", "&#1114112;", "&#99999999999999999999;", "&#xFFFFFFFFFFFFFFFFFF;"])
      expect(() => readXlsx(sheet(bad)), bad).toThrow(expect.objectContaining({ reason: "not_xlsx" }));
    expect(readXlsx(sheet("&#x10FFFF;&#65;"))).toEqual([["\u{10FFFF}A"]]);
  });

  it("does not read a worksheet that decompresses past the limit", () => {
    const huge = wrap(`<row r="1"><c r="A1"><v>1</v></c></row>`) + " ".repeat(21 * 1024 * 1024);
    const bytes = zip({ "xl/workbook.xml": "<workbook/>", "xl/worksheets/sheet1.xml": huge });
    expect(() => readXlsx(bytes)).toThrow(XlsxError);
  });
});
