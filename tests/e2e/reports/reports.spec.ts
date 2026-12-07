import type { Page } from "@playwright/test";

import { expect, test } from "../fixtures";
import { browserApiRequest } from "../helpers/browser-api";
import { createApprovedBusiness } from "../helpers/business";
import { signIn } from "../helpers/session";
import { runUiGates } from "../helpers/ui-gates";

// The dev server compiles the page and the routes on first use.
const firstCompile = { timeout: 90_000 };

async function api<T>(page: Page, url: string, method: string, data: unknown): Promise<T> {
  const response = await browserApiRequest(page, url, { method, data });
  expect(response.status, response.body).toBeLessThan(300);
  return JSON.parse(response.body) as T;
}

test("an owner opens the reports, switches report and language, and the page does not overflow", async ({ page, browserWithDiagnostics: browser }) => {
  test.setTimeout(300_000);
  const suffix = `${Date.now()}`;
  await signIn(page, `reports-${suffix}@example.com`);
  const businessId = await createApprovedBusiness(browser, page, `Reports Books ${suffix}`);

  // No financial year yet: the profit and loss says so at once and never sits on a loading line.
  await page.goto(`/business/${businessId}/reports?locale=en`);
  await expect(page.getByRole("heading", { level: 1, name: "Reports" })).toBeVisible(firstCompile);
  await expect(page.getByText("There is no financial year yet")).toBeVisible(firstCompile);
  await expect(page.getByRole("link", { name: "Accounts and year" })).toHaveAttribute("href", `/business/${businessId}/settings/accounts?locale=en`);
  await page.waitForTimeout(2000);
  await expect(page.getByText("Loading the report…")).toHaveCount(0);

  // Desktop width: the six reports are buttons. The balance sheet needs no year.
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.getByRole("button", { name: "What you own and owe" }).click();
  await expect(page.getByRole("heading", { level: 2, name: "Balance sheet" })).toBeVisible(firstCompile);
  await expect(page.getByText("The balance sheet balances.")).toBeVisible();
  await expect(page.getByRole("link", { name: "Download CSV" })).toHaveAttribute("href", /format=csv/);
  await expect(page.getByRole("link", { name: "Download PDF" })).toHaveAttribute("href", /format=pdf/);

  // The report is in the address, so a reload shows the same report.
  await expect(page).toHaveURL(/report=balance-sheet/);
  await page.reload();
  await expect(page.getByRole("heading", { level: 2, name: "Balance sheet" })).toBeVisible(firstCompile);
  await expect(page.getByRole("button", { name: "What you own and owe" })).toHaveAttribute("aria-pressed", "true");

  // Phone width: one "Report" select replaces the buttons, and it switches the report.
  await page.setViewportSize({ width: 390, height: 844 });
  const chooser = page.getByRole("combobox", { name: "Report", exact: true });
  await chooser.selectOption({ label: "Customers owe you" });
  await expect(page.getByRole("heading", { level: 2, name: "Money owed by customers" })).toBeVisible(firstCompile);
  await expect(page).toHaveURL(/report=customers/);
  await runUiGates(page, 390, { wholePage: true });

  // A figure opens the entries behind it in a dialog; Escape closes it and focus returns to the figure.
  await chooser.selectOption({ label: "What you own and owe" });
  await expect(page.getByRole("heading", { level: 2, name: "Balance sheet" })).toBeVisible();
  const figure = page.getByRole("button", { name: /^Show the entries for / }).first();
  await figure.click();
  const dialog = page.getByRole("dialog", { name: /^Entries: / });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByText(/^Total £/)).toBeVisible(firstCompile);
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await expect(figure).toBeFocused();

  await page.goto(`/business/${businessId}/reports?locale=es`);
  await expect(page.getByRole("heading", { level: 1, name: "Informes" })).toBeVisible(firstCompile);
  await page.getByRole("combobox", { name: "Informe", exact: true }).selectOption({ label: "Entradas y salidas de dinero" });
  await expect(page.getByText("Todavía no hay ejercicio")).toBeVisible();

  for (const viewport of [{ width: 390, height: 844 }, { width: 1280, height: 800 }]) {
    await page.setViewportSize(viewport);
    const fits = await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth);
    expect(fits, `no horizontal overflow at ${viewport.width}px`).toBe(true);
  }
});

test("a figure lists the entries behind it, with the document link, and a wrong date range asks for no report", async ({ page, browserWithDiagnostics: browser }) => {
  test.setTimeout(300_000);
  const suffix = `${Date.now()}`;
  const year = new Date().getFullYear();
  await signIn(page, `reports-data-${suffix}@example.com`);
  const businessId = await createApprovedBusiness(browser, page, `Reports Data ${suffix}`);
  const base = `/api/businesses/${businessId}`;

  await page.goto(`/business/${businessId}/reports?locale=en`);
  await api(page, `${base}/financial-years`, "POST", { startDate: `${year}-01-01`, endDate: `${year}-12-31` });
  await api(page, `${base}/sales/invoices`, "POST", { customerName: "Invented Customer Ltd", issueDate: `${year}-02-10`, lines: [{ description: "Consulting day", netPence: 100000 }] });

  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto(`/business/${businessId}/reports?locale=en`);
  await expect(page.getByRole("heading", { level: 2, name: "Profit and loss" })).toBeVisible(firstCompile);
  const figure = page.getByRole("button", { name: /^Show the entries for Sales: £1,000\.00$/ }).first();
  await expect(figure).toBeVisible(firstCompile);
  await figure.click();
  const dialog = page.getByRole("dialog", { name: /^Entries: / });
  await expect(dialog.getByRole("cell", { name: /Invented Customer Ltd/ })).toBeVisible(firstCompile);
  await expect(dialog.getByText("Total £1,000.00")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await expect(figure).toBeFocused();

  // The other dates are behind a disclosure, and a start date after the end date is said at the field.
  await page.getByText("Choose other dates").click();
  await page.getByLabel("From", { exact: true }).fill(`${year}-12-31`);
  await page.getByLabel("To", { exact: true }).fill(`${year}-01-01`);
  await expect(page.getByText("The end date is before the start date.")).toBeVisible();
  await expect(page).toHaveURL(new RegExp(`from=${year}-12-31`));

  await page.setViewportSize({ width: 390, height: 844 });
  await expect(page.getByRole("link", { name: "Download CSV" })).toHaveCount(0);
  await page.getByLabel("To", { exact: true }).fill(`${year}-12-31`);
  await expect(page.getByRole("link", { name: "Download CSV" })).toHaveAttribute("href", /format=csv/);
  const first = page.getByRole("button", { name: /^Show the entries for / }).first();
  const box = await first.boundingBox();
  expect(box && box.x + box.width, "the first figure is inside the 390 px screen").toBeLessThanOrEqual(390);
});
