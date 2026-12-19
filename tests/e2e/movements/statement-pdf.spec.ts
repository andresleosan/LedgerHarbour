import type { Page } from "@playwright/test";

import { expect, test } from "../fixtures";
import { browserApiRequest } from "../helpers/browser-api";
import { createApprovedBusiness } from "../helpers/business";
import { ceiling, upTo } from "../helpers/ceilings";
import { signIn } from "../helpers/session";

// The dev server compiles each page and its routes on first use.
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
  await page.setViewportSize({ width: 390, height: 844 });
}

/** A one-page PDF. The harness's fake reader answers with its invented statement (Banco Ejemplo, November 2026), and misreads one amount when the PDF says so. */
const statementPdf = (marker: string) => Buffer.from(
  `%PDF-1.4\n1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n3 0 obj\n<< /Type /Page /Parent 2 0 R >>\nendobj\n% ${marker}\ntrailer\n<< /Root 1 0 R >>\n%%EOF\n`,
  "latin1",
);

// LH-080. Invented bank, account number, payees and amounts. The harness runs the fake statement reader (STATEMENT_READER=fake).
test("LH-080: a statement PDF is read, corrected where it does not add up, and confirmed into a new account made from it", async ({ page, browserWithDiagnostics: browser }) => {
  // The import page, its routes and «Por revisar» compile on first use in the dev server.
  test.setTimeout(upTo(ceiling.s240, ceiling.s120));
  const suffix = Date.now().toString();
  await page.setViewportSize({ width: 390, height: 844 });
  await signIn(page, `statement-pdf-${suffix}@example.com`);
  const businessId = await createApprovedBusiness(browser, page, `Extracto PDF ${suffix}`);
  const base = `/api/businesses/${businessId}`;
  await page.goto(`/business/${businessId}/settings/accounts?locale=es`);
  await api(page, `${base}/financial-years`, "POST", { startDate: "2026-01-01", endDate: "2026-12-31" });

  // With an open year and no account at all, the import page offers the PDF.
  await page.goto(`/business/${businessId}/movements/import?locale=es`);
  const card = page.getByRole("region", { name: "Extracto en PDF" });
  await expect(card).toBeVisible(firstCompile);
  await card.locator("#statement-pdf").setInputFiles({ name: "noviembre.pdf", mimeType: "application/pdf", buffer: statementPdf(`misread ${suffix}`) });

  // The screen asks until the reading is ready, then shows the proposal and where it does not add up.
  await expect(card.getByRole("heading", { name: "Esto dice el extracto" })).toBeVisible(firstCompile);
  await expect(card).toContainText("Banco Ejemplo");
  await expect(card).toContainText("***********821");
  await expect(card).toContainText("£1,250.00");
  await expect(card).toContainText("Página 2: al pie pone £1,278.30 y las líneas dan £1,269.30; hay £9.00 de diferencia.");
  await expect(card.getByRole("button", { name: "Confirmar e importar" })).toBeDisabled();
  await expectNoHorizontalOverflow(page);

  // The owner corrects the misread amount; the check runs again and the line is marked as corrected.
  await card.getByRole("button", { name: "Corregir la página 2, línea 1" }).click();
  const form = card.getByRole("form", { name: "Corregir la página 2, línea 1" });
  await form.getByLabel("Importe").fill("98.10");
  await form.getByRole("button", { name: "Guardar la corrección" }).click();
  await expect(card).toContainText("Los saldos cuadran al penique en todas las páginas.", firstCompile);
  await expect(card.getByText("Corregida")).toBeVisible();

  // With no bank account yet, a new one with the statement's bank is offered; confirming imports the three lines.
  await expect(card.getByLabel("¿De qué cuenta es?")).toHaveValue("new");
  await expect(card.getByLabel("Nombre de la cuenta nueva")).toHaveValue("Banco Ejemplo");
  await card.getByRole("button", { name: "Confirmar e importar" }).click();
  await expect(card).toContainText("Se importaron 3 movimientos en Banco Ejemplo.", firstCompile);

  // The same PDF again is not read again: it is already imported.
  await card.locator("#statement-pdf").setInputFiles({ name: "noviembre.pdf", mimeType: "application/pdf", buffer: statementPdf(`misread ${suffix}`) });
  await expect(card).toContainText("Este extracto ya se importó.", firstCompile);

  // The lines wait in «Por revisar», where the owner says what each one is.
  await card.getByRole("link", { name: "Ver lo que falta por revisar" }).first().click();
  await expect(page).toHaveURL(new RegExp(`/business/${businessId}/movements/review`), firstCompile);
  await expect(page.getByRole("region", { name: "Por revisar (3)" }).getByRole("listitem")).toHaveCount(3, firstCompile);
  await expectNoHorizontalOverflow(page);

  // The account made from the statement carries the bank and the masked number.
  await page.goto(`/business/${businessId}/settings/accounts?locale=es`);
  await expect(page.getByText("Banco Ejemplo · ***********821")).toBeVisible(firstCompile);
});

test("LH-080: confirming a statement PDF keeps the categories chosen, and not yet saved, in the tray", async ({ page, browserWithDiagnostics: browser }) => {
  test.setTimeout(upTo(ceiling.s240, ceiling.s120));
  const suffix = Date.now().toString();
  await signIn(page, `statement-pdf-tray-${suffix}@example.com`);
  const businessId = await createApprovedBusiness(browser, page, `Extracto PDF bandeja ${suffix}`);
  const base = `/api/businesses/${businessId}`;
  await page.goto(`/business/${businessId}/settings/accounts?locale=es`);
  await api(page, `${base}/financial-years`, "POST", { startDate: "2026-01-01", endDate: "2026-12-31" });
  const bank = await api<{ id: string }>(page, `${base}/money-accounts`, "POST", { name: "Banco principal", kind: "bank", sheetName: null, locale: "es" });
  await api(page, `${base}/statement-imports`, "POST", { accountId: bank.id, csv: "Date,Description,Amount\n2026-03-15,Bank fee,-7.50\n" });

  // The owner picks a category for a line of the tray and does not save it yet.
  await page.goto(`/business/${businessId}/movements/import?locale=es`);
  const tray = page.getByRole("region", { name: "3. Pon una categoría a cada línea" });
  const category = tray.getByRole("listitem").filter({ hasText: "Bank fee" }).getByLabel("Categoría", { exact: true });
  await category.selectOption({ label: "Comisiones y gastos del banco" }, firstCompile);
  const chosen = await category.inputValue();

  // Confirming a PDF reloads the accounts and the tray; the lines it brings join the tray and the choice stays.
  const card = page.getByRole("region", { name: "Extracto en PDF" });
  await card.locator("#statement-pdf").setInputFiles({ name: "noviembre.pdf", mimeType: "application/pdf", buffer: statementPdf(`tray ${suffix}`) });
  await expect(card.getByRole("heading", { name: "Esto dice el extracto" })).toBeVisible(firstCompile);
  await card.getByLabel("¿De qué cuenta es?").selectOption("new");
  await card.getByRole("button", { name: "Confirmar e importar" }).click();
  await expect(card).toContainText("Se importaron 3 movimientos en Banco Ejemplo.", firstCompile);
  await expect(tray.getByRole("listitem")).toHaveCount(4);
  await expect(category).toHaveValue(chosen);
});
