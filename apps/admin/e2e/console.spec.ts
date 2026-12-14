import { expect, type Page, test } from "@playwright/test";
import { CASE_NO, freshCode, OWNER_EMAIL, PASSWORD, SEED_COMPANY, SUPPORT_EMAIL } from "./local-stack.ts";

// Real browser flows of the Outgrid console (docs/spec/admin-panel.md §8). One signed-in owner
// session is shared by the serial flows: each later flow builds on the company the earlier one made.

const OWNER_TOTP = () => process.env.ADMIN_E2E_OWNER_TOTP as string;
const COMPANY = { name: "Shiv Stone Crusher", code: "SHIVE2", phone: "+919876500011" };

test.describe.configure({ mode: "serial" });

let page: Page;
let companyUrl = "";

test.beforeAll(async ({ browser }) => {
  page = await browser.newPage({ locale: "en-IN" });
});
test.afterAll(async () => {
  await page.close();
});

/** Opens a company section tab inside the workspace. */
const tab = (name: string) =>
  page.getByRole("navigation", { name: "Company sections" }).getByRole("button", { name });

test("1. login with password and authenticator code lands on the executive overview", async () => {
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "CrusherDesk Admin" })).toBeVisible();

  // A wrong password stays on the login form.
  await page.getByLabel("Email").fill(OWNER_EMAIL);
  await page.getByLabel("Password").fill("not-the-password");
  await page.getByRole("button", { name: "Continue" }).click();
  await expect(page.getByRole("alert")).toContainText("Wrong email, password");

  await page.getByLabel("Password").fill(PASSWORD);
  await page.getByRole("button", { name: "Continue" }).click();
  await page.getByLabel("Authenticator code").fill(await freshCode(OWNER_TOTP()));
  await page.getByRole("button", { name: "Verify" }).click();

  await expect(page.getByRole("heading", { name: "Overview", exact: true })).toBeVisible();
  const kpis = page.getByTestId("kpis");
  await expect(kpis.getByText("Active companies")).toBeVisible();
  await expect(kpis.getByText("Renewals due in 7 days")).toBeVisible();
  await expect(kpis.getByText("Open support cases")).toBeVisible();
  // The seeded company renews in five days and has an open blocking case.
  await expect(page.getByRole("list", { name: "Renewal alerts" })).toContainText("in 5 d");
  await expect(kpis).toContainText("1 blocking");
  await expect(page.getByRole("progressbar", { name: "OTP unique users today" })).toBeVisible();
  await expect(page.getByText("Postgres")).toBeVisible();
  await expect(page.getByText("No scratch-restore drill has been recorded yet.")).toBeVisible();
});

test("1b. the owner logs a DR drill and the card updates", async () => {
  await page.getByRole("button", { name: "Log DR drill" }).click();
  const box = page.getByRole("dialog");
  await box.getByLabel("Restore duration (minutes)").fill("21");
  await box.getByLabel("Notes (what was checked)").fill("pgBackRest restore on scratch VM");
  await box.getByRole("button", { name: "Save drill" }).click();
  await expect(page.getByText("Restore drill current")).toBeVisible();
  await expect(page.getByText("pgBackRest restore on scratch VM")).toBeVisible();
});

test("2. onboarding steps 1 to 3, masters and go-live", async () => {
  await page.getByRole("link", { name: "Companies", exact: true }).click();
  await page.getByRole("link", { name: "New company" }).click();

  // Step 1: company and company_code
  await page.getByLabel("Business name").fill(COMPANY.name);
  await page.getByLabel("Business name").blur();
  await expect(page.getByLabel("Company code")).not.toHaveValue(""); // suggested from the name
  await page.getByLabel("Company code").fill(COMPANY.code);
  await page.getByLabel("Owner contact phone").fill(COMPANY.phone);
  await page.getByLabel("City / district").fill("Pune");
  await page.getByRole("button", { name: "Create company" }).click();
  await expect(page).toHaveURL(/\/companies\/[0-9a-f-]{36}$/);
  companyUrl = new URL(page.url()).pathname;
  await expect(page.getByRole("heading", { name: COMPANY.name })).toBeVisible();

  // Step 2: plant with GSTIN
  await tab("Plants & settings").click();
  await expect(page.getByText("Step 2 · Plants")).toBeVisible();
  await expect(page.getByLabel("Trip entry")).toHaveValue("brass_only");
  await page.getByLabel("Plant name").fill("Chakan Plant");
  await page.getByLabel("Plant code").fill("CK");
  await page.getByLabel("Supplier GSTIN").fill("27AAPFU0939F1ZV");
  await page.getByLabel("Supplier address").fill("Plot 4, Chakan, Pune, Maharashtra");
  await page.getByLabel("GST invoices").check();
  await page.getByRole("button", { name: "Add plant" }).click();
  await expect(page.getByText("GST · 27AAPFU0939F1ZV")).toBeVisible();

  // Step 3: Company Admin first, then a cabin operator; each shows its credentials once
  await tab("Team & passwords").click();
  await expect(page.getByText("Step 3 · Company Admin & team")).toBeVisible();
  await page.getByLabel("Name", { exact: true }).fill("Suresh Patil");
  await page.getByLabel("Mobile (login)").fill("+919876500012");
  await page.getByRole("button", { name: "Create login" }).click();
  const drawer = page.getByRole("dialog");
  await expect(drawer.getByRole("heading", { name: "Copy credentials" })).toBeVisible();
  await expect(drawer).toContainText(`Company code: ${COMPANY.code}`);
  await expect(drawer).toContainText("Mobile: +919876500012");
  await expect(drawer).toContainText(/Password: \S{8,}/);
  // Closing before copying warns first: the password cannot be shown again.
  await page.keyboard.press("Escape");
  await expect(drawer.getByRole("alert")).toContainText("cannot be shown again");
  await drawer.getByRole("button", { name: "Close without copying" }).click();
  await expect(drawer).toBeHidden();
  await expect(page.getByText("Suresh Patil")).toBeVisible();
  await expect(page.getByText("Must change password", { exact: true })).toBeVisible();

  await page.getByLabel("Role").selectOption("operator");
  await page.getByLabel("Name", { exact: true }).fill("Ganesh Kale");
  await page.getByLabel("Mobile (login)").fill("+919876500013");
  await page.getByRole("button", { name: "Create login" }).click();
  await expect(page.getByRole("dialog")).toContainText("Password:");
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "Close without copying" }).click();
  await expect(page.getByText("Ganesh Kale")).toBeVisible();

  // Step 4: one customer and one material
  await tab("Masters & import").click();
  await expect(page.getByText("Step 4 · Masters")).toBeVisible();
  await page.getByLabel("Name", { exact: true }).fill("Patil Builders");
  await page.getByRole("button", { name: "Add customer" }).click();
  await expect(page.getByRole("listitem").filter({ hasText: "Patil Builders" })).toBeVisible();
  await page.getByRole("button", { name: "Materials", exact: true }).click();
  await page.getByLabel("Material name").fill("Aggregate 20mm");
  await expect(page.getByLabel("Rate per brass (₹)")).toBeHidden();
  await page.getByRole("button", { name: "Add material" }).click();
  await expect(page.getByRole("listitem").filter({ hasText: "Aggregate 20mm" })).toBeVisible();

  // Step 6: readiness passes, Mark Live, welcome packet
  await tab("Overview & plan").click();
  await expect(page.getByText("Step 6 · Go-live and WhatsApp handover")).toBeVisible();
  const goLive = page.getByRole("button", { name: "Mark live" });
  await expect(goLive).toBeEnabled();
  await goLive.click();
  const confirmLive = page.getByRole("dialog");
  await expect(confirmLive).toContainText("cannot be undone");
  await confirmLive.getByRole("button", { name: "Mark live" }).click();
  await expect(page.getByRole("button", { name: "Live", exact: true })).toBeDisabled();
  await expect(page.getByRole("button", { name: /Copy Marathi welcome packet/ })).toBeVisible();
});

test("3. the full-access workspace keeps the amber company banner, subscription editor and tabs", async () => {
  await page.goto("/companies");
  await page.getByPlaceholder("Code, company name or phone").fill(COMPANY.code);
  await page.getByRole("button", { name: COMPANY.code, exact: true }).click();
  await expect(page).toHaveURL(companyUrl);

  const banner = page.locator("div.sticky").filter({ hasText: `[${COMPANY.code}]` });
  await expect(banner).toContainText(`[${COMPANY.code}]`);
  await expect(banner).toContainText(COMPANY.name);
  await expect(banner.getByRole("link", { name: "Exit workspace" })).toBeVisible();
  expect(await banner.evaluate((el) => getComputedStyle(el).position)).toBe("sticky");

  // Every tab keeps the banner; Masters shows the rows made in step 4.
  await tab("Masters & import").click();
  await expect(banner).toBeVisible();
  await expect(page.getByRole("listitem").filter({ hasText: "Patil Builders" })).toBeVisible();
  await page.getByRole("button", { name: "Materials", exact: true }).click();
  await expect(page.getByRole("listitem").filter({ hasText: "Aggregate 20mm" })).toBeVisible();
  await tab("Trips, billing & cash").click();
  await expect(banner).toBeVisible();
  await expect(page.getByRole("heading", { name: COMPANY.name })).toBeVisible();

  await page.locator("#t-party").selectOption({ label: "Patil Builders" });
  await page.locator("#t-mat").selectOption({ label: "Aggregate 20mm" });
  await page.locator("#t-reg").fill("MH12AB1234");
  await page.locator("#t-qty").fill("2.5");
  await page.getByRole("button", { name: "Add trip", exact: true }).click();
  await expect(page.getByRole("listitem").filter({ hasText: "MH12AB1234" })).toBeVisible();

  const time = page.getByRole("listitem").filter({ hasText: "MH12AB1234" }).locator("time");
  const stamp = await time.getAttribute("datetime");
  const expected = new Date(stamp!).toLocaleTimeString("en-IN", {
    timeZone: "Asia/Kolkata",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: true,
  });
  await expect(time).toHaveText(`${expected} IST`);
  await expect(page.locator("#t-party")).toHaveCSS("appearance", "none");
  await expect(page.locator("#t-party")).toHaveCSS("padding-right", "40px");

  // Subscription editor
  await tab("Overview & plan").click();
  await expect(page.getByLabel("Company code")).toHaveValue(COMPANY.code);
  await page.getByLabel("Plan", { exact: true }).selectOption("growth");
  await page.getByLabel("Max plants").fill("2");
  await page.getByLabel("Internal notes (never shown to the company)").fill("Paid by UPI on onboarding");
  await page.getByRole("button", { name: "Save subscription" }).click();
  await expect(page.getByText("Subscription saved")).toBeVisible();
  await page.reload();
  await expect(page.getByLabel("Max plants")).toHaveValue("2");
  await expect(page.getByLabel("Plan", { exact: true })).toHaveValue("growth");

  // Exit workspace returns to the directory.
  await banner.getByRole("link", { name: "Exit workspace" }).click();
  await expect(page).toHaveURL(/\/companies$/);
});

test("edit team and master records without adding duplicate rows", async () => {
  await page.goto(companyUrl);
  await tab("Team & passwords").click();
  const operator = page.getByRole("listitem").filter({ hasText: "Ganesh Kale" });
  await operator.getByRole("button", { name: "Edit", exact: true }).click();
  await operator.getByLabel("Member name").fill("Ganesh K");
  await operator.getByRole("button", { name: "Save member" }).click();
  await expect(page.getByText("Ganesh K", { exact: true })).toBeVisible();

  await tab("Masters & import").click();
  const dialog = page.getByRole("dialog");
  const edit = (name: string) => page.getByRole("button", { name: `Edit ${name}`, exact: true });
  const save = async (oldName: string, newName: string) => {
    await dialog.getByRole("button", { name: "Save changes" }).click();
    await expect(dialog).toBeHidden();
    await expect(edit(newName)).toBeVisible();
    await expect(edit(oldName)).toHaveCount(0);
  };
  await edit("Patil Builders").click();
  await dialog.getByLabel("Name", { exact: true }).fill("Patil Construction");
  await save("Patil Builders", "Patil Construction");

  await page.getByRole("button", { name: "Suppliers", exact: true }).click();
  await page.getByLabel("Name", { exact: true }).fill("Stone Supply");
  await page.getByRole("button", { name: "Add supplier" }).click();
  await edit("Stone Supply").click();
  await dialog.getByLabel("Name", { exact: true }).fill("Pune Stone Supply");
  await save("Stone Supply", "Pune Stone Supply");

  await page.getByRole("button", { name: "Vehicles", exact: true }).click();
  await edit("MH12AB1234").click();
  await dialog.getByLabel("Registration no.").fill("MH12AB1235");
  await dialog.getByLabel("Capacity (brass)").fill("3.125");
  await save("MH12AB1234", "MH12AB1235");
  await edit("MH12AB1235").click();
  await expect(dialog.getByLabel("Capacity (brass)")).toHaveValue("3.125");
  await dialog.getByRole("button", { name: "Cancel" }).click();

  await page.getByRole("button", { name: "Materials", exact: true }).click();
  await edit("Aggregate 20mm").click();
  await dialog.getByLabel("Material name").fill("Stone 20mm");
  await dialog.getByLabel("Rate per brass (₹)").fill("15.25");
  await save("Aggregate 20mm", "Stone 20mm");
  await page.reload();
  await tab("Masters & import").click();
  await page.getByRole("button", { name: "Materials", exact: true }).click();
  await edit("Stone 20mm").click();
  await expect(dialog.getByLabel("Rate per brass (₹)")).toHaveValue("15.25");
  await dialog.getByRole("button", { name: "Cancel" }).click();
});

test("4. support case triage assigns an engineer from the team roster", async () => {
  await page.getByRole("link", { name: "Support", exact: true }).click();
  const row = page.getByRole("button", { name: new RegExp(CASE_NO) }).first();
  await expect(row).toBeVisible();
  await row.click();

  const drawer = page.getByRole("dialog");
  await expect(drawer.getByRole("heading", { name: new RegExp(CASE_NO) })).toBeVisible();
  await drawer.getByLabel("Status").selectOption("investigating");
  const assignee = drawer.getByLabel("Assigned to");
  await expect(assignee.getByRole("option", { name: /Ravi Support/ })).toHaveCount(1); // from GET /team
  await assignee.selectOption({ label: "Ravi Support · support" });
  await drawer.getByLabel(/Resolution notes/).fill("Printer driver reset; re-pair the 80 mm printer");
  await drawer.getByRole("button", { name: "Save case" }).click();
  await expect(page.getByText("Case updated")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("row", { name: new RegExp(`${CASE_NO}.*Ravi Support`) })).toBeVisible();
});

test("4b. fleet policy needs a fresh authenticator code", async () => {
  await page.getByRole("link", { name: "Fleet", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Fleet & printers" })).toBeVisible();
  await expect(page.getByText("No print results reported in this window.")).toBeVisible();
  await page.getByLabel("Recommended APK version").fill("1.4.0");
  await page.getByLabel("Minimum supported APK version").fill("1.2.0");
  await page.getByRole("button", { name: "Save policy" }).first().click();
  const box = page.getByRole("dialog");
  // wrong code first: the dialog stays open and says so
  await box.getByLabel("Authenticator code").fill("000000");
  await box.getByRole("button", { name: "Save policy" }).click();
  await expect(box.getByRole("alert")).toBeVisible();
  await box.getByLabel("Authenticator code").fill(await freshCode(OWNER_TOTP()));
  await box.getByRole("button", { name: "Save policy" }).click();
  await expect(page.getByText("Version policy saved")).toBeVisible();
  await page.reload();
  await expect(page.getByLabel("Recommended APK version")).toHaveValue("1.4.0");
});

test("4c. jobs page and team roster load", async () => {
  await page.getByRole("link", { name: "Jobs", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Jobs & OCR" })).toBeVisible();
  await expect(page.getByTestId("queues")).toContainText("diag-retention");
  await expect(page.getByText("No failed jobs")).toBeVisible();
  await page.getByRole("link", { name: "Team", exact: true }).click();
  await expect(page.getByRole("row", { name: new RegExp(SUPPORT_EMAIL) })).toBeVisible();
});

test("5. audit log viewer filters by company and exports CSV", async () => {
  await page.getByRole("link", { name: "Audit log", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Audit log" })).toBeVisible();

  await page.getByLabel("Company code").fill(COMPANY.code);
  await page.getByRole("button", { name: "Apply filters" }).click();
  const table = page.getByRole("table");
  await expect(table.getByText("account.create")).toBeVisible();
  await expect(table.getByText("account.subscription")).toBeVisible();
  await expect(table.getByText("workspace.mark_live")).toBeVisible();
  await expect(table.getByRole("cell", { name: COMPANY.code }).first()).toBeVisible();
  // nothing for another company leaks into the filtered list
  await expect(table.getByText(SEED_COMPANY)).toHaveCount(0);

  await page.getByLabel("Action").fill("account.create");
  await page.getByRole("button", { name: "Apply filters" }).click();
  await expect(table.getByText("account.subscription")).toHaveCount(0);
  await expect(table.getByText("account.create")).toBeVisible();

  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "Export CSV" }).click();
  const file = await download;
  expect(file.suggestedFilename()).toMatch(/^audit-log-\d{4}-\d{2}-\d{2}\.csv$/);
  const body = await (await import("node:fs/promises")).readFile((await file.path()) as string, "utf8");
  expect(body.split("\r\n")[0]).toContain("created_at,admin_email,action,target_company_code");
  expect(body).toContain("account.create");
  expect(body).toContain(COMPANY.code);
  expect(body).not.toContain("account.subscription");
});
