import type { Page } from "@playwright/test";

import { expect, test } from "../fixtures";
import { browserApiRequest } from "../helpers/browser-api";
import { createApprovedBusiness } from "../helpers/business";
import { signIn } from "../helpers/session";
import { expectToast, runUiGates } from "../helpers/ui-gates";
import { expectedLines, type CloseCheck } from "../helpers/year-end-checks";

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
  // Only what is left is in sight; every one of the thirteen checks is on the page, as words.
  const left = page.locator("#checks > .lh-rows-box");
  const settled = page.locator("#checks-done");
  const stock = left.locator("#check-stock_entered");
  await expect(stock).toBeVisible();
  // Checks settled together are one row, under the name of the first.
  const { checks } = await api<{ checks: CloseCheck[] }>(page, `${base}/year-end/${current.id}`, "GET");
  expect(new Set(checks.map((check) => check.key)).size).toBe(13);
  const lines = expectedLines(checks);
  const rows = page.locator('li[id^="check-"]');
  const shown = await rows.evaluateAll((items) => items.map((item) => item.id.replace("check-", "")));
  expect([...shown].sort()).toEqual(lines.all);
  await settled.locator("summary").click();
  for (const text of await rows.allInnerTexts()) expect(text).not.toMatch(/\b[a-z]+(_[a-z]+)+\b/);
  await settled.locator("summary").click();
  await expect(page.locator("#checks").getByRole("heading", { level: 2, name: `${lines.left.length} things left` })).toBeVisible();
  await expect(stock).toContainText("Count your stock at cost");
  await expect(stock.getByRole("button", { name: "Enter the stock count" })).toBeVisible();

  // Function preservation: the buttons of the year-end actions that always render, in the closed sections too.
  // What is still to be answered opens in its own row.
  const openPart = async (key: string) => {
    const button = left.locator(`#check-${key}`).locator("button[aria-expanded]").first();
    if (await button.getAttribute("aria-expanded") === "false") await button.click();
  };
  // Named after the first of the three unpaid checks that is still open.
  const unpaidKey = lines.left.find((key) => key.startsWith("unpaid_"))!;
  for (const key of [unpaidKey, "stock_entered"]) await openPart(key);
  for (const name of ["These lists are right", "Save the count", "Add the asset", "Save the opening position", "Approve and lock the year"]) {
    await expect(page.getByRole("button", { name, exact: true, includeHidden: true }), name).toHaveCount(1);
  }
  // The amounts are the links to how they were worked out: the figures that always exist are all there.
  for (const key of ["profit", "allowances", "losses", "taxable", "unpaid_owed", "unpaid_owed_to_you"]) {
    await expect(page.locator(`a[href*="/explain/yearend.${key}?"]`), key).toHaveCount(1);
  }

  // A mistyped amount is a message at the field, and the button was never disabled to say so.
  // An open check opens the section where it is answered.
  await stock.getByRole("button", { name: "Enter the stock count" }).click();
  await expect(page.getByRole("button", { name: "Save the count" })).toBeHidden();
  await stock.getByRole("button", { name: "Enter the stock count" }).click();
  await page.getByRole("button", { name: "Save the count" }).click();
  await expect(page.getByText("Enter an amount, for example 1250.50.")).toBeVisible();
  await page.getByLabel(`What was your stock worth on 31 Dec ${year}, at what it cost you?`).fill("600.00");
  await page.getByRole("button", { name: "Save the count" }).click();
  await expectToast(page, "Stock count saved.");
  await expect(page.locator("#stock dl > div").filter({ hasText: "Closing stock" })).toContainText("£600.00");
  for (const key of ["stock_closing", "cost_of_goods_sold"]) await expect(page.locator(`a[href*="/explain/yearend.${key}?"]`), key).toHaveCount(1);
  await expect(stock).toHaveCount(0);
  await expect(settled.locator("#check-stock_entered")).toContainText("Done");

  // With something left and no note about it, the button says why and leads to the notes: nothing is approved.
  const approve = page.getByRole("button", { name: "Approve and lock the year" });
  const pending = await left.locator('li[id^="check-"]').count();
  // Of the two things left, the lists of what is unpaid.
  expect(pending).toBe(1);
  await approve.click();
  await expect(page.locator("#approve")).toContainText("1 thing left. Do it, or leave a note.");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  // A note on each thing left opens the way.
  const written = page.locator("#notes textarea");
  await expect(written).toHaveCount(pending);
  await expect(written.first()).toBeFocused();
  for (const note of await written.all()) await note.fill("Left open on purpose in a test.");

  // Without the notes the server refuses, and the year stays unlocked. The real refusal is read through the API;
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
  await approve.click();
  const dialog = page.getByRole("dialog", { name: /^Approve and lock/ });
  await expect(dialog).toContainText("checks are still open");
  await dialog.getByRole("button", { name: "Approve and lock", exact: true }).click();
  await expect(dialog.getByRole("alert")).toContainText("Some checks are still open");
  await expect(dialog.getByRole("alert")).toContainText("Assets reviewed");
  await dialog.getByRole("button", { name: "Not yet" }).click();
  await expect(page.locator("#problem-approve").getByRole("alert")).toContainText("Some checks are still open");
  await expect(page.getByText("Not approved", { exact: true })).toBeVisible();

  // N2: "These lists are right" closes the customers check as well as the suppliers and lists checks.
  // The three are one thing to do, because one confirmation settles them.
  const lists = left.locator(`#check-${unpaidKey}`);
  await expect(lists.getByRole("button", { name: "Check the lists" })).toBeVisible();
  await openPart(unpaidKey);
  await page.getByRole("button", { name: "These lists are right" }).click();
  await expectToast(page, "Unpaid lists confirmed.");
  await expect(lists).toHaveCount(0);
  for (const key of ["unpaid_suppliers_confirmed", "unpaid_customers_confirmed", "unpaid_lists_confirmed"]) {
    await expect(settled.locator(`#check-${key}`), key).toContainText("Done");
  }

  // Selling an asset is offered once there is one.
  await expect(page.getByRole("button", { name: "Record the sale", includeHidden: true })).toHaveCount(0);
  await api(page, `${base}/year-end/${current.id}`, "POST", { action: "create_asset", asset: { description: "Invented oven", acquiredOn: `${year}-03-01`, costPence: 120000, depreciationRatePercent: 20, privateUsePercent: 0, isCar: false } });
  await page.reload();
  await left.locator("#check-assets_reviewed").locator("button[aria-expanded]").first().click(firstCompile);
  await expect(page.getByRole("button", { name: "Record the sale", includeHidden: true })).toHaveCount(1, firstCompile);
  for (const name of ["I have reviewed the assets", "Work out depreciation", "Work out allowances"]) await expect(page.getByRole("button", { name, exact: true, includeHidden: true }), name).toHaveCount(1);
  await expect(page.locator('#assets a[href*="/explain/yearend.asset_book_value?"]')).toBeVisible();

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
  const picker = page.getByLabel("Year", { exact: true });
  // The last year that is over comes first: it is the one there is to close.
  await expect(picker).toHaveValue(earlier.id, firstCompile);
  await picker.selectOption(current.id);
  await expect(page.locator("#checks-title")).toBeVisible();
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
  await expect(picker).toHaveValue(earlier.id, firstCompile);
  await picker.selectOption(current.id);
  await expect(page.getByText(/^Year closed on /)).toBeVisible(firstCompile);
  await expect(page.locator("header .lh-badge, .lh-page .lh-badge").filter({ hasText: /^Approved$/ })).toBeVisible();
  await expect(page.getByRole("button", { name: "Approve and lock the year" })).toHaveCount(0);
  // The count is in a closed section.
  const saveCount = page.getByRole("button", { name: "Save the count", includeHidden: true });
  await expect(saveCount).toBeDisabled();
  await page.getByText("Approval fingerprint").click();
  await expect(page.getByText(/^[0-9a-f]{12}$/)).toBeVisible();

  // Reopening asks for a reason, then asks again in a dialog.
  await page.locator("#approve summary").filter({ hasText: "Reopen the year" }).click();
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
  // The count is a thing to do again: it is in its row.
  const stock = page.locator("#check-stock_entered");
  await stock.locator("button[aria-expanded]").first().click();
  await expect(saveCount).toBeEnabled();
});
