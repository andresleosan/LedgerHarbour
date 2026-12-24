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

  // With an open year and no account at all, the import page takes the PDF.
  await page.goto(`/business/${businessId}/movements/import?locale=es`);
  const card = page.getByRole("region", { name: "Extracto en PDF" });
  await page.locator("#statement-file").setInputFiles({ name: "noviembre.pdf", mimeType: "application/pdf", buffer: statementPdf(`misread ${suffix}`) }, firstCompile);

  // The screen asks until the reading is ready, then shows the proposal and where it does not add up.
  await expect(card.getByRole("heading", { name: "Esto dice el extracto" })).toBeVisible(firstCompile);
  await expect(card).toContainText("Banco Ejemplo");
  await expect(card).toContainText("···821");
  await expect(card).toContainText("£1,250.00");
  await expect(card).toContainText("Página 2, línea 1: el saldo impreso es");
  // The button is never dead: while the balances are wrong it takes the owner to why.
  await card.getByRole("button", { name: "Importar 3 movimientos" }).click();
  await expect(card.locator(":focus")).toContainText("Los saldos no cuadran.");
  await expectNoHorizontalOverflow(page);

  // The reading is in the address: leaving and coming back goes on with it, without the PDF.
  await expect(page).toHaveURL(/[?&]reading=/);
  await page.reload();
  await expect(card.getByRole("heading", { name: "Esto dice el extracto" })).toBeVisible(firstCompile);
  await expect(page.locator("#statement-file")).toHaveCount(0);

  // The owner corrects the misread amount; the check runs again and the line is marked as corrected.
  await card.getByRole("button", { name: "Corregir la página 2, línea 1" }).click();
  const form = card.getByRole("form", { name: "Corregir la página 2, línea 1" });
  // It opens in its row, in sight, with the keyboard inside; the date is a date and the amount needs no minus.
  await expect(form.getByLabel("Fecha")).toBeFocused();
  await expect(form).toBeInViewport();
  await expect(form.getByLabel("Fecha")).toHaveAttribute("type", "date");
  await expect(form.getByRole("radio", { name: "Entra" })).toBeChecked();
  await form.getByLabel("Importe").fill("98.10");
  await form.getByRole("button", { name: "Guardar la corrección" }).click();
  await expect(card).toContainText("Los saldos cuadran.", firstCompile);
  await expect(card.getByText("Corregida")).toBeVisible();
  await expect(card.getByRole("button", { name: "Corregir la página 2, línea 1" })).toBeFocused();

  // With no bank account yet, a new one with the statement's bank is offered; confirming imports the three lines.
  await expect(card.getByRole("group", { name: "¿De qué cuenta es?" })).toHaveCount(0);
  await expect(card.getByLabel("Nombre de la cuenta nueva")).toHaveValue("Banco Ejemplo");
  // Its first statement: the account starts with the balance the bank prints, ticked for the owner to leave or take off.
  await expect(card.getByRole("checkbox", { name: "Empiezas con £1,250.00 el 1 nov 2026" })).toBeChecked();
  await card.getByRole("button", { name: "Importar 3 movimientos" }).click();
  await expect(card).toContainText("Se importaron 3 movimientos en Banco Ejemplo.", firstCompile);

  // The same PDF again is not read again: it is already imported.
  await page.locator("#statement-file").setInputFiles({ name: "noviembre.pdf", mimeType: "application/pdf", buffer: statementPdf(`misread ${suffix}`) });
  await expect(card).toContainText("Este extracto ya se importó.", firstCompile);

  // The lines wait in «Por revisar», where the owner says what each one is.
  await card.getByRole("link", { name: "Ver lo que falta por revisar" }).first().click();
  await expect(page).toHaveURL(new RegExp(`/business/${businessId}/movements/review`), firstCompile);
  await expect(page.getByRole("region", { name: "Líneas por revisar (3)" }).getByRole("listitem")).toHaveCount(3, firstCompile);
  await expectNoHorizontalOverflow(page);

  // The account made from the statement carries the bank and the masked number.
  await page.goto(`/business/${businessId}/settings/accounts?locale=es`);
  const made = page.getByRole("listitem").filter({ hasText: "***********821" });
  await expect(made).toBeVisible(firstCompile);
  await expect(made).toContainText("Banco Ejemplo");
});

test("LH-080: a reading that is not of this business gives a short notice and the normal import", async ({ page, browserWithDiagnostics: browser, diagnostics }) => {
  test.setTimeout(upTo(ceiling.s240, ceiling.s120));
  const suffix = Date.now().toString();
  await signIn(page, `statement-pdf-gone-${suffix}@example.com`);
  const businessId = await createApprovedBusiness(browser, page, `Extracto PDF ajeno ${suffix}`);
  await page.goto(`/business/${businessId}/settings/accounts?locale=es`);
  await api(page, `/api/businesses/${businessId}/financial-years`, "POST", { startDate: "2026-01-01", endDate: "2026-12-31" });
  // Chromium logs the 404 of the reading as a console error: it is the one this test provokes.
  diagnostics.allowConsoleError(/Failed to load resource/i, 2);
  await page.goto(`/business/${businessId}/movements/import?reading=00000000-0000-4000-8000-000000000000&locale=es`);
  await expect(page.getByText("No encontramos esa lectura. Puedes subir el extracto otra vez.")).toBeVisible(firstCompile);
  await expect(page.getByRole("button", { name: "Elegir archivo" })).toBeEnabled();
});
