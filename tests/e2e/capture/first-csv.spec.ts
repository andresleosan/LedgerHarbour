import type { Page } from "@playwright/test";

import { expect, test } from "../fixtures";
import { browserApiRequest } from "../helpers/browser-api";
import { createApprovedBusiness } from "../helpers/business";
import { ceiling, upTo } from "../helpers/ceilings";
import { signIn } from "../helpers/session";
import { collectGates, expectToast } from "../helpers/ui-gates";

// The dev server compiles each page and its routes on first use.
const firstCompile = { timeout: 90_000 };
const YEAR = new Date().getFullYear();

async function api<T>(page: Page, url: string, method: string, data?: unknown): Promise<T> {
  const response = await browserApiRequest(page, url, data === undefined ? { method } : { method, data });
  expect(response.status, response.body).toBeLessThan(300);
  return JSON.parse(response.body) as T;
}

async function fitsThePhone(page: Page) {
  const { overflow, smallTargets, smallInputs } = await collectGates(page, 390);
  expect(overflow.scrollWidth, "nothing sticks out at 390 px").toBeLessThanOrEqual(390);
  expect({ smallTargets, smallInputs }).toEqual({ smallTargets: [], smallInputs: [] });
}

/** What the bank holds, on the three pages where the owner reads it. */
async function theBankHolds(page: Page, businessId: string, amount: string) {
  await page.goto(`/business/${businessId}?locale=es`);
  await expect(page.getByRole("main")).toContainText(amount, firstCompile);
  await page.goto(`/business/${businessId}/reports?report=balance-sheet&locale=es`);
  await expect(page.getByRole("main")).toContainText(amount, firstCompile);
  await page.goto(`/business/${businessId}/bank?locale=es`);
  await expect(page.getByRole("listitem").filter({ hasText: `termina con ${amount}` })).toContainText("Cuadra", firstCompile);
}

// Invented payees, account and amounts. The business had £1,000.00 before the first line.
const FIRST = [
  "Date,Description,Amount,Balance,Account Name",
  `02/03/${YEAR},BAR TAKINGS,620.00,1620.00,Banco del Puerto`,
  `04/03/${YEAR},BEER BARON LTD,-310.00,1310.00,Banco del Puerto`,
  `12/03/${YEAR},BAR TAKINGS,480.00,1790.00,Banco del Puerto`,
].join("\r\n");
const invoice = { name: "invoice.pdf", mimeType: "application/pdf", buffer: Buffer.from("%PDF-1.7\n1 0 obj\n<<>>\nendobj\nstartxref\n0\n%%EOF\n") };

test("the first CSV of a new business goes in from «Subir», with its account named on the way and the money there was", async ({ page, browserWithDiagnostics: browser }) => {
  test.setTimeout(upTo(ceiling.s240, ceiling.s120));
  await page.setViewportSize({ width: 390, height: 844 });
  await signIn(page, `first-csv-${Date.now()}@example.com`);
  const businessId = await createApprovedBusiness(browser, page, "Bar Inventado");

  await page.goto(`/business/${businessId}/upload?locale=es`);
  await expect(page.getByRole("button", { name: "Elegir archivos" })).toBeVisible(firstCompile);
  await page.locator('input[type="file"][multiple]').setInputFiles([{ name: "marzo.csv", mimeType: "text/csv", buffer: Buffer.from(FIRST) }, invoice]);
  const row = page.getByTestId("paper-row").filter({ hasText: "marzo.csv" });
  await expect(row).toContainText("Los CSV del banco entran por «Importar extracto».", firstCompile);
  await expect(row).not.toContainText("dañado");
  await expect(page.getByTestId("paper-summary")).not.toContainText("con problemas");
  await expect(row.getByRole("button", { name: /^Es una factura/ })).toHaveCount(0);
  await fitsThePhone(page);

  // The import opens with the file already chosen, and asks only for the name of the account, which this file says.
  await row.getByRole("button", { name: /^Importarlo/ }).click();
  await expect(page).toHaveURL(/\/movements\/import/, firstCompile);
  const name = page.getByLabel("Nombre de la cuenta nueva");
  await expect(name).toHaveValue("Banco del Puerto", firstCompile);
  await expect(page.getByText("Archivo: marzo.csv")).toBeVisible();
  await expect(page.getByText("Es tu primera cuenta de banco: ponle un nombre y seguimos.")).toBeVisible();
  await fitsThePhone(page);
  await name.fill(" ");
  await page.getByRole("button", { name: "Continuar" }).click();
  await expect(page.getByText("Escribe un nombre para la cuenta")).toBeVisible();
  await name.fill("Banco del Puerto");
  await page.getByRole("button", { name: "Continuar" }).click();

  const preview = page.getByRole("region", { name: "Comprueba lo que entendimos" });
  await expect(preview).toContainText("Empieza con £1,000.00 · termina con £1,790.00", firstCompile);
  await expect(preview.getByRole("checkbox", { name: `Empiezas con £1,000.00 el 2 mar ${YEAR}` })).toBeChecked();
  await fitsThePhone(page);
  await preview.getByRole("button", { name: "Importar 3 líneas" }).click();
  await expect(page.getByText("3 líneas importadas.")).toBeVisible(firstCompile);
  const accounts = await api<{ name: string; kind: string }[]>(page, `/api/businesses/${businessId}/money-accounts`, "GET");
  expect(accounts.map(({ name: called, kind }) => [called, kind])).toEqual([["Banco del Puerto", "bank"]]);
  await theBankHolds(page, businessId, "£1,790.00");

  // The other paper was never lost.
  const invoices = await api<{ documents: { originalFileName: string }[] }>(page, `/api/businesses/${businessId}/documents`, "GET");
  expect(invoices.documents.map((document) => document.originalFileName)).toEqual(["invoice.pdf"]);
});

test("balances typed later say what the account began with; until then they are missing, not wrong", async ({ page, browserWithDiagnostics: browser }) => {
  test.setTimeout(upTo(ceiling.s240, ceiling.s120));
  await page.setViewportSize({ width: 390, height: 844 });
  await signIn(page, `typed-balances-${Date.now()}@example.com`);
  const businessId = await createApprovedBusiness(browser, page, "Bar Sin Saldos");
  const base = `/api/businesses/${businessId}`;
  await page.goto(`/business/${businessId}/movements?locale=es`);
  await api(page, `${base}/financial-years`, "POST", { startDate: `${YEAR}-01-01`, endDate: `${YEAR}-12-31` });
  const bank = await api<{ id: string }>(page, `${base}/money-accounts`, "POST", { name: "Banco del Puerto", kind: "bank", locale: "es" });
  await api(page, `${base}/statement-imports`, "POST", { accountId: bank.id, csv: `Date,Description,Amount\n02/03/${YEAR},BAR TAKINGS,620.00\n04/03/${YEAR},BEER BARON LTD,-310.00\n` });

  await page.goto(`/business/${businessId}/inbox?locale=es`);
  await expect(page.getByRole("main")).toContainText("Faltan los saldos de 1 extracto", firstCompile);
  await expect(page.getByRole("main")).not.toContainText("no cuadra");

  await page.goto(`/business/${businessId}/bank?locale=es`);
  await page.getByRole("button", { name: /^Añadir saldos/ }).click(firstCompile);
  const form = page.getByRole("form", { name: /^Escribe los saldos/ });
  const starts = form.getByRole("checkbox", { name: `Empiezas con £1,000.00 el 2 mar ${YEAR}` });
  await expect(starts).toHaveCount(0);
  await form.getByLabel("Saldo al empezar el extracto (£)").fill("1000");
  await form.getByLabel("Saldo al terminar el extracto (£)").fill("1310");
  await expect(starts).toBeChecked();
  await fitsThePhone(page);
  await form.getByRole("button", { name: /^Guardar saldos/ }).click();
  await expectToast(page, "Saldos guardados.");
  await theBankHolds(page, businessId, "£1,310.00");
});
