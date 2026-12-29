import type { Page } from "@playwright/test";

import { DESKTOP, PHONE, api, expectNoOverflow, expectTargets, firstCompile, setUpBooks, shot } from "../capture/capture-helpers";
import { expect, test } from "../fixtures";
import { createApprovedBusiness } from "../helpers/business";
import { paperRow } from "../helpers/papers";
import { signIn } from "../helpers/session";

interface Line { id: string; narrative: string }

/** The page as it is on a phone and on a desktop: nothing sticks out and everything can be pressed. */
async function look(page: Page, name: string) {
  for (const size of [DESKTOP, PHONE]) {
    await page.setViewportSize(size);
    await expectNoOverflow(page, `${name} at ${size.width}`);
    await shot(page, `${name}-${size.width}`);
  }
  await expectTargets(page, name);
}

// Invented customers, suppliers and amounts.
test("what a movement pays is let go where the app says, and what is left to do is said", async ({ page, browserWithDiagnostics: browser, diagnostics }) => {
  test.setTimeout(300_000);
  // Takings the bank has paid are not cancelled.
  diagnostics.allowConsoleError(/status of 409/, 1);
  const suffix = Date.now().toString();
  await page.setViewportSize(PHONE);
  await signIn(page, `let-go-${suffix}@example.com`);
  const businessId = await createApprovedBusiness(browser, page, `Café Soltar ${suffix}`);
  const base = `/api/businesses/${businessId}`;
  const { bankId, cashId } = await setUpBooks(page, businessId);
  const headings = await api<{ id: string; displayName: string }[]>(page, `${base}/headings`);
  const heading = (name: string) => headings.find((item) => item.displayName === name)!.id;
  const [cash] = await api<{ id: string }[]>(page, `${base}/sales/takings`, "POST", { date: "2026-08-01", cashAccountId: cashId, headingId: heading("Sales"), rows: [{ method: "cash", kind: "sales", grossPence: 12_600 }] });
  const [transfer] = await api<{ id: string }[]>(page, `${base}/sales/takings`, "POST", { date: "2026-08-02", rows: [{ method: "transfer", kind: "sales", grossPence: 8_000 }] });
  const sale = await api<{ id: string }>(page, `${base}/sales/invoices`, "POST", { customerName: "Hotel Ejemplo", issueDate: "2026-08-02", lines: [{ description: "Tartas", quantity: "1", netPence: 9_000 }] });
  await page.goto(`/business/${businessId}/upload?locale=es`);
  await page.locator('input[type="file"][multiple]').setInputFiles({ name: "cafe.pdf", mimeType: "application/pdf", buffer: Buffer.from("%PDF-1.7\n1 0 obj\n<<>>\nendobj\nstartxref\n0\n%%EOF\n") });
  await expect(paperRow(page, "cafe.pdf")).toHaveAttribute("data-group", "review", firstCompile);
  const invoiceId = (await paperRow(page, "cafe.pdf").getByRole("link").first().getAttribute("href"))!.match(/invoices\/([^?]+)/)![1];
  await api(page, `/api/invoices/${invoiceId}/review`, "PATCH", { supplier: "Tostadores Ejemplo", invoiceDate: "2026-08-01", total: "120.00", currencyReference: "GBP", coding: [{ headingId: heading("Premises"), amount: "120.00" }] });
  await api(page, `/api/invoices/${invoiceId}/review`, "PATCH", { action: "approve", payment: { status: "unpaid" } });
  await api(page, `${base}/statement-imports`, "POST", { accountId: bankId, csv: ["Date,Description,Amount", "03/08/2026,TIENDA,80.00", "03/08/2026,HOTEL,90.00", "04/08/2026,PARTE UNO,-70.00", "05/08/2026,PARTE DOS,-50.00"].join("\n") });
  const [year] = await api<{ id: string }[]>(page, `${base}/financial-years`);
  const lines = await api<Line[]>(page, `${base}/movements?yearId=${year.id}`);
  for (const [narrative, source, itemId, amountPence] of [["TIENDA", "takings", transfer.id, 8_000], ["HOTEL", "sales_invoice", sale.id, 9_000], ["PARTE UNO", "purchase_invoice", invoiceId, 7_000], ["PARTE DOS", "purchase_invoice", invoiceId, 5_000]] as const)
    await api(page, `${base}/bank/allocations`, "POST", { movementId: lines.find((line) => line.narrative === narrative)!.id, parts: [{ source, itemId, amountPence }] });

  // An invoice paid in two goes says so, and voided it has no empty «Pago».
  await page.goto(`/business/${businessId}/invoices/${invoiceId}?locale=es`);
  await expect(page.getByTestId("payment-summary")).toHaveText("Pagada en 2 pagos, el último el 5 ago 2026: £120.00 en total", firstCompile);
  await look(page, "factura-dos-pagos");
  await page.getByRole("button", { name: "Anular factura" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Anular factura" }).click();
  await expect(page.getByText("Esta factura se anuló. No cuenta en tus cuentas.")).toBeVisible();
  await expect(page.getByRole("heading", { name: "Pago", exact: true })).toHaveCount(0);
  await expect(page.getByRole("heading", { level: 1 })).toBeFocused();
  await look(page, "factura-anulada");

  // Cancelling takings the bank paid says where they are let go, and there they can be; so can the invoice of a customer.
  const takingsUrl = `/business/${businessId}/sales?tab=takings&locale=es`;
  await page.goto(takingsUrl);
  await page.getByRole("button", { name: /^2 ago 2026/ }).click(firstCompile);
  await page.getByRole("button", { name: /^Anular los cobros.*£80\.00|^Anular cobros.*£80\.00/ }).click(firstCompile);
  await page.getByRole("dialog").getByRole("button", { name: "Anular cobros" }).click();
  await expect(page.getByText(/Suéltalo primero en Movimientos: ábrelo y elige «Cambiar categoría»/)).toBeVisible();
  await look(page, "cobro-unido");
  for (const narrative of ["TIENDA", "HOTEL"]) {
    await page.goto(`/business/${businessId}/movements?locale=es`);
    await page.getByRole("button", { name: new RegExp(`^3 ago 2026.*${narrative}`) }).click(firstCompile);
    await page.getByRole("button", { name: /^Cambiar categoría/ }).click();
    await expect(page.getByTestId("review-line").filter({ hasText: narrative })).toBeVisible(firstCompile);
  }
  expect(await api(page, `${base}/sales/invoices/${sale.id}`)).toMatchObject({ paidPence: 0 });
  await api(page, `${base}/sales/invoices/${sale.id}/void`, "POST", {});
  await api(page, `${base}/sales/takings/${transfer.id}/void`, "POST", {});

  // The two boxes stay level with a mistake in sight, whichever of them has it.
  await page.goto(`/business/${businessId}/movements?locale=es`);
  await page.getByRole("button", { name: "Añadir movimiento" }).click(firstCompile);
  const form = page.locator('form[data-movement-form="new"]');
  await form.getByLabel("Entró dinero").check();
  await page.setViewportSize(DESKTOP);
  const level = async () => { const [date, amount] = await Promise.all(["Fecha", "Importe (£)"].map((label) => form.getByLabel(label).boundingBox())); return Math.abs(date!.y - amount!.y); };
  expect(await level()).toBeLessThan(2);
  await form.getByRole("button", { name: "Guardar movimiento" }).click();
  await expect(form.getByText("Escribe un importe en libras mayor que cero")).toBeVisible();
  expect(await level()).toBeLessThan(2);
  await look(page, "importe-con-error");
  await form.getByRole("button", { name: "Cancelar" }).click();

  // The cash of a day's takings, called in Spanish, leaves them to be cancelled: it says so, with the way there.
  const row = page.getByRole("button", { name: /^1 ago 2026.*Cobros en efectivo/ });
  await row.click();
  await page.getByRole("button", { name: /^Eliminar/ }).click();
  await expect(page.getByRole("dialog")).toContainText("Cobros en efectivo");
  await page.getByRole("dialog").getByRole("button", { name: "Eliminar" }).click();
  await expect(row).toHaveCount(0);
  await expect(page.getByText(/^Efectivo eliminado\. Ahora anula sus cobros en Ventas/)).toBeInViewport();
  await look(page, "efectivo-eliminado");
  await page.getByRole("link", { name: "Ir a Cobros en caja" }).click();
  await expect(page).toHaveURL(/tab=takings/, firstCompile);
  await page.getByRole("button", { name: /^1 ago 2026/ }).click(firstCompile);
  await page.getByRole("button", { name: /^Anular (los )?cobros.*£126\.00/ }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Anular cobros" }).click();
  await expect.poll(async () => (await api<{ id: string; voidedAt: string | null }[]>(page, `${base}/sales/takings`)).find((taking) => taking.id === cash.id)?.voidedAt ?? null).not.toBeNull();
});
