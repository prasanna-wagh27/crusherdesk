import { expect, type Page, test } from "@playwright/test";
import { codeAt, PASSWORD, PHONES } from "./local-stack.ts";

const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true }).last();
const dialog = (page: Page) => page.getByRole("dialog").last();

async function login(page: Page, phone: string, path: string) {
  await page.addInitScript(() => localStorage.setItem("crusherdesk.lang", "en"));
  await page.goto(path);
  // Login with OTP is the default view; these runs use the password fallback.
  await page.getByRole("button", { name: "Login with password" }).click();
  await page.getByLabel("Mobile Number").fill(phone);
  await page.getByLabel(/password/i).fill(PASSWORD);
  const identity = page.waitForResponse((r) => r.url().endsWith("/v1/me") && r.ok());
  await page.locator('button[type="submit"]').click();
  if (phone === PHONES.closing || phone === PHONES.purge) await confirmTotp(page, phone);
  return identity;
}

async function confirmTotp(page: Page, phone: typeof PHONES.closing | typeof PHONES.purge) {
  const box = dialog(page);
  const input = box.getByLabel(/code/i);
  await expect(input).toBeEditable();
  const secret = process.env[phone === PHONES.closing ? "WEB_E2E_CLOSING_TOTP" : "WEB_E2E_PURGE_TOTP"]!;
  await input.fill(codeAt(secret));
  await box.locator('button[type="submit"]').click();
}

async function enterTrip(page: Page, printed: boolean) {
  await page.goto("/trips/new");
  let box = dialog(page);
  await box.getByRole("button", { name: "MH12AB1234", exact: true }).first().click();
  const customer = box.getByRole("button", { name: "Patil Builders", exact: true });
  const material = box.getByRole("button", { name: "Aggregate", exact: true });
  await expect(customer.or(material).first()).toBeVisible();
  if ((await customer.count()) > 0) await customer.click();
  await material.click();
  await box.getByLabel("Gross weight (kg)").fill("13500");
  const created = page.waitForResponse(
    (r) => r.url().endsWith("/v1/trips") && r.request().method() === "POST",
  );
  await box.getByRole("button", { name: "Save trip" }).click();
  const response = await created;
  expect(response.status(), await response.text()).toBe(201);
  const { trip } = await response.json();
  box = dialog(page);
  await expect(box.getByRole("heading", { name: trip.challanNo })).toBeVisible();
  if (printed) {
    await box.getByRole("button", { name: "Mark printed" }).click();
    await expect(box.getByText("Printed", { exact: true })).toBeVisible();
  }
  return trip as { id: string; challanNo: string };
}

test("signs in to the real API and loads membership and the plant", async ({ page }) => {
  const response = await login(page, PHONES.operations, "/trips");
  const identity = await response.json();
  expect(identity.membership.role).toBe("owner");
  expect(identity.plants[0].name).toBe("Chakan");
  await expect(page.getByRole("heading", { name: "Trips" })).toBeVisible();
});

test("creates a dispatch trip and marks it printed", async ({ page }) => {
  await login(page, PHONES.operations, "/trips");
  const trip = await enterTrip(page, true);
  expect(trip.challanNo).toContain("WEB");
});

test("issues a non-GST invoice and cancels it on the same IST day", async ({ page }) => {
  await login(page, PHONES.operations, "/billing");
  await enterTrip(page, true);
  await page.goto("/billing");
  await button(page, "Unbilled trips").click();
  let box = dialog(page);
  await box.getByRole("button", { name: "Patil Builders", exact: true }).click();
  await box.getByRole("button", { name: "Preview trips" }).click();
  await expect(box.getByText("Non-GST bill", { exact: true })).toBeVisible();
  const issuing = page.waitForResponse(
    (r) => r.url().endsWith("/v1/invoices") && r.request().method() === "POST",
  );
  await box.getByRole("button", { name: "Issue invoice" }).click();
  // Issuing asks once more, since the invoice number is used for good.
  await expect(box.getByText(/takes the next invoice number for good/)).toBeVisible();
  await box.getByRole("button", { name: "Yes, issue it" }).click();
  const issued = await issuing;
  expect(issued.status(), await issued.text()).toBe(201);
  const invoice = await issued.json();
  box = dialog(page);
  await expect(box.getByRole("heading", { name: invoice.invoice_no })).toBeVisible();
  await box.getByRole("button", { name: "Cancel invoice", exact: true }).click();
  await box.getByLabel("Reason").fill("Correct this bill");
  await box.getByRole("button", { name: "Cancel invoice", exact: true }).last().click();
  await expect(box.getByText("Cancelled", { exact: true })).toBeVisible();
});

test("generates and downloads a customer statement through the real PDF worker", async ({ page }) => {
  await login(page, PHONES.operations, "/customers");
  await button(page, "Patil Builders").click();
  const box = dialog(page);
  await box.getByRole("button", { name: "Share PDF statement" }).click();
  await box.getByRole("button", { name: "Prepare PDF" }).click();
  const [download] = await Promise.all([
    page.waitForEvent("download"),
    box.getByRole("button", { name: "Download PDF" }).click(),
  ]);
  expect(download.suggestedFilename()).toMatch(/^Patil Builders.*\.pdf$/);
  const stream = await download.createReadStream();
  const first = await new Promise<Buffer>((resolve, reject) => {
    stream.once("data", resolve);
    stream.once("error", reject);
  });
  expect(first?.subarray(0, 4).toString()).toBe("%PDF");
});

test("closes the cash day with a reason and reopens it with a fresh authenticator code", async ({ page }) => {
  await login(page, PHONES.closing, "/day-closing");
  await page.getByLabel("Counted cash").fill("25");
  await page.getByLabel("Reason").fill("Drawer count");
  await button(page, "Close day").click();
  await expect(page.getByText(/Closing the day saves today/)).toBeVisible();
  await button(page, "Yes, close the day").click();
  await expect(page.getByText("Day closed", { exact: true })).toBeVisible();
  await expect(page.getByText(/Drawer count/)).toBeVisible();
  await button(page, "Reopen day").click();
  const reopening = page.waitForResponse((response) => new URL(response.url()).pathname.endsWith("/reopen"));
  await confirmTotp(page, PHONES.closing);
  const reopened = await reopening;
  expect(reopened.ok(), await reopened.text()).toBe(true);
  await expect(page.getByText("Day open", { exact: true })).toBeVisible();
});

test("a Hide Money operator edits the owner's trip with a reason; the owner sees who, why and what", async ({
  page,
  browser,
}) => {
  await login(page, PHONES.operations, "/trips");
  const trip = await enterTrip(page, false);
  const cabin = await browser.newPage();
  await login(cabin, PHONES.hidden, "/trips");
  await cabin.getByText(trip.challanNo, { exact: true }).filter({ visible: true }).first().click();
  await dialog(cabin).getByRole("button", { name: "Edit", exact: true }).click();
  let box = dialog(cabin);
  // The selected customer is a button labelled by its field; pressing it opens the search.
  await expect(box.getByLabel("Customer", { exact: true })).toHaveText(/Patil Builders/);
  await box.getByLabel("Customer", { exact: true }).click();
  await box.getByLabel("Customer", { exact: true }).fill("Shinde");
  await box.getByRole("button", { name: "Shinde Infra", exact: true }).click();
  await box.getByLabel("Reason", { exact: true }).click();
  await cabin.getByRole("menuitemradio", { name: "Wrong customer" }).click();
  const saved = cabin.waitForResponse(
    (r) => r.url().endsWith(`/v1/trips/${trip.id}`) && r.request().method() === "PATCH",
  );
  await box.getByRole("button", { name: "Save changes" }).click();
  const response = await saved;
  expect(response.status(), await response.text()).toBe(200);
  box = dialog(cabin);
  await expect(box.getByText(/Shinde Infra/).first()).toBeVisible();
  await cabin.keyboard.press("Escape");
  // The list refreshes without a reload.
  await expect(cabin.getByText("Shinde Infra").filter({ visible: true }).first()).toBeVisible();
  await cabin.close();
  await page.goto("/trips");
  await page.getByText(trip.challanNo, { exact: true }).filter({ visible: true }).first().click();
  box = dialog(page);
  await expect(box.getByText(/Edited · .* · by Cabin/)).toBeVisible();
  await expect(box.getByText("Wrong customer", { exact: true })).toBeVisible();
  await expect(box.getByText("Customer: Patil Builders → Shinde Infra")).toBeVisible();
});

test("moves a trip to the bin with a reason; trips never purge and restore with a reason", async ({
  page,
}) => {
  await login(page, PHONES.purge, "/trips");
  const trip = await enterTrip(page, false);
  await dialog(page).getByRole("button", { name: "Move trip to recycle bin" }).click();
  await dialog(page).getByLabel("Reason", { exact: true }).click();
  await page.getByRole("menuitemradio", { name: "Duplicate entry" }).click();
  await dialog(page).getByRole("button", { name: "Move to Bin", exact: true }).click();
  await expect(dialog(page)).toHaveCount(0);
  await page.goto("/recycle-bin");
  await expect(page.getByText("Duplicate entry").filter({ visible: true }).first()).toBeVisible();
  await page.getByRole("checkbox", { name: trip.challanNo }).check();
  await expect(button(page, "Purge permanently")).toBeDisabled();
  await button(page, "Restore selected").click();
  await dialog(page).getByLabel("Reason", { exact: true }).click();
  await page.getByRole("menuitemradio", { name: "Deleted by mistake" }).click();
  await dialog(page).getByRole("button", { name: "Restore selected" }).click();
  await expect(page.getByText("1 record(s) restored", { exact: true })).toBeVisible();
});

test("redacts money in real HTTP responses and the operator's trip UI", async ({ page }) => {
  const response = page.waitForResponse((r) => new URL(r.url()).pathname === "/v1/trips" && r.ok());
  await login(page, PHONES.hidden, "/trips");
  const list = await response;
  const { trips } = await list.json();
  expect(trips.length).toBeGreaterThan(0);
  expect(trips[0]).not.toHaveProperty("totalPaise");
  expect(trips[0].items[0]).not.toHaveProperty("ratePaise");
  await expect(page.getByRole("columnheader", { name: "Total" })).toHaveCount(0);
  await expect(page.getByRole("link", { name: "Billing & Invoices" })).toHaveCount(0);
  await page.goto("/trips/new");
  await dialog(page).getByRole("button", { name: "MH12AB1234", exact: true }).first().click();
  await dialog(page).getByRole("button", { name: "Aggregate", exact: true }).click();
  await dialog(page).getByLabel("Gross weight (kg)").fill("13500");
  await expect(dialog(page).getByText("Total", { exact: true })).toHaveCount(0);
  await expect(dialog(page).getByText("Freight", { exact: true })).toHaveCount(0);
});

test("downloads a CA workbook with one click and opens the remaining report types", async ({ page }) => {
  await login(page, PHONES.operations, "/reports");
  await expect(page.getByRole("heading", { name: "Daily sales register" })).toBeVisible();
  const [download] = await Promise.all([
    page.waitForEvent("download"),
    button(page, "Download CA XLSX").click(),
  ]);
  expect(download.suggestedFilename()).toMatch(/^ca_export-.*\.xlsx$/);
  const stream = await download.createReadStream();
  const first = await new Promise<Buffer>((resolve, reject) => {
    stream.once("data", resolve);
    stream.once("error", reject);
  });
  expect(first.subarray(0, 2).toString()).toBe("PK");
  await page.getByLabel("Report", { exact: true }).click();
  await expect(page.getByRole("menuitemradio")).toHaveCount(10);
  await page.getByRole("menuitemradio", { name: "Material-wise sales" }).click();
  await expect(page.getByRole("heading", { name: "Material-wise sales" })).toBeVisible();
});

test("loads vehicle expiry badges and records a support case", async ({ page }) => {
  await login(page, PHONES.operations, "/masters");
  await page.getByLabel("Record type", { exact: true }).click();
  await page.getByRole("menuitemradio", { name: "Vehicles" }).click();
  // The list has a table and a phone layout; only the one for this screen size is shown.
  await expect(page.getByText("GPS expiry · Date missing").filter({ visible: true })).toBeVisible();
  await page.goto("/support");
  await button(page, "Printing failed").click();
  await button(page, "Send report").click();
  await expect(page.getByText(/Case number CD-\d+/)).toBeVisible();
});

test("sets up the owner authenticator and downloads backup codes after confirming it", async ({ page }) => {
  await login(page, PHONES.enrollment, "/settings");
  await button(page, "Set up authenticator").click();
  const box = dialog(page);
  await box.getByLabel("Password", { exact: true }).fill(PASSWORD);
  await box.getByRole("button", { name: "Set up authenticator", exact: true }).click();
  await expect(box.getByRole("img", { name: "Authenticator setup QR code" })).toBeVisible();
  const secret = (await box.locator("p.font-mono").textContent())!;
  await box.getByLabel("Six-digit code").fill(codeAt(secret));
  await box.getByRole("button", { name: "Verify and enable" }).click();
  await expect(box.getByRole("listitem").first()).toBeVisible();
  const download = page.waitForEvent("download");
  await box.getByRole("button", { name: "Download backup codes" }).click();
  expect((await download).suggestedFilename()).toBe("crusherdesk-recovery-codes.txt");
  await box.getByRole("button", { name: "Done" }).click();
  await expect(page.getByText("Authenticator verification is on.")).toBeVisible();
  await expect(page.getByRole("button", { name: "Download backup codes" })).toHaveCount(0);
});

test("restores an unsent dispatch draft after a reload and clears it after saving", async ({ page }) => {
  await login(page, PHONES.operations, "/trips/new");
  let box = dialog(page);
  await box.getByRole("button", { name: "MH12AB1234", exact: true }).first().click();
  const customer = box.getByRole("button", { name: "Patil Builders", exact: true });
  const material = box.getByRole("button", { name: "Aggregate", exact: true });
  await expect(customer.or(material).first()).toBeVisible();
  if ((await customer.count()) > 0) await customer.click();
  await material.click();
  await box.getByLabel("Gross weight (kg)").fill("14750");
  await expect
    .poll(() =>
      page.evaluate(
        () =>
          new Promise<boolean>((resolve, reject) => {
            const open = indexedDB.open("crusherdesk-trip-drafts", 1);
            open.onerror = () => reject(open.error);
            open.onsuccess = () => {
              const db = open.result;
              const read = db.transaction("drafts").objectStore("drafts").getAll();
              read.onsuccess = () => {
                db.close();
                resolve(read.result.some((draft) => draft.gross === "14750"));
              };
              read.onerror = () => reject(read.error);
            };
          }),
      ),
    )
    .toBe(true);
  await page.reload();
  box = dialog(page);
  await expect(box.getByLabel("Gross weight (kg)")).toHaveValue("14750");
  const created = page.waitForResponse(
    (r) => r.url().endsWith("/v1/trips") && r.request().method() === "POST",
  );
  await box.getByRole("button", { name: "Save trip" }).click();
  expect((await created).status()).toBe(201);
  await expect(box.getByRole("button", { name: "Mark printed" })).toBeVisible();
  await page.goto("/trips/new");
  await expect(dialog(page).getByRole("button", { name: "MH12AB1234", exact: true }).first()).toBeVisible();
  await expect(dialog(page).getByLabel("Gross weight (kg)")).toHaveCount(0);
});
