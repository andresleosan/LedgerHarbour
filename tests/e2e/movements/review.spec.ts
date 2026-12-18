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

  // Movements shows the tab with its count; the tab opens «Por revisar».
  await page.goto(`/business/${businessId}/movements?locale=es`);
  const tab = page.getByRole("navigation", { name: "Vistas de movimientos" }).getByRole("link", { name: "Por revisar (2)" });
  await expect(tab).toBeVisible(firstCompile);
  await tab.click();
  await expect(page).toHaveURL(new RegExp(`/business/${businessId}/movements/review`), firstCompile);
  const list = page.getByRole("region", { name: "Por revisar (2)" });
  await expect(list.getByRole("listitem")).toHaveCount(2, firstCompile);
  await expectNoHorizontalOverflow(page);
  await page.setViewportSize({ width: 390, height: 844 });

  // The owner says what it is; the AI proposes; nothing is filed until Confirmar.
  const fee = list.getByRole("listitem").filter({ hasText: "TPV 4471 COMISION MANTENIMIENTO" });
  await fee.getByLabel("¿Qué es?").fill("comisiones");
  await fee.getByRole("button", { name: /^Proponer dónde va/ }).click();
  await expect(fee).toContainText("Propuesta", firstCompile);
  await expect(fee).toContainText("Categoría: Comisiones y gastos del banco");
  // The rule it would keep is shown before Confirmar.
  await expect(fee).toContainText("Al confirmar se guarda una regla: las próximas que contengan «MANTENIMIENTO» irán a Comisiones y gastos del banco.");
  await expect(list.getByRole("listitem")).toHaveCount(2);
  await fee.getByRole("button", { name: /^Confirmar/ }).click();
  await expectToast(page, "Colocada.");
  await expect(page.getByText("Las próximas que contengan «MANTENIMIENTO» irán a Comisiones y gastos del banco.")).toBeVisible(firstCompile);
  await expect(page.getByRole("region", { name: "Por revisar (1)" }).getByRole("listitem")).toHaveCount(1);

  // The next equal line is filed by the rule, marked so, and undo brings it back.
  await api(page, `${base}/statement-imports`, "POST", { accountId: bank.id, csv: `Date,Description,Amount\n${year}-04-14,TPV 9120 COMISION MANTENIMIENTO,-7.50\n` });
  await page.reload();
  const byRule = page.getByRole("region", { name: "Colocadas por una regla" });
  const filed = byRule.getByRole("listitem").filter({ hasText: "TPV 9120 COMISION MANTENIMIENTO" });
  await expect(filed).toContainText("por regla «MANTENIMIENTO» → Comisiones y gastos del banco", firstCompile);
  await expectNoHorizontalOverflow(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await filed.getByRole("button", { name: /^Deshacer/ }).click();
  await expectToast(page, "De vuelta en Por revisar.");
  await expect(page.getByRole("region", { name: "Por revisar (2)" }).getByRole("listitem")).toHaveCount(2, firstCompile);

  // By hand, without the AI: money the owner took out.
  const coffee = page.getByRole("region", { name: "Por revisar (2)" }).getByRole("listitem").filter({ hasText: "Coffee Co" });
  await coffee.getByText("O elige a mano").click();
  await coffee.getByRole("button", { name: /^Es dinero que saqué para mí/ }).click();
  await expectToast(page, "Colocada.");
  await expect(page.getByRole("region", { name: "Por revisar (1)" }).getByRole("listitem")).toHaveCount(1, firstCompile);
});
