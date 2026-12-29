import type { Locator, Page } from "@playwright/test";

import { expect, test } from "../fixtures";
import { browserApiRequest } from "../helpers/browser-api";
import { createApprovedBusiness } from "../helpers/business";
import { signIn } from "../helpers/session";
import { expectToast, runUiGates } from "../helpers/ui-gates";

// The dev server compiles the page and the routes on first use.
const firstCompile = { timeout: 90_000 };

const form = (page: Page, summary: string): Locator => page.locator("details").filter({ has: page.locator("summary", { hasText: new RegExp(`^${summary}$`) }) });

async function openForm(page: Page, summary: string): Promise<Locator> {
  const section = form(page, summary);
  await section.locator("summary").click();
  await expect(section).toHaveAttribute("open", "");
  return section;
}

async function setUp(page: Page, browser: Parameters<typeof createApprovedBusiness>[0], label: string) {
  await signIn(page, `ledger-${label}-${Date.now()}@example.com`);
  const businessId = await createApprovedBusiness(browser, page, `Ledger ${label} ${Date.now()}`);
  const response = await browserApiRequest(page, `/api/businesses/${businessId}/ledger/accounts`);
  const accounts = (JSON.parse(response.body) as { accounts: Array<{ key: string; name: string; type: string; isActive: boolean }> }).accounts;
  const costs = accounts.filter((account) => account.type === "expense" && account.isActive && !account.key.startsWith("bank:"));
  // The dev server compiles each route on first use: a harmless invalid request warms the ones the page posts to.
  for (const path of ["locks", "locks/unlock", "adjustments"]) await browserApiRequest(page, `/api/businesses/${businessId}/ledger/${path}`, { method: "POST", data: {} });
  return { businessId, first: costs[0].name, second: costs[1].name };
}

test("the books page shows balances, takes an entry and a move, and every form stays reachable", async ({ page, browserWithDiagnostics: browser }) => {
  const { businessId, first, second } = await setUp(page, browser, "balances");

  await page.goto(`/business/${businessId}/ledger?locale=en`);
  await expect(page.getByRole("heading", { level: 1, name: "Your books" })).toBeVisible(firstCompile);
  await expect(page.getByRole("heading", { level: 2, name: "Balances by category" })).toBeVisible();
  await expect(page.getByText("Nothing recorded for these dates")).toBeVisible(firstCompile);

  // The four forms are closed until the owner opens them, and each has its submit button.
  for (const [summary, button] of [
    ["Move an amount from one category to another", "Move amount"],
    ["Record something that is not in the bank", "Record it"],
    ["Close a period", "Close period"],
    ["Reopen a closed period", "Reopen period"],
  ] as const) {
    await expect(form(page, summary)).not.toHaveAttribute("open", "");
    const section = await openForm(page, summary);
    await expect(section.getByRole("button", { name: button, exact: true })).toBeVisible();
  }

  // Record something that is not in the bank.
  const record = form(page, "Record something that is not in the bank");
  await record.getByRole("button", { name: "Record it" }).click();
  await expect(record.locator(".lh-field-error", { hasText: "Choose a category" })).toBeVisible();
  await expect(record.locator(".lh-field-error", { hasText: "Enter an amount in pounds above zero" })).toBeVisible();
  await expect(record.getByLabel("Category")).toBeFocused();
  await record.getByLabel("Category").selectOption({ label: first });
  await record.getByLabel("Amount (in pounds)").fill("45,50");
  await record.getByLabel("Explanation").fill("Paid in cash from the till");
  await record.getByRole("button", { name: "Record it" }).click();
  await expectToast(page, "Done. It was recorded.");
  await expect(page.locator("#balances").getByText(first)).toBeVisible();
  await expect(page.locator("#balances").getByText("£45.50").first()).toBeVisible();

  // Move an amount from one category to another.
  const move = form(page, "Move an amount from one category to another");
  await move.getByLabel("Move from").selectOption({ label: first });
  await move.getByLabel("Move to").selectOption({ label: second });
  await move.getByLabel("Amount (in pounds)").fill("10");
  await move.getByLabel("Explanation").fill("It belongs under the second category");
  await move.getByRole("button", { name: "Move amount" }).click();
  await expectToast(page, "Done. The amount was moved.");
  await expect(page.locator("#balances").getByText(second)).toBeVisible();

  // No raw bank id or key anywhere in the balances.
  expect(await page.locator("#balances").innerText()).not.toContain("bank:");
});

test("closing a period asks first, a month cannot cover a year, and reopening asks first", async ({ page, browserWithDiagnostics: browser }) => {
  const { businessId } = await setUp(page, browser, "periods");
  const locks: string[] = [];
  const unlocks: string[] = [];
  page.on("request", (request) => {
    if (request.method() !== "POST") return;
    if (request.url().endsWith("/ledger/locks")) locks.push(request.url());
    if (request.url().endsWith("/ledger/locks/unlock")) unlocks.push(request.url());
  });

  await page.goto(`/business/${businessId}/ledger?locale=en`);
  await expect(page.getByRole("heading", { level: 1, name: "Your books" })).toBeVisible(firstCompile);
  const close = await openForm(page, "Close a period");

  // A whole year cannot be closed as a month: an error on the kind, and no dialog.
  await close.getByLabel("From").fill("2026-01-01");
  await close.getByLabel("To").fill("2026-12-31");
  // A reason is proposed; the owner may write another.
  await expect(close.getByLabel("Reason")).toHaveValue("Month closed");
  await close.getByLabel("Reason").fill("Month end");
  await close.getByRole("button", { name: "Close period" }).click();
  await expect(close.getByText("These dates cover more than a month. Shorten them, or choose another kind of period.")).toBeVisible();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  expect(locks).toHaveLength(0);

  // Choosing Month sets the dates back to the last full month; Cancel sends nothing.
  await close.getByLabel("What kind of period?").selectOption("gst_period");
  await close.getByLabel("What kind of period?").selectOption("month");
  await expect(close.getByLabel("From")).not.toHaveValue("2026-01-01");
  await close.getByRole("button", { name: "Close period" }).click();
  const dialog = page.getByRole("dialog", { name: /^Close .+ to .+\?$/ });
  await expect(dialog).toBeVisible();
  await expect(dialog).toContainText("Only the owner of the business can reopen it.");
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await expect(dialog).toBeHidden();
  expect(locks).toHaveLength(0);

  // Pressing again and confirming sends one request and shows the toast.
  await close.getByRole("button", { name: "Close period" }).click();
  await expect(dialog).toBeVisible();
  await dialog.getByRole("button", { name: "Close period" }).click();
  await expectToast(page, "Done. That period is now closed.");
  expect(locks).toHaveLength(1);

  // Reopening asks first; confirming sends the request.
  const reopen = await openForm(page, "Reopen a closed period");
  await reopen.getByLabel("Reason").fill("A bill came in late");
  await reopen.getByRole("button", { name: "Reopen period" }).click();
  const reopenDialog = page.getByRole("dialog", { name: /^Reopen .+ to .+\?$/ });
  await expect(reopenDialog).toBeVisible();
  await expect(reopenDialog).toContainText("Reopen this period? Entries will be possible in it again.");
  await reopenDialog.getByRole("button", { name: "Cancel" }).click();
  expect(unlocks).toHaveLength(0);
  await reopen.getByRole("button", { name: "Reopen period" }).click();
  await reopenDialog.getByRole("button", { name: "Reopen period" }).click();
  await expectToast(page, "Done. Anything that was closed between those dates is open again.");
  expect(unlocks).toHaveLength(1);
});

test("the unlinked categories notice links to the categories settings, and the page fits a phone", async ({ page, browserWithDiagnostics: browser }) => {
  const { businessId } = await setUp(page, browser, "notice");
  await page.route(/\/ledger\/trial-balance/, async (route) => {
    const response = await route.fetch();
    const payload = await response.json() as Record<string, unknown>;
    await route.fulfill({ response, json: { ...payload, unmappedHeadings: [{ id: "h-1", name: "Printing", group: "expenses" }, { id: "h-2", name: "Postage", group: "expenses" }] } });
  });

  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`/business/${businessId}/ledger?locale=en`);
  await expect(page.getByRole("heading", { level: 1, name: "Your books" })).toBeVisible(firstCompile);
  await expect(page.getByText("2 categories from your accountant's workbook are not linked yet")).toBeVisible();
  await expect(page.getByRole("link", { name: "Link categories" })).toHaveAttribute("href", new RegExp(`/business/${businessId}/settings/chart\\?locale=en`));

  await runUiGates(page, 390, { wholePage: true });
  for (const summary of ["Move an amount from one category to another", "Record something that is not in the bank", "Close a period", "Reopen a closed period"]) await openForm(page, summary);
  await runUiGates(page, 390, { wholePage: true });
});
