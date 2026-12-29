import type { Page } from "@playwright/test";

import { api, firstCompile, setUpBooks } from "../capture/capture-helpers";
import { expect, test } from "../fixtures";
import { createApprovedBusiness } from "../helpers/business";
import { signIn } from "../helpers/session";

/** What a form must never do: read an amount wrong, save twice, or throw away what was typed. */
let businessId = "";

test.beforeEach(async ({ page, browser }) => {
  test.setTimeout(240_000);
  const suffix = Date.now();
  await signIn(page, `safe-${suffix}@example.com`);
  businessId = await createApprovedBusiness(browser, page, `Safe ${suffix}`);
  await setUpBooks(page, businessId);
});

/** The server saves the next POST to this address and its answer never arrives. */
async function loseAnswer(page: Page, path: RegExp) {
  let lost = false;
  await page.route((url) => path.test(url.pathname), async (route) => {
    if (lost || route.request().method() !== "POST") { await route.fallback(); return; }
    lost = true;
    await route.fetch();
    await route.abort("connectionreset");
  });
}

test("amounts typed key by key, an answer that never came and a reload", async ({ page, diagnostics }) => {
  diagnostics.allowConsoleError(/ERR_CONNECTION_RESET/, 2);
  const sales = `/api/businesses/${businessId}/sales`;
  const count = async (list: string) => (await api<unknown[]>(page, `${sales}/${list}`)).length;

  await page.goto(`/business/${businessId}/sales?locale=en`);
  const invoice = page.locator("#new-invoice");
  await expect(invoice.getByLabel("Customer name")).toBeVisible(firstCompile);
  const net = invoice.getByLabel("Amount before GST");
  for (const [typed, read] of [["1.234,56", "1234.56"], ["£1,234.56", "1234.56"], ["12,5", "12.5"], ["1,200", "1200"]]) {
    await net.fill("");
    await net.pressSequentially(typed);
    await net.press("Tab");
    await expect(net, typed).toHaveValue(read);
  }
  await invoice.getByLabel("Customer name").fill("Example Hotel");
  await invoice.getByLabel("Description").fill("Bread");

  // Gone to another tab of the page and back after a reload: still there.
  await page.goto(`/business/${businessId}/sales?tab=payouts&locale=en`);
  await expect(page.getByLabel("Card sales before fees")).toBeVisible();
  await page.goto(`/business/${businessId}/sales?locale=en`);
  await expect(invoice.getByText("This is where you left it.")).toBeVisible();
  await expect(invoice.getByLabel("Customer name")).toHaveValue("Example Hotel");
  await expect(net).toHaveValue("1200");

  await loseAnswer(page, /\/sales\/invoices$/);
  await invoice.getByRole("button", { name: "Create invoice" }).click();
  await expect(invoice.getByRole("alert")).toContainText("We could not reach the server");
  await page.reload();
  await expect(net).toHaveValue("1200");
  await invoice.getByRole("button", { name: "Create invoice" }).click();
  // Made, it opens on its own page: it still has to be sent.
  await expect(page).toHaveURL(/\/sales\/invoices\/[^/?]+\?/);
  await expect(page.getByText(/^Invoice INV-\d{4} is ready\./)).toContainText("Example Hotel");
  expect(await count("invoices")).toBe(1);
  await page.goto(`/business/${businessId}/sales?locale=en`);
  await expect(page.getByRole("row").filter({ hasText: "Example Hotel" })).toBeVisible();
  await expect(page.getByText("This is where you left it.")).toHaveCount(0);

  await page.goto(`/business/${businessId}/sales?tab=payouts&locale=en`);
  const payout = page.locator("details").filter({ has: page.locator("summary", { hasText: "Record a payout" }) });
  await payout.getByLabel("Card provider").fill("Example Cards");
  await payout.getByLabel("Card sales before fees").fill("100");
  await loseAnswer(page, /\/sales\/settlements$/);
  const save = payout.getByRole("button", { name: "Record payout" });
  await save.click();
  await expect(payout.getByRole("alert")).toContainText("We could not reach the server");
  await expect(save, "ready to press again from the keyboard").toBeFocused();
  await save.dblclick();
  await expect(page.locator(".lh-toast").filter({ hasText: "Example Cards payout recorded." })).toBeVisible();
  expect(await count("settlements")).toBe(1);
  // The same card company is already written for the next one.
  await page.reload();
  await expect(payout.getByLabel("Card provider")).toHaveValue("Example Cards");
});

test("a credit note: the whole invoice only after saying so, and once when its answer is lost", async ({ page, diagnostics }) => {
  diagnostics.allowConsoleError(/ERR_CONNECTION_RESET/, 2);
  const { id } = await api<{ id: string }>(page, `/api/businesses/${businessId}/sales/invoices`, "POST", { customerName: "Example Hotel", issueDate: "2026-12-01", lines: [{ description: "Bread", netPence: 10000 }] });
  await page.goto(`/business/${businessId}/sales/invoices/${id}?locale=en`);
  const credit = page.locator("details").filter({ has: page.getByRole("button", { name: "Issue credit note", includeHidden: true }) });
  await credit.locator("summary").click(firstCompile);
  const issue = credit.getByRole("button", { name: "Issue credit note" });
  await credit.getByText(/^All of it \(£100\.00\)/).click();
  await issue.click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByRole("heading")).toContainText("£100.00");
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();

  await credit.getByText("Part of it", { exact: true }).click();
  await credit.getByLabel(/^Amount to take off/).fill("25");
  await loseAnswer(page, /\/credit-notes$/);
  await issue.click();
  await expect(credit.getByRole("alert")).toContainText("We could not reach the server");
  await issue.click();
  await expect(page.locator(".lh-toast").filter({ hasText: "issued for £25.00" })).toBeVisible();
  const list = await api<Array<{ kind: string }>>(page, `/api/businesses/${businessId}/sales/invoices`);
  expect(list.filter((row) => row.kind === "credit_note")).toHaveLength(1);
});

test("what was typed and not saved does not stay for whoever uses the tab next", async ({ page }) => {
  const kept = () => page.evaluate(() => Object.keys(window.sessionStorage).filter((key) => /^lh[-:]/.test(key)).map((key) => `${key}=${window.sessionStorage.getItem(key)}`).join(" "));
  const type = async () => {
    await page.goto(`/business/${businessId}/sales?locale=en`);
    const invoice = page.locator("#new-invoice");
    await expect(invoice.getByLabel("Customer name")).toBeVisible(firstCompile);
    await invoice.getByLabel("Customer name").fill("Example Hotel");
    await expect.poll(kept).toContain("Example Hotel");
  };
  await type();
  await page.evaluate(() => window.localStorage.setItem("lh-setup:someone", JSON.stringify({ tradingName: "Example Bakery" })));
  await page.locator(".shell-account-menu summary").click();
  await page.getByRole("button", { name: "Sign out" }).click();
  await expect(page).toHaveURL(/\/login/, firstCompile);
  expect(await kept()).toBe("");
  expect(await page.evaluate(() => Object.keys(window.localStorage).filter((key) => key.startsWith("lh-setup:")))).toEqual([]);

  // A session that ended by itself, with nobody signing out, and then somebody else.
  await signIn(page, `safe-next-${Date.now()}@example.com`);
  await page.goto("/portfolio?locale=en");
  await expect(page.locator("#main")).toBeVisible(firstCompile);
  await page.evaluate(() => window.sessionStorage.setItem("lh-draft:sales-invoice:someone", JSON.stringify({ customer: "Example Hotel" })));
  await page.reload();
  expect(await kept(), "the same person finds it").toContain("Example Hotel");
  await signIn(page, `safe-third-${Date.now()}@example.com`);
  await page.goto("/portfolio?locale=en");
  await expect(page.locator("#main")).toBeVisible(firstCompile);
  await expect.poll(kept).not.toContain("Example Hotel");
});

test("after an answer that never came: a correction asks first, and a second sale just like the first is another sale", async ({ page, diagnostics }) => {
  diagnostics.allowConsoleError(/ERR_CONNECTION_RESET/, 2);
  diagnostics.allowConsoleError(/409/, 5);
  const invoices = async () => (await api<{ customerName: string }[]>(page, `/api/businesses/${businessId}/sales/invoices`)).map((invoice) => invoice.customerName);
  await page.goto(`/business/${businessId}/sales?locale=en`);
  const form = page.locator("#new-invoice");
  const write = async (customer: string) => {
    await form.getByLabel("Customer name").fill(customer, firstCompile);
    await form.getByLabel("Description").fill("Bread");
    await form.getByLabel("Amount before GST").fill("12.00");
  };
  const create = form.getByRole("button", { name: "Create invoice" });
  const dialog = page.getByRole("dialog", { name: "It was already saved" });
  await write("Example Hotel");
  await loseAnswer(page, /\/sales\/invoices$/);
  await create.click();
  await expect(form.getByRole("alert")).toContainText("We could not reach the server");

  // Corrected: the first one is there, so another is only made when it is wanted.
  await form.getByLabel("Customer name").fill("Example Hotel Ltd");
  await create.click();
  await expect(dialog).toContainText("Example Hotel");
  await dialog.getByRole("button", { name: "Keep the one saved" }).click();
  expect(await invoices()).toEqual(["Example Hotel"]);

  // Lost again, emptied, and the very same sale made a second time.
  await form.locator("summary").first().click();
  await write("Example Cafe");
  await loseAnswer(page, /\/sales\/invoices$/);
  await create.click();
  await expect(form.getByRole("alert")).toContainText("We could not reach the server");
  await page.reload();
  await form.getByRole("button", { name: "Start again" }).click(firstCompile);
  await write("Example Cafe");
  await create.click();
  await expect(dialog).toContainText("Example Cafe");
  await dialog.getByRole("button", { name: "Save another" }).click();
  await expect(page).toHaveURL(/\/sales\/invoices\/[^/?]+\?/);
  await expect(page.getByText(/^Invoice INV-\d{4} is ready\./)).toContainText("Example Cafe");
  expect((await invoices()).sort()).toEqual(["Example Cafe", "Example Cafe", "Example Hotel"]);
});

test("an employee corrected after an answer that never came is not added twice", async ({ page, diagnostics }) => {
  diagnostics.allowConsoleError(/ERR_CONNECTION_RESET/, 1);
  diagnostics.allowConsoleError(/409/, 2);
  const employees = async () => (await api<{ employees: { fullName: string }[] }>(page, `/api/businesses/${businessId}/payroll/employees`)).employees.map((employee) => employee.fullName);
  await page.goto(`/business/${businessId}/payroll?locale=en`);
  const form = page.getByRole("form", { name: "Add an employee" });
  await form.getByLabel("Full name").fill("Alex Exampel", firstCompile);
  await form.getByLabel("Monthly salary").fill("1000");
  await loseAnswer(page, /\/payroll\/employees$/);
  const save = form.getByRole("button", { name: "Save employee" });
  await save.click();
  await expect(form.getByRole("alert")).toBeVisible();
  await form.getByLabel("Full name").fill("Alex Example");
  await save.click();
  const dialog = page.getByRole("dialog", { name: "It was already saved" });
  await expect(dialog).toContainText("Alex Exampel");
  await dialog.getByRole("button", { name: "Keep the one saved" }).click();
  expect(await employees()).toEqual(["Alex Exampel"]);
  // It opens to be corrected where it is.
  const edit = page.getByRole("form", { name: "Edit Alex Exampel" });
  await edit.getByLabel("Full name").fill("Alex Example");
  await edit.getByRole("button", { name: "Save changes" }).click();
  await expect.poll(employees).toEqual(["Alex Example"]);
});

test("three figures after the point are asked about, not cut", async ({ page }) => {
  await page.goto(`/business/${businessId}/sales?locale=en`);
  const form = page.locator("#new-invoice");
  const net = form.getByLabel("Amount before GST");
  await form.getByLabel("Customer name").fill("Example Hotel", firstCompile);
  await form.getByLabel("Description").fill("Bread");
  await net.fill("12.345");
  await net.press("Tab");
  await expect(net).toHaveValue("12.345");
  await expect(form).toContainText("There are more than two figures after the point.");
  await form.getByRole("button", { name: "Create invoice" }).click();
  await expect(net).toHaveAttribute("aria-invalid", "true");
  expect(await api<unknown[]>(page, `/api/businesses/${businessId}/sales/invoices`)).toEqual([]);
  await net.fill("12,345");
  await net.press("Tab");
  await expect(net).toHaveValue("12345");
  await expect(form).not.toContainText("There are more than two figures after the point.");
});
