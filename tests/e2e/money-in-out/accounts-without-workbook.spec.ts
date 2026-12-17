import type { Page } from "@playwright/test";

import { expect, test } from "../fixtures";
import { browserApiRequest } from "../helpers/browser-api";
import { createApprovedBusiness } from "../helpers/business";
import { ceiling, upTo } from "../helpers/ceilings";
import { signIn } from "../helpers/session";
import { expectToast } from "../helpers/ui-gates";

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
}

// A synthetic statement: invented payees and amounts, day-first dates as UK banks write them.
const statementFile = (lines: string[]) => ({ name: "statement.csv", mimeType: "text/csv", buffer: Buffer.from(["Date,Description,Amount", ...lines].join("\r\n"), "utf8") });

test("an owner without the accountant's workbook adds an account, imports a statement and sorts it with the standard categories", async ({ page, browserWithDiagnostics: browser }) => {
  test.setTimeout(upTo(ceiling.s120));
  const suffix = Date.now().toString();
  const year = new Date().getFullYear();
  await page.setViewportSize({ width: 390, height: 844 });
  await signIn(page, `no-workbook-${suffix}@example.com`);
  const businessId = await createApprovedBusiness(browser, page, `Sin Libro ${suffix}`);

  await page.goto(`/business/${businessId}/settings/accounts?locale=es`);
  await api(page, `/api/businesses/${businessId}/financial-years`, "POST", { startDate: `${year}-01-01`, endDate: `${year}-12-31` });
  await page.reload();
  const accountsSection = page.getByRole("region", { name: "Cuentas de banco y efectivo", exact: true });
  await expect(accountsSection.getByLabel("Nombre de la cuenta")).toBeVisible(firstCompile);
  await expect(accountsSection).not.toContainText("Añade primero el libro");
  await expect(accountsSection.getByLabel("Hoja del libro")).toHaveCount(0);
  await accountsSection.getByLabel("Nombre de la cuenta").fill("Banco principal");
  await accountsSection.getByRole("button", { name: "Añadir cuenta" }).click();
  await expectToast(page, "Cuenta añadida.");
  const row = accountsSection.getByRole("listitem").filter({ has: page.getByText("Banco principal", { exact: true }) });
  await expect(row).toContainText("Banco");
  await expect(row).not.toContainText("hoja");
  await expectNoHorizontalOverflow(page);

  await page.goto(`/business/${businessId}/movements/import?locale=es`);
  await expect(page.getByRole("heading", { level: 1, name: "Importar extracto bancario" })).toBeVisible(firstCompile);
  await page.locator("#statement-file").setInputFiles(statementFile([`14/03/${year},Coffee Co,-3.20`, `15/03/${year},Bank fee,-7.50`]));
  const preview = page.getByRole("region", { name: "2. Revisa lo que entendimos" });
  await preview.getByRole("button", { name: "Importar 2 líneas" }).click(firstCompile);
  const trayRows = page.getByRole("region", { name: "3. Pon una categoría a cada línea" }).getByRole("listitem");
  await expect(trayRows).toHaveCount(2, firstCompile);
  const fee = trayRows.filter({ hasText: "Bank fee" });
  await fee.getByLabel("Categoría", { exact: true }).selectOption({ label: "Comisiones y gastos del banco" });
  await fee.getByRole("button", { name: /^Guardar/ }).click();
  await expectToast(page, "Categoría guardada.");
  await expect(trayRows).toHaveCount(1, firstCompile);

  await page.goto(`/business/${businessId}/year?locale=es`);
  const workbook = page.getByRole("region", { name: "Tu libro de cuentas" });
  await expect(workbook).toContainText("Si trabajas con un contable, sube su libro y podrás descargarlo relleno.", firstCompile);
  await expect(workbook).not.toContainText("Todavía no se puede descargar el libro");
  await expect(workbook.getByRole("link", { name: "Descargar notas de cierre para tu contable" })).toBeVisible();
  await expectNoHorizontalOverflow(page);
});

test("an owner without a workbook turns on the standard categories from the chart page", async ({ page, browserWithDiagnostics: browser }) => {
  const suffix = Date.now().toString();
  await signIn(page, `standard-chart-${suffix}@example.com`);
  const businessId = await createApprovedBusiness(browser, page, `Standard Chart ${suffix}`);

  await page.goto(`/business/${businessId}/settings/chart?locale=en`);
  await page.getByRole("button", { name: "Use the standard categories" }).click(firstCompile);
  // Each standard category is listed and already connected to the chart account it came from.
  await expect(page.getByLabel("Bank and financial charges", { exact: true })).toHaveValue("expense.bank_charges", firstCompile);
  await expect(page.getByRole("button", { name: "Use the standard categories" })).toHaveCount(0);
});
