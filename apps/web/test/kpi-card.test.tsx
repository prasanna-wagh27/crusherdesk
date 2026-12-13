import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import { KpiCard } from "../src/components/ui/index.ts";

it("never truncates a KPI amount: it scales with its card, can wrap, and keeps the full value in the title", () => {
  const html = renderToStaticMarkup(
    <KpiCard
      label="Sales"
      value="₹12,34,567.50"
      sub="Total of the first 100 entries only. Load more to see all."
    />,
  );
  expect(html).toContain('title="₹12,34,567.50"');
  expect(html).toContain("₹12,34,567.50");
  expect(html).toContain("@container");
  expect(html).toContain("13cqi");
  expect(html).toContain("[overflow-wrap:anywhere]");
  const value = html.slice(html.indexOf('title="₹'), html.indexOf("₹12,34,567.50</span>"));
  expect(value).not.toContain("truncate");
  // the hint line wraps too, so a warning is read in full
  expect(html).toMatch(/break-words[^>]*>Total of the first 100/);
});

it("adds no title for a rich value and still renders it", () => {
  const html = renderToStaticMarkup(<KpiCard label="Cash" value={<b>₹1</b>} />);
  expect(html).not.toContain("title=");
  expect(html).toContain("<b>₹1</b>");
});
