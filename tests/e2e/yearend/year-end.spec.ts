import type { Page } from "@playwright/test";

import { expect, test } from "../fixtures";
import { browserApiRequest } from "../helpers/browser-api";
import { createApprovedBusiness } from "../helpers/business";
import { signIn } from "../helpers/session";
import { expectToast, runUiGates } from "../helpers/ui-gates";

// The dev server compiles the pages and routes on first use.
const firstCompile = { timeout: 90_000 };

async function api<T>(page: Page, url: string, method: string, data?: unknown): Promise<T> {
  const response = await browserApiRequest(page, url, { method, data });
  expect(response.status, response.body).toBeLessThan(300);
  return JSON.parse(response.body) as T;
}

test("the owner answers the stock question, sees the checklist and cannot approve around an open one", async ({ browser, page }) => {
  const suffix = Date.now().toString(36);
  await page.setViewportSize({ width: 390, height: 844 });
  await signIn(page, `yearend-${suffix}@example.com`);
  const businessId = await createApprovedBusiness(browser, page, `Year End Books ${suffix}`);
  const base = `/api/businesses/${businessId}`;
  const year = new Date().getFullYear();
  const current = await api<{ id: string }>(page, `${base}/financial-years`, "POST", { startDate: `${year}-01-01`, endDate: `${year}-12-31` });
  // An invoice to a customer, still unpaid on the last day of the year: the customers check must close with the unpaid lists.
  await api(page, `${base}/sales/invoices`, "POST", { customerName: "Invented Customer Ltd", issueDate: `${year}-02-10`, lines: [{ description: "Consulting day", netPence: 100000 }] });

  await page.goto(`/business/${businessId}/year-end?locale=en`);
  await expect(page.getByRole("heading", { level: 1, name: "Year end" })).toBeVisible(firstCompile);
  const stock = page.locator("#checks").getByRole("listitem").filter({ hasText: "Stock counted" });
  await expect(stock).toContainText("Needs you");

  // Every check reads as words, and an open one says what to do and where.
  const checks = page.locator('li[id^="check-"]');
  await expect(checks).toHaveCount(13);
  expect(await checks.allInnerTexts()).not.toEqual(expect.arrayContaining([expect.stringMatching(/\b[a-z]+(_[a-z]+)+\b/)]));
  await expect(stock).toContainText("Count your stock at cost");
  await expect(stock.getByRole("link", { name: "Enter the stock count" })).toBeVisible();

  // On the phone the menu shows one section at a time.
  const section = (name: string) => page.getByRole("navigation", { name: "On this page" }).getByRole("link", { name, exact: true }).click();
  await expect(page.locator("#approve")).toBeHidden();
  await section("Opening position");
  await expect(page.locator("#checks")).toBeHidden();
  // Function preservation: the buttons of the year-end actions that always render. On the phone, those of the two long forms wait for their last step.
  for (const name of ["These lists are right", "Save the count", "Add the asset", "Record the sale", "Work out depreciation", "Work out allowances", "I have reviewed the assets", "Save the opening position", "Approve and lock the year"]) {
    await expect(page.getByRole("button", { name, exact: true, includeHidden: true }), name).toHaveCount(1);
  }
  // The ten "how was this worked out" links: the figures that always exist are all there.
  for (const key of ["profit", "allowances", "losses", "taxable", "unpaid_owed", "unpaid_owed_to_you", "stock_closing", "cost_of_goods_sold"]) {
    await expect(page.locator(`a[href*="/explain/yearend.${key}?"]`), key).toHaveCount(1);
  }

  // A mistyped amount is a message at the field, and the button was never disabled to say so.
  // An open check takes the owner to the section where it is answered.
  await section("Checks");
  await stock.getByRole("link", { name: "Enter the stock count" }).click();
  await page.getByRole("button", { name: "Save the count" }).click();
  await expect(page.getByText("Enter an amount, for example 1250.50.")).toBeVisible();
  await page.getByLabel("Stock on the last day, at cost (GBP)").fill("600.00");
  await page.getByRole("button", { name: "Save the count" }).click();
  await expectToast(page, "Stock count saved.");
  await expect(page.getByText("Closing stock £600.00")).toBeVisible();
  await section("Checks");
  await expect(stock).toContainText("Done");

  // Other questions are still open, so approval is asked for, then refused, and the year stays unlocked. The real refusal is read through the API;
  // the page answers its own click with the same 409 inside the page, so the expected refusal is not a browser network error.
  const refused = await browserApiRequest(page, `${base}/year-end/${current.id}`, { method: "POST", data: { action: "approve" } });
  expect(refused.status, refused.body).toBe(409);
  expect(JSON.parse(refused.body)).toMatchObject({ error: { code: "CHECKS_OPEN" } });
  await page.evaluate(() => {
    const originalFetch = window.fetch.bind(window);
    window.fetch = async (input, init) => {
      const body = typeof init?.body === "string" ? init.body : "";
      if (init?.method === "POST" && body.includes("\"approve\"")) return new Response(JSON.stringify({ error: { code: "CHECKS_OPEN", message: "Some year-end questions are still open.", open: [{ key: "assets_reviewed", detail: "" }] } }), { status: 409, headers: { "Content-Type": "application/json" } });
      return originalFetch(input, init);
    };
  });
  await section("Approve");
  await page.getByRole("button", { name: "Approve and lock the year" }).click();
  const dialog = page.getByRole("dialog", { name: /^Approve and lock/ });
  await expect(dialog).toContainText("checks are still open");
  await dialog.getByRole("button", { name: "Approve and lock", exact: true }).click();
  await expect(dialog.getByRole("alert")).toContainText("Some checks are still open");
  await expect(dialog.getByRole("alert")).toContainText("Assets reviewed");
  await dialog.getByRole("button", { name: "Not yet" }).click();
  await expect(page.locator("#problem-approve").getByRole("alert")).toContainText("Some checks are still open");
  await expect(page.getByText("Not approved yet.")).toBeVisible();

  // N2: "These lists are right" closes the customers check as well as the suppliers and lists checks.
  const customers = page.locator("#checks").getByRole("listitem").filter({ hasText: "Unpaid customer invoices confirmed" });
  await section("Checks");
  await expect(customers).toContainText("Needs you");
  await section("Unpaid lists");
  await page.getByRole("button", { name: "These lists are right" }).click();
  await expectToast(page, "Unpaid lists confirmed.");
  await section("Checks");
  for (const name of ["Unpaid supplier bills confirmed", "Unpaid customer invoices confirmed", "Unpaid lists confirmed"]) {
    await expect(page.locator("#checks").getByRole("listitem").filter({ hasText: name }), name).toContainText("Done");
  }

  await runUiGates(page, 390, { wholePage: true });
  for (const viewport of [{ width: 390, height: 844 }, { width: 1280, height: 800 }]) {
    await page.setViewportSize(viewport);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth), `no horizontal overflow at ${viewport.width}px`).toBe(true);
  }
});

test("changing the year keeps the page in place; an approved year is locked until it is reopened with a reason", async ({ browser, page, diagnostics }) => {
  // The earlier year has no official rates in the app, so the server answers its overview with a 409 on purpose.
  diagnostics.allowConsoleError(/status of 409/, 3);
  const suffix = Date.now().toString(36);
  await page.setViewportSize({ width: 390, height: 844 });
  await signIn(page, `yearend-lock-${suffix}@example.com`);
  const businessId = await createApprovedBusiness(browser, page, `Year End Lock ${suffix}`);
  const base = `/api/businesses/${businessId}`;
  const year = new Date().getFullYear();
  // Only one year may be open: the earlier one is created first and closed.
  const earlier = await api<{ id: string }>(page, `${base}/financial-years`, "POST", { startDate: "2020-01-01", endDate: "2020-12-31" });
  await api(page, `${base}/financial-years/${earlier.id}`, "PATCH", { status: "closed" });
  const current = await api<{ id: string }>(page, `${base}/financial-years`, "POST", { startDate: `${year}-01-01`, endDate: `${year}-12-31` });

  await page.goto(`/business/${businessId}/year-end?locale=en`);
  await expect(page.getByRole("heading", { level: 1, name: "Year end" })).toBeVisible(firstCompile);
  const picker = page.getByLabel("Financial year");
  await expect(picker).toHaveValue(current.id);
  await picker.selectOption(earlier.id);
  // While the other year loads the heading and the picker stay in the page.
  await expect(page.getByRole("heading", { level: 1, name: "Year end" })).toBeVisible();
  await expect(picker).toBeVisible();
  await expect(picker).toHaveValue(earlier.id);
  // A year that cannot be shown says so, and the picker stays so the owner can go back.
  await expect(page.getByRole("alert").filter({ hasText: "official rates" })).toBeVisible();
  await expect(picker).toBeVisible();
  await picker.selectOption(current.id);
  await expect(picker).toHaveValue(current.id);

  // Approve through the API with a note on every open check, as an owner who chose to leave them open would.
  const overview = await api<{ checks: Array<{ key: string; status: string }> }>(page, `${base}/year-end/${current.id}`, "GET");
  const notes = Object.fromEntries(overview.checks.filter((check) => check.status === "open").map((check) => [check.key, "Left open on purpose in a test."]));
  await api(page, `${base}/year-end/${current.id}`, "POST", { action: "approve", notes });

  await page.reload();
  await expect(page.getByText("Approved and locked on")).toBeVisible(firstCompile);
  await expect(page.getByText("This year is approved and locked.")).toBeVisible();
  await page.getByRole("status").or(page.locator(".lh-notice")).getByRole("link", { name: "Approve" }).click();
  await expect(page.getByRole("button", { name: "Approve and lock the year" })).toBeDisabled();
  // The count is in another section, out of sight on the phone.
  const saveCount = page.getByRole("button", { name: "Save the count", includeHidden: true });
  await expect(saveCount).toBeDisabled();
  await page.getByText("Approval fingerprint").click();
  await expect(page.getByText(/^[0-9a-f]{12}$/)).toBeVisible();

  // Reopening asks for a reason, then asks again in a dialog.
  await page.getByRole("button", { name: "Reopen the year" }).click();
  await expect(page.getByText("Write a short reason.")).toBeVisible();
  await page.getByLabel("Reason").fill("The accountant found a missing invoice.");
  await page.getByRole("button", { name: "Reopen the year" }).click();
  const dialog = page.getByRole("dialog", { name: /^Reopen/ });
  await expect(dialog).toBeVisible();
  await dialog.getByRole("button", { name: "Keep it locked" }).click();
  await expect(saveCount).toBeDisabled();
  await page.getByRole("button", { name: "Reopen the year" }).click();
  await page.getByRole("dialog", { name: /^Reopen/ }).getByRole("button", { name: "Reopen the year" }).click();
  await expectToast(page, "Year reopened.");
  await expect(saveCount).toBeEnabled();
});
