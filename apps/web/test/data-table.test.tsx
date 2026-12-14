import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import { type Column, DataTable, stackedRow } from "../src/components/ui/index.ts";

type Row = { id: string; name: string; status: string | null; plant: string };
const rows: Row[] = [
  { id: "1", name: "Shree Stone", status: null, plant: "Chakan" },
  { id: "2", name: "Om Traders", status: "Blocked", plant: "Wagholi" },
];
const columns: Column<Row>[] = [
  { key: "name", header: "Name", cell: (r) => r.name },
  { key: "plant", header: "Plant", cell: (r) => r.plant },
  { key: "status", header: "", cell: (r) => r.status },
  { key: "actions", header: "Actions", cell: (r) => <button type="button">Edit {r.id}</button> },
];
const table = (props: Partial<Parameters<typeof DataTable<Row>>[0]>) =>
  renderToStaticMarkup(<DataTable columns={columns} rows={rows} rowKey={(r) => r.id} {...props} />);

it("renders a phone list from mobileRow beside the desktop table", () => {
  const html = table({ mobileRow: (r) => <p data-row={r.id}>{r.name}</p> });
  expect(html).toContain('<ul class="divide-y md:hidden">');
  expect(html).toContain('data-row="1"');
  expect(html).toContain('data-row="2"');
  expect(html).toContain("hidden md:block"); // the table is for wider screens only
});

it("builds a stacked phone row from the columns with the row buttons last, never off-screen", () => {
  const html = table({ stacked: true });
  expect(html).toContain("md:hidden");
  const phone = html.slice(0, html.indexOf("<table"));
  expect(phone).toContain("<dt");
  expect(phone).toContain("Plant");
  expect(phone).toContain("Wagholi");
  // a blank value (no status) is left out; a column without a header shows its value alone
  expect(phone.match(/Blocked/g)).toHaveLength(1);
  // the actions column is not a label/value line but a row of buttons after them
  expect(phone).not.toContain(">Actions<");
  expect(phone.indexOf("Edit 1")).toBeGreaterThan(phone.indexOf("Chakan"));
  expect(phone).toContain("flex-wrap");
});

it("keeps the sideways-scrolling table when no phone layout is given", () => {
  const html = table({});
  expect(html).not.toContain("md:hidden");
  expect(html).toContain("overflow-x-auto");
});

it("stacks a row with only a title and treats an 'action' key as buttons", () => {
  const html = renderToStaticMarkup(
    <>
      {stackedRow<Row>([columns[0]!])(rows[0]!)}
      {stackedRow<Row>([
        columns[0]!,
        { key: "action", header: "Do", cell: () => <button type="button">Go</button> },
      ])(rows[0]!)}
    </>,
  );
  expect(html).toContain("Shree Stone");
  expect(html).not.toContain("<dl");
  expect(html).toContain("Go");
  expect(html).not.toContain(">Do<");
});
