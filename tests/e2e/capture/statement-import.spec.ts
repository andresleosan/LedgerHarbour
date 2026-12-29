import type { Page } from "@playwright/test";

import { buildSyntheticTemplate } from "../../fixtures/workbook/synthetic-template";
import { expect, test } from "../fixtures";
import { browserApiRequest } from "../helpers/browser-api";
import { createApprovedBusiness } from "../helpers/business";
import { openLine } from "../helpers/bank-lines";
import { signIn } from "../helpers/session";
import { ceiling, upTo } from "../helpers/ceilings";

const XLSX_TYPE = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
// The dev server compiles the import page and the statement routes on first use.
const firstCompile = { timeout: 90_000 };


async function api<T>(page: Page, url: string, method: string, data: unknown): Promise<T> {
  const response = await browserApiRequest(page, url, { method, data });
  expect(response.status, response.body).toBeLessThan(300);
  return JSON.parse(response.body) as T;
}

async function expectNoHorizontalOverflow(page: Page) {
  for (const viewport of [{ width: 390, height: 844 }, { width: 1280, height: 800 }]) {
    await page.setViewportSize(viewport);
    const fits = await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth);
    expect(fits, `no horizontal overflow at ${viewport.width}px`).toBe(true);
  }
}

// A synthetic statement: invented payees and amounts, day-first dates as UK banks write them.
const statementFile = (lines: string[]) => ({ name: "statement.csv", mimeType: "text/csv", buffer: Buffer.from(["Date,Description,Amount", ...lines].join("\r\n"), "utf8") });

test("owner imports a bank statement, skips what is already recorded and gives its lines a category", async ({ page, browserWithDiagnostics: browser }) => {
  test.setTimeout(upTo(ceiling.s120));
  const suffix = Date.now().toString();
  const year = new Date().getFullYear();
  await page.setViewportSize({ width: 390, height: 844 });
  await signIn(page, `statement-${suffix}@example.com`);
  const businessId = await createApprovedBusiness(browser, page, `Statement Books ${suffix}`);
  const base = `/api/businesses/${businessId}`;

  // Setup through the API: template, an open year, one bank account and one payment already recorded by hand.
  await page.goto(`/business/${businessId}/movements?locale=en`);
  const template = await browserApiRequest(page, `${base}/template`, { method: "POST", multipart: { file: { name: "accounts.xlsx", mimeType: XLSX_TYPE, buffer: await buildSyntheticTemplate() } } });
  expect(template.status, template.body).toBe(200);
  const openYear = await api<{ id: string }>(page, `${base}/financial-years`, "POST", { startDate: `${year}-01-01`, endDate: `${year}-12-31` });
  const bank = await api<{ id: string }>(page, `${base}/money-accounts`, "POST", { name: "Barclays", kind: "bank", sheetName: "Current Account" });
  const headings = await api<{ id: string; displayName: string }[]>(page, `${base}/headings`, "GET", undefined);
  const premises = headings.find((heading) => heading.displayName === "Premises")!;
  await api(page, `${base}/movements`, "POST", { accountId: bank.id, date: `${year}-03-10`, narrative: "Rent March", headingId: premises.id, amount: "-45.00" });

  await page.reload();
  const link = page.getByRole("link", { name: "Import statement" }).first();
  await expect(link).toHaveAttribute("href", `/business/${businessId}/movements/import?locale=en`, firstCompile);
  await page.goto(`/business/${businessId}/movements/import?locale=en`);
  await expect(page.getByRole("heading", { level: 1, name: "Import a statement" })).toBeVisible();
  const step1 = page.getByRole("region", { name: "Statement file" });
  await expect(step1).toContainText("CSV", firstCompile);
  await expect(step1.getByRole("button", { name: "Choose file" })).toBeEnabled();
  // One account: there is nothing to ask.
  await expect(step1.getByRole("combobox")).toHaveCount(0);
  // Anything that is not a statement says so.
  await page.locator("#statement-file").setInputFiles({ name: "photo.png", mimeType: "image/png", buffer: Buffer.from("x") });
  await expect(step1.getByRole("alert")).toContainText("Choose the statement as PDF or CSV.");

  // The same rent payment two days later, plus four new lines.
  const statement = statementFile([
    `12/03/${year},LANDLORD LTD,-45.00`,
    `13/03/${year},Card takings,120.00`,
    `14/03/${year},Coffee Co,-3.20`,
    `15/03/${year},Bank fee,-7.50`,
    `16/03/${year},"Customer, refund",25.00`,
  ]);
  await page.locator("#statement-file").setInputFiles(statement);
  // The first preview of a file takes the keyboard to step 2.
  await expect(page.getByRole("heading", { name: "Check what we understood" })).toBeFocused(firstCompile);
  const preview = page.getByRole("region", { name: "Check what we understood" });
  await expect(preview).toContainText("4 new lines to import", firstCompile);
  await expect(preview).toContainText("1 already recorded from invoices or by hand");
  await expect(preview).not.toContainText("already imported before");
  // Found on their own, the columns stay behind one tap.
  await expect(preview.getByLabel("Date column")).toBeHidden();
  await preview.getByText("Change the columns").click();
  await expect(preview.getByLabel("Date column").locator("option:checked")).toHaveText("Date");
  await expect(preview.getByLabel("Description column").locator("option:checked")).toHaveText("Description");
  await expect(preview.getByLabel("Amount column").locator("option:checked")).toHaveText("Amount");
  // What is new says nothing; what is left out says why.
  const previewRows = preview.getByRole("listitem").filter({ hasText: /£/ });
  await expect(previewRows).toHaveCount(5);
  await expect(previewRows.filter({ hasText: "LANDLORD LTD" })).toContainText("Already recorded");
  await expect(previewRows.filter({ hasText: "Card takings" })).toContainText("+£120.00 in");
  await expect(previewRows.filter({ hasText: "Coffee Co" })).toContainText("-£3.20 out");
  await preview.getByRole("button", { name: "Import 4 lines" }).click();
  await expect(page.locator("#main").getByRole("status").filter({ hasText: "4 lines imported." })).toBeVisible();
  await expect(preview).toHaveCount(0);

  // The lines it left to review are right there: four waiting; give one a category.
  const trayRows = page.getByTestId("review-line");
  await expect(trayRows).toHaveCount(4);
  await expect(trayRows.filter({ hasText: "Customer, refund" })).toContainText("+£25.00 in");
  const coffee = trayRows.filter({ hasText: "Coffee Co" });
  await openLine(coffee);
  // One field finds the category, and a tap on it files the line: there is no second button.
  await coffee.getByLabel("What is it?").fill("prem");
  await coffee.getByRole("button", { name: "Premises", exact: true }).click(firstCompile);
  await expect(trayRows).toHaveCount(3, firstCompile);
  await expect(page.getByTestId("review-filed")).toContainText("Premises");
  await expect(trayRows.filter({ hasText: "Coffee Co" })).toHaveCount(0);

  // The same file again imports nothing.
  await page.locator("#statement-file").setInputFiles(statement);
  await expect(preview).toContainText("4 already imported before");
  await expect(preview).toContainText("1 already recorded from invoices or by hand");
  await expect(preview.getByRole("button", { name: /^Import \d+ line/ })).toHaveCount(0);
  await expect(preview).toContainText("You already have all of these.");

  // A file with a bad amount shows the line and imports nothing.
  await page.locator("#statement-file").setInputFiles(statementFile([`17/03/${year},Fine line,1.00`, `18/03/${year},Broken line,12.345`]));
  await expect(preview.getByRole("alert")).toContainText("Line 3: the amount cannot be read.");
  await expect(preview.getByRole("alert")).toContainText("Nothing has been imported. Check the columns, or download the file again from your bank.");
  await expect(preview.getByRole("button", { name: /^Import \d+ line/ })).toHaveCount(0);
  await expect(preview.getByRole("button", { name: "Choose another file" })).toBeVisible();
  const waiting = await api<unknown[]>(page, `${base}/statement-imports/tray?yearId=${openYear.id}`, "GET", undefined);
  expect(waiting).toHaveLength(3);
  const movements = await api<{ origin: string }[]>(page, `${base}/movements?yearId=${openYear.id}`, "GET", undefined);
  expect(movements.filter((movement) => movement.origin === "statement")).toHaveLength(4);
  await expectNoHorizontalOverflow(page);

  await page.goto(`/business/${businessId}/movements/import?locale=es`);
  await expect(page.getByRole("heading", { level: 1, name: "Importar un extracto" })).toBeVisible();
  await expect(page.getByRole("region", { name: "Archivo del extracto" }).getByRole("button", { name: "Elegir archivo" })).toBeVisible(firstCompile);
  await page.getByRole("link", { name: "Ver las líneas por revisar" }).click();
  await expect(trayRows).toHaveCount(3, firstCompile);
  await expect(trayRows.filter({ hasText: "Bank fee" })).toContainText("sale");
  await expectNoHorizontalOverflow(page);
});

test("a statement that is already in another account says so, with that account one tap away", async ({ page, browserWithDiagnostics: browser }) => {
  test.setTimeout(upTo(ceiling.s120));
  const suffix = Date.now().toString();
  const year = new Date().getFullYear();
  await page.setViewportSize({ width: 390, height: 844 });
  await signIn(page, `statement-both-${suffix}@example.com`);
  const businessId = await createApprovedBusiness(browser, page, `Two Accounts ${suffix}`);
  const base = `/api/businesses/${businessId}`;
  await page.goto(`/business/${businessId}/movements?locale=es`);
  await api(page, `${base}/financial-years`, "POST", { startDate: `${year}-01-01`, endDate: `${year}-12-31` });
  const [first, second] = [await api<{ id: string }>(page, `${base}/money-accounts`, "POST", { name: "Banco uno", kind: "bank", locale: "es" }), await api<{ id: string }>(page, `${base}/money-accounts`, "POST", { name: "Banco dos", kind: "bank", locale: "es" })];
  const file = statementFile([`12/03/${year},SHOP ONE,-45.00`, `13/03/${year},SHOP TWO,120.00`]);
  await api(page, `${base}/statement-imports`, "POST", { accountId: first.id, csv: file.buffer.toString("utf8") });
  await page.goto(`/business/${businessId}/movements/import?locale=es`);
  await expect(page.getByRole("region", { name: "Archivo del extracto" }).getByRole("button", { name: "Elegir archivo" })).toBeEnabled(firstCompile);
  await page.locator("#statement-file").setInputFiles(file);
  const account = page.getByRole("combobox").first();
  await account.selectOption(second.id);
  await expect(page.getByText("Todos sus movimientos están allí.")).toBeVisible(firstCompile);
  await expect(page.getByRole("button", { name: /^Importar \d+ líneas/ })).toHaveCount(0);
  await expectNoHorizontalOverflow(page);
  await page.getByRole("button", { name: "Es de «Banco uno»" }).click();
  await expect(account).toHaveValue(first.id);
  await expect(page.getByText("Ya tienes todas estas.")).toBeVisible();
  await account.selectOption(second.id);
  await page.getByRole("button", { name: "Importar aquí también" }).click();
  await expect(page.getByText("2 líneas importadas.")).toBeVisible();
});
