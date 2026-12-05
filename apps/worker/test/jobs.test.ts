import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { strFromU8, unzipSync } from "fflate";
import { afterAll, describe, expect, it } from "vitest";
import { insideRoot, purgeFiles } from "../src/jobs/purge-files.ts";
import { buildXlsx, columnName } from "../src/jobs/xlsx.ts";

describe("columnName", () => {
  it.each([
    [0, "A"],
    [25, "Z"],
    [26, "AA"],
    [27, "AB"],
    [701, "ZZ"],
    [702, "AAA"],
  ])("%i → %s", (i, name) => expect(columnName(i)).toBe(name));
});

describe("buildXlsx", () => {
  const files = (bytes: Uint8Array) => unzipSync(bytes);

  it("is a zip with a content-types part, a workbook, and one sheet part per sheet", () => {
    const parts = files(
      buildXlsx([
        { name: "Tax invoices", header: ["No", "Total"], rows: [["INV-1", 123_456]] },
        { name: "Expenses", header: ["Category"], rows: [] },
      ]),
    );
    expect(Object.keys(parts).sort()).toEqual([
      "[Content_Types].xml",
      "_rels/.rels",
      "xl/_rels/workbook.xml.rels",
      "xl/workbook.xml",
      "xl/worksheets/sheet1.xml",
      "xl/worksheets/sheet2.xml",
    ]);
    const wb = strFromU8(parts["xl/workbook.xml"]!);
    expect(wb).toContain('name="Tax invoices"');
    expect(wb).toContain('name="Expenses"');
    const s1 = strFromU8(parts["xl/worksheets/sheet1.xml"]!);
    expect(s1).toContain('<c r="A1" t="inlineStr">');
    expect(s1).toContain('<c r="B2"><v>123456</v></c>');
    expect(s1).toContain("INV-1");
  });

  it("escapes markup, strips control characters, keeps Marathi, skips nulls, cleans sheet names", () => {
    const parts = files(
      buildXlsx([
        {
          name: "A/B:C?*[x]".padEnd(40, "z"),
          header: ["Name"],
          rows: [['<b>&"x"\u0001</b>'], ["पाटील बिल्डर्स"], [null], [Number.NaN]],
        },
      ]),
    );
    const sheet = strFromU8(parts["xl/worksheets/sheet1.xml"]!);
    expect(sheet).not.toContain("<b>");
    expect(sheet).toContain("&#60;b&#62;&#38;&#34;x&#34;&#60;/b&#62;");
    expect(sheet).not.toContain("\u0001");
    expect(sheet).toContain("पाटील बिल्डर्स");
    expect(sheet).toContain("<v>0</v>"); // NaN never reaches the file
    expect(sheet).not.toContain('r="A4"></c>');
    const name = /sheet name="([^"]*)"/.exec(strFromU8(parts["xl/workbook.xml"]!))![1]!;
    expect(name).toHaveLength(31);
    expect(name).not.toMatch(/[\\/?*[\]:]/);
  });
});

describe("insideRoot and purgeFiles", () => {
  let root: string;
  const setup = async () => {
    root = await mkdtemp(join(tmpdir(), "cd-worker-"));
    await mkdir(join(root, "files", "acct", "trips"), { recursive: true });
    await mkdir(join(root, "support", "CD-0007"), { recursive: true });
    await writeFile(join(root, "files", "acct", "trips", "a.jpg"), "x");
    await writeFile(join(root, "support", "CD-0007", "bundle.zip"), "x");
    return { files: join(root, "files"), support: join(root, "support") };
  };
  afterAll(async () => {
    if (root) await rm(root, { recursive: true, force: true });
  });
  const exists = (p: string) =>
    stat(p).then(
      () => true,
      () => false,
    );

  it("a key that leaves the root is not a path", () => {
    expect(insideRoot("/srv/files", "acct/a.jpg")).toBe("/srv/files/acct/a.jpg");
    expect(insideRoot("/srv/files", "../etc/passwd")).toBeNull();
    expect(insideRoot("/srv/files", "/etc/passwd")).toBeNull();
    expect(insideRoot("/srv/files", "..")).toBeNull();
  });

  it("deletes the stored files and support folders; a missing file is fine, so a retry succeeds", async () => {
    const roots = await setup();
    // no case numbers: the database is not touched
    const done = await purgeFiles({} as never, roots, {
      account_id: "00000000-0000-4000-8000-000000000001",
      storage_keys: ["acct/trips/a.jpg", "acct/trips/missing.jpg"],
      case_nos: ["../../etc", "not-a-case"],
    });
    expect(done).toEqual({ files: 2, cases: 0 });
    expect(await exists(join(roots.files, "acct/trips/a.jpg"))).toBe(false);
    expect(await exists(join(roots.support, "CD-0007/bundle.zip"))).toBe(true); // an invalid case no is ignored
    expect(await readFile(join(roots.support, "CD-0007/bundle.zip"), "utf8")).toBe("x");
  });

  it("a storage key outside the files root is refused before anything else is touched", async () => {
    const roots = await setup();
    await expect(
      purgeFiles({} as never, roots, {
        account_id: "a",
        storage_keys: ["../support/CD-0007/bundle.zip"],
        case_nos: [],
      }),
    ).rejects.toThrow("storage_key_outside_root");
    expect(await exists(join(roots.support, "CD-0007/bundle.zip"))).toBe(true);
  });
});
