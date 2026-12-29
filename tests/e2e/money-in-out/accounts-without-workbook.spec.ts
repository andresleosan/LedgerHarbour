import type { Page } from "@playwright/test";

import { buildSyntheticTemplate } from "../../fixtures/workbook/synthetic-template";
import { expect, test } from "../fixtures";
import { browserApiRequest } from "../helpers/browser-api";
import { createApprovedBusiness } from "../helpers/business";
import { ceiling, upTo } from "../helpers/ceilings";
import { openLine } from "../helpers/bank-lines";
import { signIn } from "../helpers/session";
import { expectToast } from "../helpers/ui-gates";

// The dev server compiles each page and its routes on first use.
const firstCompile = { timeout: 90_000 };

async function api<T>(page: Page, url: string, method: string, data: unknown): Promise<T> {
  const response = await browserApiRequest(page, url, { method, data });
  expect(response.status, response.body).toBeLessThan(300);
  return JSON.parse(response.body) as T;
}

async function uploadTemplate(page: Page, base: string, template: Buffer) {
  const response = await browserApiRequest(page, `${base}/template`, { method: "POST", multipart: { file: { name: "accounts.xlsx", mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", buffer: template } } });
  expect(response.status, response.body).toBe(200);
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
  await expect(page.getByRole("heading", { level: 1, name: "Importar un extracto" })).toBeVisible(firstCompile);
  await page.locator("#statement-file").setInputFiles(statementFile([`14/03/${year},Coffee Co,-3.20`, `15/03/${year},Bank fee,-7.50`]));
  const preview = page.getByRole("region", { name: "Comprueba lo que entendimos" });
  await preview.getByRole("button", { name: "Importar 2 líneas" }).click(firstCompile);
  const trayRows = page.getByTestId("review-line");
  await expect(trayRows).toHaveCount(2, firstCompile);
  const fee = trayRows.filter({ hasText: "Bank fee" });
  await openLine(fee);
  await fee.getByLabel("¿Qué es?").fill("Comisiones y gastos del banco");
  await fee.getByRole("group", { name: "Categorías", exact: true }).getByRole("button", { name: "Comisiones y gastos del banco", exact: true }).click(firstCompile);
  await expect(page.getByTestId("review-filed")).toContainText("Comisiones y gastos del banco", firstCompile);
  await expect(trayRows).toHaveCount(1, firstCompile);

  await page.goto(`/business/${businessId}/year?locale=es`);
  const workbook = page.getByRole("region", { name: "El libro de tu contable (Excel)" });
  await expect(workbook).toContainText("Si trabajas con un contable, sube su libro y podrás descargarlo relleno.", firstCompile);
  await expect(workbook).not.toContainText("Todavía no se puede descargar el libro");
  await expect(workbook.getByRole("link", { name: "Descargar notas de cierre para tu contable" })).toBeVisible();
  await expectNoHorizontalOverflow(page);
});

test("an owner without a workbook turns on the standard categories from the chart page", async ({ page, browserWithDiagnostics: browser }) => {
  test.setTimeout(upTo(ceiling.s120));
  const suffix = Date.now().toString();
  await signIn(page, `standard-chart-${suffix}@example.com`);
  const businessId = await createApprovedBusiness(browser, page, `Standard Chart ${suffix}`);

  // A viewer sees the empty categories page but is not offered a button the server would refuse.
  const viewerEmail = `standard-viewer-${suffix}@example.com`;
  const invite = await api<{ link: string }>(page, `/api/businesses/${businessId}/invitations`, "POST", { email: viewerEmail, role: "viewer" });
  const link = new URL(invite.link);
  const viewerContext = await browser.newContext();
  const viewer = await viewerContext.newPage();
  await signIn(viewer, viewerEmail);
  await viewer.goto(`${link.pathname}${link.search}`);
  await viewer.getByRole("button", { name: "Accept" }).click(firstCompile);
  // Accepting opens the business.
  await expect(viewer).toHaveURL(new RegExp(`/business/${businessId}\\?`), firstCompile);
  await expect(viewer.locator("#main h1")).toBeAttached(firstCompile);
  await viewer.goto(`/business/${businessId}/settings/chart?locale=en`);
  await expect(viewer.getByText("No categories yet.", { exact: false }).first()).toBeVisible(firstCompile);
  await expect(viewer.getByRole("button", { name: "Use the standard categories" })).toHaveCount(0);
  await viewerContext.close();

  await page.goto(`/business/${businessId}/settings/chart?locale=en`);
  await page.getByRole("button", { name: "Use the standard categories" }).click(firstCompile);
  // Each standard category is listed and already connected to the chart account it came from.
  await page.locator("summary").filter({ hasText: /^Linked \(/ }).click(firstCompile);
  await expect(page.getByRole("combobox", { name: "Bank and financial charges", exact: true })).toHaveValue("expense.bank_charges");
  await expect(page.getByRole("button", { name: "Use the standard categories" })).toHaveCount(0);
});

test("when the workbook arrives later, the download names what is missing and the owner fixes it on screen", async ({ page, browserWithDiagnostics: browser }) => {
  test.setTimeout(upTo(ceiling.s240));
  const suffix = Date.now().toString();
  const year = new Date().getFullYear();
  await signIn(page, `workbook-later-${suffix}@example.com`);
  const businessId = await createApprovedBusiness(browser, page, `Libro Despues ${suffix}`);
  const base = `/api/businesses/${businessId}`;
  await page.goto(`/business/${businessId}/settings/accounts?locale=es`);
  await api(page, `${base}/financial-years`, "POST", { startDate: `${year}-01-01`, endDate: `${year}-12-31` });
  await api(page, `${base}/money-accounts`, "POST", { name: "Banco principal", kind: "bank", sheetName: null, locale: "es" });

  // The standard categories are renamed on the categories page; none shows its internal key there.
  await page.goto(`/business/${businessId}/settings/categories?locale=es`);
  await expect(page.locator("main .lh-row-title").getByText("Comisiones y gastos del banco", { exact: true })).toBeVisible(firstCompile);
  await expect(page.locator("main")).not.toContainText("expense.bank_charges");

  await page.goto(`/business/${businessId}/movements/import?locale=es`);
  await expect(page.getByRole("heading", { level: 1, name: "Importar un extracto" })).toBeVisible(firstCompile);
  await page.locator("#statement-file").setInputFiles(statementFile([`15/03/${year},Bank fee,-7.50`]));
  await page.getByRole("region", { name: "Comprueba lo que entendimos" }).getByRole("button", { name: "Importar 1 línea" }).click(firstCompile);
  const fee = page.getByTestId("review-line").filter({ hasText: "Bank fee" });
  await openLine(fee);
  await fee.getByLabel("¿Qué es?").fill("Comisiones y gastos del banco");
  await fee.getByRole("group", { name: "Categorías", exact: true }).getByRole("button", { name: "Comisiones y gastos del banco", exact: true }).click(firstCompile);
  await expect(page.getByTestId("review-filed")).toContainText("Comisiones y gastos del banco", firstCompile);

  // The accountant's workbook arrives after the owner has been sorting with the standard categories.
  await uploadTemplate(page, base, await buildSyntheticTemplate());
  await page.goto(`/business/${businessId}/year?locale=es`);
  const workbook = page.getByRole("region", { name: "El libro de tu contable (Excel)" });
  await expect(workbook).toContainText("Elige en Ajustes › Banco y año la hoja del libro de Banco principal.", firstCompile);
  await expect(workbook).toContainText("1 movimiento está ordenado con una categoría estándar de la app, que el libro de tu contable no tiene. Ponle una categoría del libro.");
  await expect(workbook).not.toContainText("ya no acepta");
  await expect(workbook).not.toContainText("null");

  // A sheet chosen by mistake can be changed or taken back on the same screen.
  await page.goto(`/business/${businessId}/settings/accounts?locale=es`);
  await page.getByRole("button", { name: "Hoja del libro de Banco principal", exact: true }).click(firstCompile);
  const sheet = page.getByRole("combobox", { name: "Hoja del libro de Banco principal", exact: true });
  await sheet.selectOption("Deposit Account", firstCompile);
  await expect(sheet).toHaveValue("Deposit Account");
  await expect(page.getByText("Banco · hoja Deposit Account")).toBeVisible();
  await sheet.selectOption("");
  await expect(sheet).toHaveValue("");
  await expect(page.getByText("Banco · hoja Deposit Account")).toHaveCount(0);
  await sheet.selectOption("Current Account");
  await expect(page.getByText("Banco · hoja Current Account")).toBeVisible();

  // The line sorted with a standard category goes back to «Por revisar» and gets one of the workbook's headings.
  await page.goto(`/business/${businessId}/movements?locale=es`);
  const sorted = page.getByRole("listitem").filter({ hasText: "Bank fee" });
  await sorted.locator("[data-row-for]").click(firstCompile);
  await sorted.getByRole("button", { name: /^Cambiar categoría/ }).click();
  await expect(page.getByRole("heading", { level: 1, name: /^Líneas del banco/ })).toBeVisible(firstCompile);
  const again = page.getByTestId("review-line").filter({ hasText: "Bank fee" });
  await openLine(again);
  await again.getByLabel("¿Qué es?").fill("Phone");
  await again.getByRole("group", { name: "Categorías", exact: true }).getByRole("button", { name: "Phone", exact: true }).click(firstCompile);
  await expect(page.getByTestId("review-filed")).toContainText("Phone", firstCompile);

  await page.goto(`/business/${businessId}/year?locale=es`);
  await expect(page.getByRole("region", { name: "El libro de tu contable (Excel)" }).getByRole("link", { name: "Descargar libro" })).toBeVisible(firstCompile);
});

test("an owner without a workbook adds a category of their own, renames it, and sorts a statement line into it at once", async ({ page, browserWithDiagnostics: browser }) => {
  test.setTimeout(upTo(ceiling.s120));
  const suffix = Date.now().toString();
  const year = new Date().getFullYear();
  await page.setViewportSize({ width: 390, height: 844 });
  await signIn(page, `own-category-${suffix}@example.com`);
  const businessId = await createApprovedBusiness(browser, page, `Categoria Propia ${suffix}`);
  const base = `/api/businesses/${businessId}`;
  await page.goto(`/business/${businessId}/settings/accounts?locale=es`);
  await api(page, `${base}/financial-years`, "POST", { startDate: `${year}-01-01`, endDate: `${year}-12-31` });
  await api(page, `${base}/money-accounts`, "POST", { name: "Banco principal", kind: "bank", sheetName: null, locale: "es" });

  await page.goto(`/business/${businessId}/settings/chart?locale=es`);
  await page.getByText("Añadir tu propia categoría", { exact: true }).click(firstCompile);
  await page.getByLabel("Nombre", { exact: true }).fill("Café del equipo");
  await page.getByLabel("Va dentro de", { exact: true }).selectOption("expense.office");
  await page.getByRole("button", { name: "Añadir categoría" }).click();
  await expectToast(page, "Añadida: Café del equipo.");
  // Renamed on the same page, it is offered for sorting under its new name.
  await page.getByText(/^Gastos \(\d+\)$/).click();
  await page.getByRole("button", { name: "Más acciones para Café del equipo", exact: true }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Renombrar", exact: true }).click();
  await page.getByLabel("Nuevo nombre para Café del equipo", { exact: true }).fill("Café y té");
  await page.getByRole("button", { name: "Guardar", exact: true }).click();
  await expectToast(page, "Ahora se llama Café y té.");

  await page.goto(`/business/${businessId}/movements/import?locale=es`);
  await expect(page.getByRole("heading", { level: 1, name: "Importar un extracto" })).toBeVisible(firstCompile);
  await page.locator("#statement-file").setInputFiles(statementFile([`14/03/${year},Coffee Co,-3.20`]));
  await page.getByRole("region", { name: "Comprueba lo que entendimos" }).getByRole("button", { name: "Importar 1 línea" }).click(firstCompile);
  const trayRows = page.getByTestId("review-line");
  const coffee = trayRows.filter({ hasText: "Coffee Co" });
  await openLine(coffee);
  await coffee.getByLabel("¿Qué es?").fill("Café y té");
  await coffee.getByRole("button", { name: "Café y té", exact: true }).click(firstCompile);
  await expect(page.getByTestId("review-filed")).toContainText("Café y té", firstCompile);
  await expect(trayRows).toHaveCount(0, firstCompile);
});
