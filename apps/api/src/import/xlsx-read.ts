import { strFromU8, unzipSync } from "fflate";

/** A cell as the import sees it: text, a number, or empty. Dates arrive as Excel serial numbers. */
export type Cell = string | number | null;

const MAX_XML_BYTES = 20 * 1024 * 1024;
const MAX_ROWS = 10_001; // Includes the header.
const MAX_COLUMNS = 64;
const WANTED = /^xl\/(workbook\.xml|_rels\/workbook\.xml\.rels|sharedStrings\.xml|worksheets\/[^/]+\.xml)$/;

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };
/** A numeric entity past U+10FFFF is not XML: the file is refused, never a crash. */
const fromCodePoint = (n: number) => {
  if (!(n <= 0x10ffff)) throw new XlsxError("not_xlsx");
  return String.fromCodePoint(n);
};
const unescapeXml = (s: string) =>
  s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e: string) => {
    if (e.startsWith("#x")) return fromCodePoint(Number.parseInt(e.slice(2), 16));
    if (e.startsWith("#")) return fromCodePoint(Number.parseInt(e.slice(1), 10));
    return ENTITIES[e.toLowerCase()] ?? m;
  });

/** Text of every <t>…</t> in a fragment (rich text splits one string over several runs). */
const textOf = (xml: string) =>
  [...xml.matchAll(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g)].map((m) => unescapeXml(m[1]!)).join("");

/** "C12" → column index 2. */
function columnIndex(ref: string): number {
  let n = 0;
  for (const ch of ref.replace(/[0-9]/g, "")) n = n * 26 + (ch.charCodeAt(0) - 64);
  return n - 1;
}

export class XlsxError extends Error {
  readonly reason: "not_xlsx" | "no_sheet" | "sheet_too_large";
  constructor(reason: XlsxError["reason"]) {
    super(reason);
    this.name = "XlsxError";
    this.reason = reason;
  }
}

/**
 * Rows of the first worksheet of an .xlsx file as arrays of cells (blank cells are null). Reads
 * shared and inline strings and numbers; formulas yield their cached value. Nothing is evaluated
 * and no external reference is followed.
 */
export function readXlsx(bytes: Uint8Array): Cell[][] {
  let parts: Record<string, Uint8Array>;
  let remaining = MAX_XML_BYTES;
  try {
    parts = unzipSync(bytes, {
      filter: (f) => {
        if (!WANTED.test(f.name)) return false;
        // Stored entries are allocated by compressed size; deflated entries by original size.
        remaining -= f.compression === 0 ? f.size : f.originalSize;
        if (remaining < 0 || (f.compression === 8 && f.originalSize === 0))
          throw new XlsxError("sheet_too_large");
        return true;
      },
    });
  } catch (error) {
    if (error instanceof XlsxError) throw error;
    throw new XlsxError("not_xlsx");
  }
  const workbook = parts["xl/workbook.xml"];
  if (!workbook) throw new XlsxError("not_xlsx");

  // first <sheet r:id="..."/> → its target in the workbook relationships; fall back to sheet1
  const wb = strFromU8(workbook);
  const rid = /<sheet\b[^>]*\br:id="([^"]+)"/.exec(wb)?.[1];
  let path = "xl/worksheets/sheet1.xml";
  const rels = parts["xl/_rels/workbook.xml.rels"];
  if (rid && rels) {
    for (const m of strFromU8(rels).matchAll(/<Relationship\b[^>]*>/g)) {
      if (/\bId="([^"]+)"/.exec(m[0])?.[1] === rid) {
        const target = /\bTarget="([^"]+)"/.exec(m[0])?.[1];
        if (target) path = target.startsWith("/") ? target.slice(1) : `xl/${target}`;
      }
    }
  }
  const sheet = parts[path];
  if (!sheet) throw new XlsxError("no_sheet");

  const sst = parts["xl/sharedStrings.xml"];
  const shared = sst
    ? [...strFromU8(sst).matchAll(/<si\b[^>]*>([\s\S]*?)<\/si>/g)].map((m) => textOf(m[1]!))
    : [];

  const rows: Cell[][] = [];
  for (const rm of strFromU8(sheet).matchAll(/<row\b([^>]*?)(?:\/>|>([\s\S]*?)<\/row>)/g)) {
    const rAttr = /\br="(\d+)"/.exec(rm[1]!)?.[1];
    const rowNo = rAttr ? Number(rAttr) : rows.length + 1;
    if (!Number.isSafeInteger(rowNo) || rowNo < 1 || rowNo > MAX_ROWS) throw new XlsxError("sheet_too_large");
    const cells: Cell[] = [];
    for (const cm of (rm[2] ?? "").matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
      const attrs = cm[1]!;
      const ref = /\br="([A-Z]+)\d+"/.exec(attrs)?.[1];
      const col = ref ? columnIndex(ref) : cells.length;
      if (!Number.isSafeInteger(col) || col < 0 || col >= MAX_COLUMNS) throw new XlsxError("sheet_too_large");
      const type = /\bt="([^"]+)"/.exec(attrs)?.[1];
      const body = cm[2] ?? "";
      const v = /<v>([\s\S]*?)<\/v>/.exec(body)?.[1];
      let value: Cell = null;
      if (type === "inlineStr") value = textOf(body);
      else if (type === "s") value = v === undefined ? null : (shared[Number(v)] ?? null);
      else if (type === "str" || type === "e") value = v === undefined ? null : unescapeXml(v);
      else if (type === "b") value = v === "1" ? 1 : 0;
      else if (v !== undefined && v !== "") value = Number(v);
      if (typeof value === "string") value = value.trim() === "" ? null : value;
      while (cells.length < col) cells.push(null);
      cells[col] = value;
    }
    while (rows.length < rowNo - 1) rows.push([]);
    rows[rowNo - 1] = cells;
  }
  return rows;
}
