import type { Page } from "@playwright/test";

import { expect, test } from "../fixtures";
import { browserApiRequest } from "../helpers/browser-api";
import { createApprovedBusiness } from "../helpers/business";
import { shot } from "../capture/capture-helpers";
import { signIn } from "../helpers/session";

const firstCompile = { timeout: 90_000 };

async function api<T>(page: Page, url: string, method: string, data?: unknown): Promise<T> {
  const response = await browserApiRequest(page, url, { method, data });
  expect(response.status, response.body).toBeLessThan(300);
  return JSON.parse(response.body) as T;
}

// Invented people and amounts. The pay run goes into the books first and the bank's statement comes after it.
test("the bank pays a run that is in the books: its staff, its tax and its contributions, and the run is not added twice", async ({ page, browserWithDiagnostics: browser, diagnostics }) => {
  test.setTimeout(300_000);
  // Cancelling the run is refused while its tax is paid.
  diagnostics.allowConsoleError(/status of 409/, 2);
  const suffix = Date.now().toString();
  const year = new Date().getFullYear();
  await page.setViewportSize({ width: 390, height: 844 });
  await signIn(page, `payroll-bank-${suffix}@example.com`);
  const businessId = await createApprovedBusiness(browser, page, `Nómina y banco ${suffix}`);
  const base = `/api/businesses/${businessId}`;
  await page.goto(`/business/${businessId}/movements/review?locale=es`);
  await api(page, `${base}/financial-years`, "POST", { startDate: `${year}-01-01`, endDate: `${year}-12-31` });
  const bank = await api<{ id: string }>(page, `${base}/money-accounts`, "POST", { name: "Banco", kind: "bank", locale: "es" });
  await api(page, `${base}/profile`, "PUT", { answers: [["legal_form", "sole_trader"], ["employer", "true"]].map(([key, value]) => ({ key, value, effectiveFrom: `${year}-01-01` })) });
  const people: string[] = [];
  for (const [fullName, monthlySalary] of [["Marta Example", "900.00"], ["John Example", "700.00"]]) people.push((await api<{ id: string }>(page, `${base}/payroll/employees`, "POST", { fullName, payBasis: "salary", monthlySalary })).id);
  const month = { period: `${year}-03`, runDate: `${year}-03-20`, lines: people.map((employeeId) => ({ employeeId })) };
  const run = await api<{ id: string; itisPence: number; primaryPence: number; secondaryPence: number; lines: Array<{ netPence: number }> }>(page, `${base}/payroll/runs`, "POST", month);
  await api(page, `${base}/payroll/runs/${run.id}/post`, "POST", {});
  // Not paid yet, the year end calls each payment what it is.
  await page.goto(`/business/${businessId}/year-end?locale=es`);
  for (const what of ["Pago", "Impuesto", "Seguridad social"]) await expect(page.getByText(`${what} de la nómina de marzo de ${year}`).first()).toBeAttached(firstCompile);
  await expect(page.getByText(/ITIS \d|Contributions \d|Pay run \d/)).toHaveCount(0);
  await page.goto(`/business/${businessId}/movements/review?locale=es`);
  const out = (pence: number) => `-${(pence / 100).toFixed(2)}`;
  await api(page, `${base}/statement-imports`, "POST", { accountId: bank.id, csv: ["Date,Description,Amount",
    ...run.lines.map((line, index) => `${year}-03-22,WAGES ${["M EXAMPLE", "J EXAMPLE"][index]},${out(line.netPence)}`),
    `${year}-04-10,REVENUE JERSEY ITIS,${out(run.itisPence)}`, `${year}-04-11,PAGO 9912,${out(run.primaryPence + run.secondaryPence - 1)}`].join("\n") });

  await page.reload();
  const row = (text: string) => page.getByTestId("review-line").filter({ hasText: text });
  const filed = (text: string) => page.getByTestId("review-filed").filter({ hasText: text });
  for (const [text, answer] of [["WAGES M EXAMPLE", `Pago de la nómina de marzo de ${year}`], ["REVENUE JERSEY ITIS", `Impuesto de la nómina de marzo de ${year}`]]) {
    await expect(row(text).getByTestId("review-answer")).toContainText(answer, firstCompile);
    await row(text).getByRole("button", { name: /^Confirmar/ }).click();
    await expect(filed(text)).toContainText(answer);
  }
  // A tap by mistake goes back.
  await filed("WAGES M EXAMPLE").getByRole("button", { name: /^Deshacer/ }).click();
  await row("WAGES M EXAMPLE").getByRole("button", { name: /^Confirmar/ }).click();
  // What nothing says what it is: found by the owner's own word for it.
  await row("PAGO 9912").getByRole("button", { name: /^Elegir/ }).click();
  await row("PAGO 9912").getByLabel("¿Qué es?").fill("cotizaciones");
  await row("PAGO 9912").getByRole("button", { name: `Seguridad social de la nómina de marzo de ${year}` }).click();
  await expect(filed("PAGO 9912")).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);

  await page.goto(`/business/${businessId}/movements?locale=es`);
  await expect(page.getByRole("button", { name: /WAGES M EXAMPLE.*Pago de nómina/ })).toBeVisible(firstCompile);
  await expect(page.getByRole("button", { name: /PAGO 9912.*Seguridad social de la nómina/ })).toBeVisible();

  // Cancelling says where the payment is undone, and there it can be.
  await page.goto(`/business/${businessId}/payroll?locale=es`);
  await page.getByText("En tus libros", { exact: true }).click(firstCompile);
  const cancel = async () => { await page.getByRole("button", { name: "Cancelar esta nómina" }).first().click(); await page.getByRole("dialog").getByRole("button", { name: "Cancelar esta nómina" }).click(); };
  await cancel();
  await expect(page.getByText(/Deshaz ese pago primero en Movimientos/)).toBeVisible();
  await page.goto(`/business/${businessId}/movements?locale=es`);
  await page.getByRole("button", { name: /PAGO 9912/ }).click(firstCompile);
  await page.getByRole("button", { name: /^Cambiar categoría/ }).click();
  await expect(row("PAGO 9912")).toBeVisible(firstCompile);

  // Exactly what the run owes, put under a category: it is asked about first, and the owner may go on.
  await api(page, `${base}/statement-imports`, "POST", { accountId: bank.id, csv: `Date,Description,Amount\n${year}-04-12,PAGO 7734,${out(run.primaryPence + run.secondaryPence)}\n` });
  await page.reload();
  const asWages = async () => {
    await row("PAGO 7734").getByRole("button", { name: /^(Elegir|Otra cosa)/ }).click(firstCompile);
    await row("PAGO 7734").getByLabel("¿Qué es?").fill("sueldos");
    await row("PAGO 7734").getByRole("button", { name: /^Sueldos, salarios/ }).click();
    await expect(page.getByRole("dialog")).toContainText(`Seguridad social de la nómina de marzo de ${year}`);
  };
  await asWages();
  await shot(page, "sueldos-dos-veces-390");
  await page.getByRole("dialog").getByRole("button", { name: "Volver" }).click();
  await expect(row("PAGO 7734")).toBeVisible();
  await expect(filed("PAGO 7734")).toHaveCount(0);
  await row("PAGO 7734").getByRole("button", { name: /^Otra cosa|^Cerrar|^Elegir/ }).first().click();
  await asWages();
  await page.getByRole("dialog").getByRole("button", { name: "Guardarlo así" }).click();
  await expect(filed("PAGO 7734")).toContainText("Sueldos, salarios");

  // The same month calculated and added again is asked about once.
  await api(page, `${base}/payroll/runs`, "POST", month);
  await page.goto(`/business/${businessId}/payroll?locale=es`);
  await page.getByRole("button", { name: "Añadir a mis libros" }).first().click(firstCompile);
  await page.getByRole("dialog").getByRole("button", { name: "Añadir a mis libros" }).click();
  await expect(page.getByText("Ya hay una nómina de ese mes en tus libros")).toBeVisible();
  await expect(page.getByRole("button", { name: "No, es otro pago" })).toBeVisible();
  // One answer to give: the button that asked is gone.
  await expect(page.getByRole("button", { name: "Añadir a mis libros" })).toHaveCount(0);
  await shot(page, "nomina-repetida-390");
  await page.getByRole("button", { name: "Sí, sustituirla" }).click();
  await expect(page.getByText("Cancelada", { exact: true })).toBeVisible();
  const { runs } = await api<{ runs: Array<{ id: string; status: string }> }>(page, `${base}/payroll/runs`, "GET");
  expect(runs.map((one) => [one.id === run.id, one.status])).toEqual([[true, "posted"], [false, "void"]]);
  await expect(page.getByText(/^(En tus libros|Cancelada)$/)).toHaveText(["En tus libros", "Cancelada"]);

  // Nor does the summary of another payroll add that month again without asking.
  await page.getByText("¿Ya haces la nómina en otro sitio?").click();
  const summary = page.getByRole("form", { name: "¿Ya haces la nómina en otro sitio?" });
  await summary.getByLabel("Mes").fill(`${year}-03`);
  await summary.getByLabel(/^Fecha/).fill(`${year}-03-31`);
  await summary.locator("textarea").fill("employee,gross,itis,primary,secondary,net\nMarta Example,950.00,352.00,50.00,60.00,548.00");
  await summary.getByRole("button").last().click();
  await expect(summary).toContainText("Ya hay una nómina de ese mes");
  await shot(page, "resumen-repetido-390");
  await page.setViewportSize({ width: 1280, height: 800 });
  await shot(page, "resumen-repetido-1280");
  await summary.getByRole("button", { name: "Sí, sustituirla" }).click();
  await expect.poll(async () => (await api<{ runs: Array<{ id: string; status: string; source: string }> }>(page, `${base}/payroll/runs`, "GET")).runs.map((one) => [one.id === run.id, one.status, one.source])).toEqual([[true, "posted", "imported"], [false, "void", "calculated"]]);

  // Two runs of the month: what is like both of them takes the place of the two; what may be of one is said by the owner.
  const second = await api<{ id: string; itisPence: number; netPence: number }>(page, `${base}/payroll/runs`, "POST", month);
  await api(page, `${base}/payroll/runs/${second.id}/post`, "POST", { replaces: null });
  const add = async (marta: string, john: string) => {
    await summary.locator("textarea").fill(`employee,gross,itis,primary,secondary,net\n${marta}\n${john}`);
    await summary.getByRole("button", { name: "Añadir el resumen" }).click();
    await expect(summary).toContainText("Ya hay 2 nóminas de ese mes");
  };
  const look = async (name: string) => {
    for (const width of [1280, 390]) {
      await page.setViewportSize({ width, height: 844 });
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
      await shot(page, `${name}-${width}`);
    }
  };
  await add("Marta Example,800.00,300.00,50.00,60.00,450.00", "John Example,700.00,300.00,40.00,50.00,360.00");
  await expect(summary.getByRole("button", { name: /^Solo la del/ })).toHaveCount(2);
  await look("resumen-dudoso");
  await add("Marta Example,1850.00,500.00,110.00,120.00,1240.00", "John Example,700.00,204.00,40.00,50.00,456.00");
  await expect(summary.getByRole("button", { name: /^Solo la del/ })).toHaveCount(0);
  await look("resumen-de-todas");
  await summary.getByRole("button", { name: "Sustituir las 2" }).click();
  const posted = async () => (await api<{ runs: Array<{ id: string; status: string; grossPence: number }> }>(page, `${base}/payroll/runs`, "GET")).runs.filter((one) => one.status === "posted").map((one) => [one.id === run.id, one.grossPence]);
  await expect.poll(posted).toEqual([[true, 255_000]]);
});
