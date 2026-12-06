export const PDF_REPORT_MAX_DAYS = 366;
export const PDF_REPORT_MAX_ROWS = 2_000;

export function pdfReportRangeFits(from: string, to: string) {
  const days = (Date.parse(to) - Date.parse(from)) / 86_400_000 + 1;
  return days >= 1 && days <= PDF_REPORT_MAX_DAYS;
}
