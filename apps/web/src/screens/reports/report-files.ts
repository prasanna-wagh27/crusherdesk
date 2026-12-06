import { buildXlsx, type XlsxSheet } from "@crusherdesk/shared/xlsx";

const visible = (key: string) => key !== "id" && !key.endsWith("_id") && !key.endsWith("_ids");
type Data = Record<string, unknown>;
const isRow = (value: unknown): value is Data =>
  value !== null && typeof value === "object" && !Array.isArray(value);

export function reportSheets(data: Data): XlsxSheet[] {
  const sheets: XlsxSheet[] = [];
  const append = (name: string, rows: Data[]) => {
    const keys = [...new Set(rows.flatMap(Object.keys))].filter(visible);
    if (!keys.length) return;
    sheets.push({
      name,
      header: keys,
      rows: rows.map((row) =>
        keys.map((key) => {
          const value = row[key];
          if (typeof value === "string" || typeof value === "number") return value;
          if (value === undefined || value === null) return null;
          return Array.isArray(value) ? value.join(" / ") : String(value);
        }),
      ),
    });
  };
  const summary: Data = {};
  for (const [key, value] of Object.entries(data)) {
    if (!visible(key)) continue;
    if (Array.isArray(value) && value.length && value.every(isRow)) append(key, value);
    else if (isRow(value)) append(key, [value]);
    else if (!Array.isArray(value) || value.length) summary[key] = value;
  }
  append("summary", [summary]);
  return sheets.length ? sheets : [{ name: "report", header: ["Rows"], rows: [] }];
}

const csvCell = (v: string | number | null) => {
  if (v === null) return "";
  if (typeof v === "number") return String(v);
  // Protect spreadsheet opening of exported user-entered strings.
  const safe = /^[\s\uFEFF]*[=+@-]/u.test(v) || /^[\t\r\n]/.test(v) ? `'${v}` : v;
  return `"${safe.replaceAll('"', '""')}"`;
};

export function reportCsv(sheets: XlsxSheet[]) {
  return `\uFEFF${sheets
    .map(({ name, header, rows }) =>
      [[name], header, ...rows].map((r) => r.map(csvCell).join(",")).join("\r\n"),
    )
    .join("\r\n\r\n")}`;
}

export function saveReportFile(report: string, data: Data, format: "xlsx" | "csv") {
  const sheets = reportSheets(data);
  const blob =
    format === "xlsx"
      ? new Blob([Uint8Array.from(buildXlsx(sheets))], {
          type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        })
      : new Blob([reportCsv(sheets)], { type: "text/csv;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = `${report}.${format}`;
  anchor.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}
