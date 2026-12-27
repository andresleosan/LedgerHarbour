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

// Invented payees and amounts. The harness runs the fake statement AI (STATEMENT_READER=fake).
test("LH-081: the owner says what a line is, confirms the proposal, the rule files the next one and undo brings it back", async ({ page, browserWithDiagnostics: browser }) => {
  // Four pages and their routes compile on first use in the dev server.
  test.setTimeout(upTo(ceiling.s240, ceiling.s120));
  const suffix = Date.now().toString();
  const year = new Date().getFullYear();
  await page.setViewportSize({ width: 390, height: 844 });
  await signIn(page, `review-${suffix}@example.com`);
  const businessId = await createApprovedBusiness(browser, page, `Por Revisar ${suffix}`);
  const base = `/api/businesses/${businessId}`;

  // An open year and a bank account without the accountant's workbook: the standard categories come with the first account.
  await page.goto(`/business/${businessId}/settings/accounts?locale=es`);
  const openYear = await api<{ id: string }>(page, `${base}/financial-years`, "POST", { startDate: `${year}-01-01`, endDate: `${year}-12-31` });
  await page.reload();
  const accountsSection = page.getByRole("region", { name: "Cuentas de banco y efectivo", exact: true });
  await accountsSection.getByLabel("Nombre de la cuenta").fill("Banco principal", firstCompile);
  await accountsSection.getByRole("button", { name: "Añadir cuenta" }).click();
  await expectToast(page, "Cuenta añadida.");
  const [bank] = await api<{ id: string }[]>(page, `${base}/money-accounts?yearId=${openYear.id}`, "GET", undefined);
  await api(page, `${base}/statement-imports`, "POST", { accountId: bank.id, csv: `Date,Description,Amount\n${year}-03-14,TPV 4471 COMISION MANTENIMIENTO,-7.50\n${year}-03-15,Coffee Co,-3.20\n` });

  await page.goto(`/business/${businessId}/movements/review?locale=es`);
  const list = page.getByRole("region", { name: "Líneas por revisar (2)" });
  await expect(list.getByRole("listitem")).toHaveCount(2, firstCompile);
  await expectNoHorizontalOverflow(page);
  await page.setViewportSize({ width: 390, height: 844 });

  // The owner says what it is; the AI proposes; nothing is filed until Confirmar.
  const fee = list.getByRole("listitem").filter({ hasText: "TPV 4471 COMISION MANTENIMIENTO" });
  await expect(page.getByLabel("¿Qué es?")).toHaveCount(0);
  await fee.getByRole("button", { name: /^Elegir/ }).click();
  await fee.getByLabel("¿Qué es?").fill("comisiones");
  await fee.getByRole("button", { name: /^Proponer dónde va/ }).click();
  await expect(fee.getByTestId("review-proposal")).toContainText("Comisiones y gastos del banco", firstCompile);
  // The rule it would keep is shown before Confirmar.
  await expect(fee).toContainText("Al confirmar se guarda una regla: las próximas que contengan «MANTENIMIENTO» irán a Comisiones y gastos del banco.");
  await expect(list.getByRole("listitem")).toHaveCount(2);
  await fee.getByRole("button", { name: /^Confirmar/ }).click();
  // The line stays where it was with the way back; undoing it takes back the rule too, and the line waits again.
  const filedNow = page.getByTestId("review-filed").filter({ hasText: "TPV 4471 COMISION MANTENIMIENTO" });
  await expect(filedNow).toContainText("Comisiones y gastos del banco", firstCompile);
  const ruleStates = async () => (await api<{ isActive: boolean }[]>(page, `${base}/bank/rules`, "GET", undefined)).map((rule) => rule.isActive);
  await expect.poll(ruleStates).toEqual([true]);
  await filedNow.getByRole("button", { name: /^Deshacer/ }).click();
  await expectToast(page, "De vuelta en Por revisar.");
  await expect(filedNow).toHaveCount(0);
  await expect(page.getByRole("region", { name: "Líneas por revisar (2)" })).toBeVisible();
  expect(await ruleStates()).toEqual([false]);
  // Said again, it is filed again and keeps its rule.
  await fee.getByRole("button", { name: /^Elegir/ }).click();
  await fee.getByLabel("¿Qué es?").fill("comisiones");
  await fee.getByRole("button", { name: /^Proponer dónde va/ }).click();
  await fee.getByTestId("review-proposal").getByRole("button", { name: /^Confirmar/ }).click();
  await expect(filedNow).toBeVisible(firstCompile);
  await expect(page.getByText("Las próximas que contengan «MANTENIMIENTO» irán a Comisiones y gastos del banco.")).toBeVisible(firstCompile);
  await expect(page.getByRole("region", { name: "Líneas por revisar (1)" }).getByTestId("review-line")).toHaveCount(1);

  // The next equal line is filed by the rule, marked so, and undo brings it back.
  await api(page, `${base}/statement-imports`, "POST", { accountId: bank.id, csv: `Date,Description,Amount\n${year}-04-14,TPV 9120 COMISION MANTENIMIENTO,-7.50\n` });
  await page.reload();
  const byRule = page.getByRole("region", { name: "Colocadas solas" });
  await byRule.getByText("Colocadas solas (1)").click(firstCompile);
  const filed = byRule.getByRole("listitem").filter({ hasText: "TPV 9120 COMISION MANTENIMIENTO" });
  await expect(filed).toContainText("Comisiones y gastos del banco, por tu regla «MANTENIMIENTO»");
  await expectNoHorizontalOverflow(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await filed.getByRole("button", { name: /^Deshacer/ }).click();
  await expectToast(page, "De vuelta en Por revisar.");
  await expect(page.getByRole("region", { name: "Líneas por revisar (2)" }).getByRole("listitem")).toHaveCount(2, firstCompile);

  // By hand, without the AI: money the owner took out.
  const coffee = page.getByRole("region", { name: "Líneas por revisar (2)" }).getByRole("listitem").filter({ hasText: "Coffee Co" });
  await coffee.getByRole("button", { name: /^(Elegir|Otra cosa)/ }).click();
  await coffee.getByRole("button", { name: /^Es personal/ }).click();
  await expect(page.getByTestId("review-filed").filter({ hasText: "Coffee Co" })).toContainText("Dinero que sacas para ti", firstCompile);
  await expect(page.getByRole("region", { name: "Líneas por revisar (1)" }).getByTestId("review-line")).toHaveCount(1, firstCompile);
});

test("LH-081: a bank line marked as a transfer to the till adds the till's side, and undoing it from either page brings the line back", async ({ page, browserWithDiagnostics: browser }) => {
  test.setTimeout(upTo(ceiling.s240, ceiling.s120));
  const suffix = Date.now().toString();
  const year = new Date().getFullYear();
  await page.setViewportSize({ width: 390, height: 844 });
  await signIn(page, `review-transfer-${suffix}@example.com`);
  const businessId = await createApprovedBusiness(browser, page, `Traspasos ${suffix}`);
  const base = `/api/businesses/${businessId}`;

  await page.goto(`/business/${businessId}/settings/accounts?locale=es`);
  const openYear = await api<{ id: string }>(page, `${base}/financial-years`, "POST", { startDate: `${year}-01-01`, endDate: `${year}-12-31` });
  await page.reload();
  const accountsSection = page.getByRole("region", { name: "Cuentas de banco y efectivo", exact: true });
  await accountsSection.getByLabel("Nombre de la cuenta").fill("Banco principal", firstCompile);
  await accountsSection.getByRole("button", { name: "Añadir cuenta" }).click();
  await expectToast(page, "Cuenta añadida.");
  await api(page, `${base}/money-accounts`, "POST", { name: "Caja", kind: "cash" });
  const accounts = await api<{ id: string; name: string }[]>(page, `${base}/money-accounts?yearId=${openYear.id}`, "GET", undefined);
  const bank = accounts.find((account) => account.name === "Banco principal")!;
  await api(page, `${base}/statement-imports`, "POST", { accountId: bank.id, csv: `Date,Description,Amount\n${year}-05-02,TRASPASO A CAJA,-50.00\n` });

  // By hand: a transfer to the till, with the category both sides take.
  await page.goto(`/business/${businessId}/movements/review?locale=es`);
  const line = page.getByRole("region", { name: "Líneas por revisar (1)" }).getByRole("listitem").filter({ hasText: "TRASPASO A CAJA" });
  await expect(line).toBeVisible(firstCompile);
  const fileAsTransfer = async () => {
    await line.getByRole("button", { name: /^(Elegir|Otra cosa)/ }).click();
    await line.getByRole("button", { name: /^Es un traspaso/ }).click();
    // With something missing the button says what, instead of being off.
    await line.getByRole("button", { name: /^Guardar como traspaso/ }).click();
    await expect(line.getByLabel("¿A qué cuenta?")).toHaveAttribute("aria-invalid", "true");
    await line.getByLabel("¿A qué cuenta?").selectOption({ label: "Caja" });
    await line.getByLabel("Categoría del traspaso").selectOption({ label: "Comisiones y gastos del banco" });
    await line.getByRole("button", { name: /^Guardar como traspaso/ }).click();
    await expectToast(page, "Colocada.");
  };
  await fileAsTransfer();
  await expect(page.getByText("Colocada como traspaso con Caja.")).toBeVisible(firstCompile);
  await expect(page.getByRole("region", { name: "Líneas por revisar (0)" })).toBeVisible();
  await expectNoHorizontalOverflow(page);
  await page.setViewportSize({ width: 390, height: 844 });

  // Undo from the notice: the line waits again.
  await page.getByRole("button", { name: "Deshacer el traspaso" }).click();
  await expectToast(page, "Traspaso deshecho: la línea vuelve a Por revisar.");
  await expect(line).toBeVisible(firstCompile);

  // Filed again, Movements shows both sides with undo only, and undoing there removes the till's side.
  await fileAsTransfer();
  await page.goto(`/business/${businessId}/movements?locale=es`);
  const rows = page.getByRole("listitem").filter({ hasText: "TRASPASO A CAJA" });
  await expect(rows).toHaveCount(2, firstCompile);
  for (const row of await rows.all()) {
    await row.locator("[data-row-for]").click();
    await expect(row.getByRole("button", { name: /^Deshacer el traspaso/ })).toBeVisible();
    await expect(row.getByRole("button", { name: /^(Eliminar|Cambiar categoría)/ })).toHaveCount(0);
  }
  await expectNoHorizontalOverflow(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await rows.last().getByRole("button", { name: /^Deshacer el traspaso/ }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Deshacer el traspaso" }).click();
  await expectToast(page, "Traspaso deshecho.");
  await expect(rows).toHaveCount(1, firstCompile);
  await rows.first().locator("[data-row-for]").click();
  await expect(rows.first().getByRole("link", { name: /^Ponle una categoría/ })).toBeVisible();
});

test("«Confirmar N seguras» takes only the answers something backs and names each line; the doubtful row stays", async ({ page, browserWithDiagnostics: browser }) => {
  test.setTimeout(upTo(ceiling.s240, ceiling.s120));
  const suffix = Date.now().toString();
  const year = new Date().getFullYear();
  await page.setViewportSize({ width: 390, height: 844 });
  await signIn(page, `review-sure-${suffix}@example.com`);
  const businessId = await createApprovedBusiness(browser, page, `Seguras ${suffix}`);
  const base = `/api/businesses/${businessId}`;
  await page.goto(`/business/${businessId}/settings/accounts?locale=es`);
  await api(page, `${base}/financial-years`, "POST", { startDate: `${year}-01-01`, endDate: `${year}-12-31` });
  const bank = await api<{ id: string }>(page, `${base}/money-accounts`, "POST", { name: "Banco principal", kind: "bank", sheetName: null, locale: "es" });
  const headings = await api<{ id: string; displayName: string }[]>(page, `${base}/headings`, "GET", undefined);
  const fees = headings.find((heading) => heading.displayName === "Comisiones y gastos del banco")!;
  // Two descriptions the owner gave a category before, and one nobody has seen.
  for (const narrative of ["Quay Cafe", "Harbour Fuel"]) await api(page, `${base}/movements`, "POST", { accountId: bank.id, date: `${year}-01-05`, narrative, headingId: fees.id, amount: "-3.00" });
  await api(page, `${base}/statement-imports`, "POST", { accountId: bank.id, csv: `Date,Description,Amount\n${year}-03-14,Quay Cafe,-7.50\n${year}-03-15,Harbour Fuel,-41.20\n${year}-03-16,Nobody Knows,-9.00\n` });

  await page.goto(`/business/${businessId}/movements/review?locale=es`);
  const rows = page.getByTestId("review-line");
  await expect(rows).toHaveCount(3, firstCompile);
  await page.getByRole("button", { name: "Confirmar 2 seguras" }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toContainText("¿Confirmar 2 líneas?");
  await expect(dialog.getByRole("listitem")).toHaveCount(2);
  await expect(dialog).toContainText("Quay Cafe");
  await expect(dialog).toContainText("Harbour Fuel");
  await expect(dialog).not.toContainText("Nobody Knows");
  await dialog.getByRole("button", { name: "Confirmar 2 seguras" }).click();
  const notice = page.getByRole("status").filter({ hasText: "2 confirmadas" });
  await expect(notice).toBeVisible(firstCompile);
  await expect(rows).toHaveCount(1);
  // «Deshacer» brings the two back with their answers, and they can be confirmed again.
  await notice.getByRole("button", { name: /^Deshacer/ }).click();
  await expect(rows).toHaveCount(3, firstCompile);
  await page.getByRole("button", { name: "Confirmar 2 seguras" }).click();
  await dialog.getByRole("button", { name: "Confirmar 2 seguras" }).click();
  await expect(rows).toHaveCount(1, firstCompile);
  // With no proposal the whole row opens the choice, and there is nothing to confirm in it.
  await expect(rows.getByRole("button")).toHaveCount(1);
  await rows.getByRole("button", { name: /^Elegir/ }).click();
  await expect(rows.getByLabel("¿Qué es?")).toBeVisible();

  // Filed, it stays a while; with the keyboard on «Deshacer» it does not leave, and once nobody is on it, it does.
  await page.clock.install();
  await rows.getByLabel("¿Qué es?").fill("Comisiones");
  await rows.getByRole("button", { name: fees.displayName, exact: true }).click();
  const filed = page.getByTestId("review-filed");
  await filed.getByRole("button", { name: /^Deshacer/ }).focus(firstCompile);
  await page.clock.runFor(60_000);
  await expect(filed).toHaveCount(1);
  await filed.getByRole("button", { name: /^Deshacer/ }).blur();
  await page.clock.runFor(11_000);
  await expect(filed).toHaveCount(0);
});

test("undoing a tap never brings back a rule the owner had taken away", async ({ page, browserWithDiagnostics: browser }) => {
  test.setTimeout(upTo(ceiling.s240, ceiling.s120));
  const suffix = Date.now().toString();
  const year = new Date().getFullYear();
  await signIn(page, `review-rule-${suffix}@example.com`);
  const businessId = await createApprovedBusiness(browser, page, `Reglas ${suffix}`);
  const base = `/api/businesses/${businessId}`;
  await page.goto(`/business/${businessId}/settings/accounts?locale=es`);
  await api(page, `${base}/financial-years`, "POST", { startDate: `${year}-01-01`, endDate: `${year}-12-31` });
  const bank = await api<{ id: string }>(page, `${base}/money-accounts`, "POST", { name: "Banco principal", kind: "bank", sheetName: null, locale: "es" });
  await api(page, `${base}/statement-imports`, "POST", { accountId: bank.id, csv: `Date,Description,Amount\n${year}-03-14,Nobody Knows,-7.50\n${year}-03-15,Somebody Else,-41.20\n` });
  await page.goto(`/business/${businessId}/movements/review?locale=es`);
  const rows = page.getByTestId("review-line");
  await expect(rows).toHaveCount(2, firstCompile);
  const file = async (narrative: string) => {
    const row = rows.filter({ hasText: narrative });
    await row.getByRole("button", { name: /^Elegir/ }).click();
    await row.getByLabel("¿Qué es?").fill("Comisiones");
    await row.getByRole("button", { name: "Comisiones y gastos del banco", exact: true }).click(firstCompile);
    await expect(page.getByTestId("review-filed").filter({ hasText: narrative })).toBeVisible(firstCompile);
  };
  const rules = async () => Object.fromEntries((await api<{ descriptionContains: string; isActive: boolean }[]>(page, `${base}/bank/rules`, "GET", undefined)).map((rule) => [rule.descriptionContains.toUpperCase(), rule.isActive]));

  await file("Nobody Knows");
  await expect.poll(rules).toEqual({ "NOBODY KNOWS": true });
  await page.getByRole("button", { name: "Quitar la regla" }).click();
  await expectToast(page, "Regla quitada.");
  await file("Somebody Else");
  await expect.poll(rules).toEqual({ "NOBODY KNOWS": false, "SOMEBODY ELSE": true });
  await page.getByTestId("review-filed").filter({ hasText: "Somebody Else" }).getByRole("button", { name: /^Deshacer/ }).click();
  await expect(rows.filter({ hasText: "Somebody Else" })).toBeVisible(firstCompile);
  expect(await rules()).toEqual({ "NOBODY KNOWS": false, "SOMEBODY ELSE": false });
});

test("several equal lines answered together that fail half-way: what was filed can be undone, and the rest says why", async ({ page, diagnostics, browserWithDiagnostics: browser }) => {
  test.setTimeout(upTo(ceiling.s240, ceiling.s120));
  const suffix = Date.now().toString();
  const year = new Date().getFullYear();
  await signIn(page, `review-half-${suffix}@example.com`);
  const businessId = await createApprovedBusiness(browser, page, `Medias ${suffix}`);
  const base = `/api/businesses/${businessId}`;
  await page.goto(`/business/${businessId}/settings/accounts?locale=es`);
  await api(page, `${base}/financial-years`, "POST", { startDate: `${year}-01-01`, endDate: `${year}-12-31` });
  const bank = await api<{ id: string }>(page, `${base}/money-accounts`, "POST", { name: "Banco principal", kind: "bank", sheetName: null, locale: "es" });
  await api(page, `${base}/statement-imports`, "POST", { accountId: bank.id, csv: `Date,Description,Amount\n${year}-03-14,Nobody Knows,-7.50\n${year}-03-15,Nobody Knows,-8.50\n${year}-03-16,Nobody Knows,-9.50\n` });
  let answers = 0;
  diagnostics.allowConsoleError(/ERR_CONNECTION_RESET/, 1);
  await page.route((url) => /\/review\/[^/]+$/.test(url.pathname) && !url.pathname.endsWith("/ask"), async (route) => {
    if (route.request().method() !== "POST") { await route.fallback(); return; }
    answers += 1;
    if (answers === 2) await route.abort("connectionreset"); else await route.continue();
  });
  await page.goto(`/business/${businessId}/movements/review?locale=es`);
  const row = page.getByTestId("review-line");
  await expect(row).toHaveCount(1, firstCompile);
  await row.getByRole("button", { name: /^Elegir/ }).click();
  await row.getByRole("button", { name: /^Es personal/ }).click();
  const filed = page.getByTestId("review-filed");
  await expect(filed).toContainText("Dinero que sacas para ti", firstCompile);
  await expect(row.getByRole("alert")).toBeVisible();
  await filed.getByRole("button", { name: /^Deshacer/ }).click();
  await expect(filed).toHaveCount(0);
  const waiting = async () => (await api<{ total: number }>(page, `${base}/review`, "GET", undefined)).total;
  expect(await waiting()).toBe(3);
});

test("GST and a loan received are in the list of choices, one tap and one name away", async ({ page, browserWithDiagnostics: browser }) => {
  const suffix = Date.now().toString();
  const year = new Date().getFullYear();
  await page.setViewportSize({ width: 390, height: 844 });
  await signIn(page, `review-gst-${suffix}@example.com`);
  const businessId = await createApprovedBusiness(browser, page, `GST y préstamo ${suffix}`);
  const base = `/api/businesses/${businessId}`;
  await page.goto(`/business/${businessId}/movements/review?locale=es`);
  await api(page, `${base}/financial-years`, "POST", { startDate: `${year}-01-01`, endDate: `${year}-12-31` });
  const bank = await api<{ id: string }>(page, `${base}/money-accounts`, "POST", { name: "Banco", kind: "bank", locale: "es" });
  await api(page, `${base}/profile`, "PUT", { answers: [["legal_form", "sole_trader"], ["gst_registered", "true"], ["gst_scheme", "invoice"], ["gst_frequency", "quarterly"]].map(([key, value]) => ({ key, value, effectiveFrom: `${year}-01-01` })) });
  await api(page, `${base}/statement-imports`, "POST", { accountId: bank.id, csv: `Date,Description,Amount\n${year}-03-14,REVENUE JERSEY GST,-100.00\n${year}-03-15,PAGO 7781,-40.00\n${year}-03-16,HARBOUR FINANCE,5000.00\n` });
  await page.reload();
  const row = (text: string) => page.getByTestId("review-line").filter({ hasText: text });

  // What the line plainly says is proposed: one tap.
  await expect(row("REVENUE JERSEY GST").getByTestId("review-answer")).toContainText("Pago o devolución de GST", firstCompile);
  await row("REVENUE JERSEY GST").getByRole("button", { name: /^Confirmar/ }).click();
  await expect(page.getByTestId("review-filed").filter({ hasText: "REVENUE JERSEY GST" })).toContainText("Pago o devolución de GST");

  // Anything else has it in the list only, never as a button of its own.
  await row("PAGO 7781").getByRole("button", { name: /^(Elegir|Otra cosa)/ }).click();
  await expect(row("PAGO 7781").getByRole("button", { name: "Pago o devolución de GST" })).toHaveCount(0);
  await row("PAGO 7781").getByRole("button", { name: /^Ver todas las categorías/ }).click();
  await expect(row("PAGO 7781").getByRole("button", { name: "Préstamo recibido" })).toHaveCount(0);
  await row("PAGO 7781").getByRole("button", { name: "Pago o devolución de GST" }).click();
  const filed = page.getByTestId("review-filed").filter({ hasText: "PAGO 7781" });
  await filed.getByRole("button", { name: /^Deshacer/ }).click();
  await expect(row("PAGO 7781")).toBeVisible();

  await row("HARBOUR FINANCE").getByRole("button", { name: /^(Elegir|Otra cosa)/ }).click();
  await row("HARBOUR FINANCE").getByLabel("¿Qué es?").fill("prestamo");
  await row("HARBOUR FINANCE").getByRole("button", { name: "Préstamo recibido" }).click();
  await expect(row("HARBOUR FINANCE").getByLabel("¿Quién lo presta?")).toHaveValue("HARBOUR FINANCE");
  await expectNoHorizontalOverflow(page);
  await row("HARBOUR FINANCE").getByRole("button", { name: /^Guardar como préstamo/ }).click();
  await expect(page.getByTestId("review-filed").filter({ hasText: "HARBOUR FINANCE" })).toContainText("Préstamo recibido");
  expect(await api<{ lender: string; outstandingPence: number }[]>(page, `${base}/bank/loans`, "GET", undefined)).toMatchObject([{ lender: "HARBOUR FINANCE", outstandingPence: 500_000 }]);

  await page.goto(`/business/${businessId}/movements?locale=es`);
  await expect(page.getByRole("button", { name: /HARBOUR FINANCE.*Préstamo recibido/ })).toBeVisible(firstCompile);
});

test("a customer who paid too much: the row is about what is left, and only offers what can take it", async ({ page, browserWithDiagnostics: browser }) => {
  const suffix = Date.now().toString();
  const year = new Date().getFullYear();
  await page.setViewportSize({ width: 390, height: 844 });
  await signIn(page, `review-rest-${suffix}@example.com`);
  const businessId = await createApprovedBusiness(browser, page, `Paga de más ${suffix}`);
  const base = `/api/businesses/${businessId}`;
  await page.goto(`/business/${businessId}/movements/review?locale=es`);
  await api(page, `${base}/financial-years`, "POST", { startDate: `${year}-01-01`, endDate: `${year}-12-31` });
  const bank = await api<{ id: string }>(page, `${base}/money-accounts`, "POST", { name: "Banco", kind: "bank", locale: "es" });
  const sale = await api<{ id: string }>(page, `${base}/sales/invoices`, "POST", { customerName: "Harbour Cafe", issueDate: `${year}-03-10`, lines: [{ description: "Work", quantity: "1", netPence: 5_000, gstTreatment: "standard" }] });
  await api(page, `${base}/statement-imports`, "POST", { accountId: bank.id, csv: `Date,Description,Amount\n${year}-03-14,HARBOUR CAFE,75.00\n` });
  const { lines: [line] } = await api<{ lines: { movementId: string }[] }>(page, `${base}/review`, "GET", undefined);
  await api(page, `${base}/bank/allocations`, "POST", { movementId: line.movementId, parts: [{ source: "sales_invoice", itemId: sale.id, amountPence: 5_000 }] });
  await page.reload();
  const row = page.getByTestId("review-line").filter({ hasText: "HARBOUR CAFE" });
  await expect(row.getByTestId("review-rest")).toHaveText("falta este resto de £75.00", firstCompile);
  await expect(row).toContainText("£25.00");
  await expectNoHorizontalOverflow(page);
  await row.getByRole("button", { name: /^(Elegir|Otra cosa)/ }).click();
  await expect(row.getByRole("button", { name: /^Es dinero mío/ })).toHaveCount(0);
  await row.getByRole("button", { name: /^Ver todas las categorías/ }).click();
  await expect(row.getByRole("button", { name: "Préstamo recibido" })).toHaveCount(0);
  await row.getByRole("group", { name: /categor/i }).getByRole("button").first().click();
  await expect(page.getByTestId("review-filed")).toContainText("£25.00");
});
