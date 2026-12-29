import { expect, test } from "../fixtures";
import { createApprovedBusiness } from "../helpers/business";
import { signIn } from "../helpers/session";
import { PHONE, api, expectNoOverflow, expectTargets, firstCompile, receiptPhoto, setUpBooks, shot } from "./capture-helpers";

// Invented names and amounts. The money was in the books before what it paid, and no line names the shop: the app asks which payment it is and adds none.
test("a receipt that the bank already paid asks which payment it is, and adds no other", async ({ page, browserWithDiagnostics: browser, diagnostics }) => {
  test.setTimeout(300_000);
  // The server answers with the payments to choose from.
  diagnostics.allowConsoleError(/status of 409/, 4);
  const suffix = Date.now().toString();
  await page.setViewportSize(PHONE);
  await signIn(page, `already-paid-${suffix}@example.com`);
  const businessId = await createApprovedBusiness(browser, page, `Already Paid ${suffix}`);
  const { bankId } = await setUpBooks(page, businessId);
  await api(page, `/api/businesses/${businessId}/statement-imports`, "POST", { accountId: bankId, csv: "Date,Description,Amount\n2026-08-01,CARD 4402 HARBOUR,-120.00\n2026-08-03,CARD OTHER SHOP,-120.00\n" });

  const [year] = await api<Array<{ id: string }>>(page, `/api/businesses/${businessId}/financial-years`);
  const waiting = async () => (await api<{ narrative: string }[]>(page, `/api/businesses/${businessId}/statement-imports/tray?yearId=${year.id}`)).map((line) => line.narrative).sort();
  expect(await waiting()).toEqual(["CARD 4402 HARBOUR", "CARD OTHER SHOP"]);

  await page.goto(`/business/${businessId}/upload?locale=es`);
  await page.locator('input[type="file"][multiple]').setInputFiles({ name: "supplier-Example_Cafe-paid.jpg", mimeType: "image/jpeg", buffer: await receiptPhoto(page.context().browser()!) }, firstCompile);
  const row = page.getByRole("listitem").filter({ hasText: "supplier-Example_Cafe-paid.jpg" });
  await expect(row).toHaveAttribute("data-group", "review", firstCompile);
  const invoiceId = (await row.getByRole("link").first().getAttribute("href"))!.match(/invoices\/([^?]+)\?/)![1];
  await page.goto(`/business/${businessId}/invoices/${invoiceId}?locale=es&paper=receipt`);
  // Approving before the reader has chosen the category would ask for it instead.
  await expect(page.getByTestId("chosen-category")).toHaveText("Stock bought", firstCompile);
  await page.getByRole("radio", { name: "Main bank" }).check(firstCompile);
  const approve = page.getByRole("button", { name: "Aprobar", exact: true }).first();
  await approve.click();
  const dialog = page.getByRole("dialog", { name: "¿Qué pago del banco es?" });
  await expect(dialog).toBeVisible(firstCompile);
  await expect(dialog.getByRole("radio")).toHaveCount(3);
  await expectNoOverflow(page, "which payment");
  await shot(page, "30-which-payment-390");
  // Nothing is chosen for the owner, and leaving approves nothing.
  await dialog.getByRole("button", { name: "Aprobar" }).click();
  await expect(dialog.getByText("Elige una")).toBeVisible();
  await dialog.getByRole("button", { name: "Cancelar" }).click();
  await expect(page.getByTestId("capture-done")).toHaveCount(0);
  await approve.click();
  await dialog.getByRole("radio", { name: /CARD 4402 HARBOUR/ }).check();
  await dialog.getByRole("button", { name: "Aprobar" }).click();
  await expect(page.getByTestId("capture-done")).toBeVisible(firstCompile);
  // Undone, the payment it was joined to waits again; approved once more, it is that one, and nothing else is written.
  expect(await waiting()).toEqual(["CARD OTHER SHOP"]);
  await page.locator(".lh-toast").getByRole("button", { name: "Deshacer" }).click();
  await expect(approve).toBeVisible(firstCompile);
  await expect.poll(waiting).toEqual(["CARD 4402 HARBOUR", "CARD OTHER SHOP"]);
  // Said once, it is not asked again.
  await approve.click();
  await expect(page.getByTestId("capture-done")).toBeVisible(firstCompile);
  expect(await waiting()).toEqual(["CARD OTHER SHOP"]);
  const movements = async () => (await api<{ amount: string }[]>(page, `/api/businesses/${businessId}/movements?yearId=${year.id}`)).map((movement) => movement.amount);
  expect(await movements()).toEqual(["-120.00", "-120.00"]);
  // Its total put right later: the bank still took what it took, so the app asks whether that is still its payment instead of writing a second one.
  await page.goto(`/business/${businessId}/invoices/${invoiceId}?locale=es&paper=receipt`);
  // An answer left in the tab from before it was approved another way: correcting starts from how it was paid in the end.
  await page.evaluate((id) => sessionStorage.setItem(`lh-capture-payment:${id}`, JSON.stringify({ answer: "own", accountId: "", paidOn: "", amount: "" })), invoiceId);
  await page.getByRole("button", { name: "Corregir", exact: true }).click(firstCompile);
  await page.getByRole("dialog").getByRole("button", { name: "Corregir", exact: true }).click();
  const total = page.locator('[data-detail="total"]');
  await total.getByRole("button").click(firstCompile);
  await expect(page.getByRole("radio", { name: "Main bank" })).toBeChecked();
  await total.locator("input").fill("114.00");
  await approve.click();
  const same = page.getByRole("dialog", { name: "¿Es este su pago?" });
  await expect(same.getByRole("radio", { name: /CARD 4402 HARBOUR/ })).toBeChecked(firstCompile);
  await expect(same).toContainText("Antes de volver a revisión");
  await expectNoOverflow(page, "is it still its payment");
  await shot(page, "32-still-its-payment-390");
  await same.getByRole("button", { name: "Aprobar" }).click();
  await expect(page.getByTestId("capture-done")).toBeVisible(firstCompile);
  expect(await waiting()).toEqual(["CARD OTHER SHOP"]);
  expect(await movements()).toEqual(["-120.00", "-120.00"]);

  // Not paid after all: two payments to that shop, filed as they came, add up to it, so marking it as paid asks about both at once.
  await api(page, `/api/invoices/${invoiceId}/payment`, "PATCH", { status: "unpaid" });
  await api(page, `/api/businesses/${businessId}/statement-imports`, "POST", { accountId: bankId, csv: "Date,Description,Amount\n2026-07-10,EXAMPLE CAFE,-50.00\n2026-07-24,EXAMPLE CAFE,-64.00\n" });
  await page.goto(`/business/${businessId}/invoices/${invoiceId}?locale=es`);
  await page.getByRole("button", { name: "Marcar como pagada" }).click(firstCompile);
  // The only bank account and the cash box are both offered; the day it was paid is not today.
  await page.getByRole("radio", { name: "Main bank" }).check();
  await page.getByText("Cambiar la fecha o el importe").click();
  await page.getByLabel("Fecha de pago").fill("2026-08-01");
  await page.getByRole("button", { name: "Guardar pago" }).click();
  const both = page.getByRole("dialog", { name: "¿La pagaste con estos pagos?" });
  await expect(both.getByRole("radio")).toHaveCount(2, firstCompile);
  await expect(both).toContainText("£50.00");
  await expect(both).toContainText("£64.00");
  await expectNoOverflow(page, "paid in parts");
  await shot(page, "33-paid-in-parts-390");
  await both.getByRole("radio", { name: /EXAMPLE CAFE/ }).check();
  await both.getByRole("button", { name: "Guardar" }).click();
  await expect(page.getByTestId("payment-summary")).toContainText("£114.00");
  expect((await movements()).sort()).toEqual(["-120.00", "-120.00", "-50.00", "-64.00"]);
});

test("a pay run asks whether the wages the bank already paid are its payment", async ({ page, browserWithDiagnostics: browser, diagnostics }) => {
  test.setTimeout(300_000);
  diagnostics.allowConsoleError(/status of 409/);
  const suffix = Date.now().toString();
  await page.setViewportSize(PHONE);
  await signIn(page, `wages-paid-${suffix}@example.com`);
  const businessId = await createApprovedBusiness(browser, page, `Wages Paid ${suffix}`);
  const base = `/api/businesses/${businessId}`;
  const { bankId } = await setUpBooks(page, businessId);
  await api(page, `${base}/profile`, "PUT", { answers: [{ key: "legal_form", value: "sole_trader", effectiveFrom: "2026-01-01" }, { key: "employer", value: "true", effectiveFrom: "2026-01-01" }] });
  const staff = (await api<Array<{ id: string; displayName: string }>>(page, `${base}/headings`)).find((heading) => heading.displayName === "Staff costs")!;
  await api(page, `${base}/ledger/headings/${staff.id}`, "PUT", { accountKey: "expense.wages" });
  await api(page, `${base}/statement-imports`, "POST", { accountId: bankId, csv: "Date,Description,Amount\n2026-07-30,WAGES M EXAMPLE,-1450.00\n2026-07-30,WAGES J SAMPLE,-1210.00\n" });
  const [year] = await api<Array<{ id: string }>>(page, `${base}/financial-years`);
  for (const line of await api<Array<{ id: string }>>(page, `${base}/movements?yearId=${year.id}`)) await api(page, `${base}/statement-imports/tray/${line.id}`, "PATCH", { headingId: staff.id });
  const person = await api<{ id: string }>(page, `${base}/payroll/employees`, "POST", { fullName: "Maria Example", payBasis: "salary", monthlySalary: "1800.00" });
  await api(page, `${base}/payroll/runs`, "POST", { period: "2026-07", runDate: "2026-07-31", lines: [{ employeeId: person.id }] });

  await page.goto(`/business/${businessId}/payroll?locale=es`);
  await page.getByRole("button", { name: "Añadir a mis libros" }).first().click(firstCompile);
  const dialog = page.getByRole("dialog", { name: "¿Es alguno el pago de esta nómina?" });
  await expect(dialog).toBeVisible(firstCompile);
  await expect(dialog.getByRole("checkbox")).toHaveCount(3);
  await expectNoOverflow(page, "which wages");
  await expectTargets(page, "which wages");
  await shot(page, "31-which-wages-390");
  await dialog.getByRole("button", { name: "Añadir a mis libros" }).click();
  await expect(dialog.getByText("Marca el pago, o «Ninguno».")).toBeVisible();
  await dialog.getByRole("checkbox", { name: /WAGES M EXAMPLE/ }).check();
  await dialog.getByRole("button", { name: "Añadir a mis libros" }).click();
  await expect(page.getByText("En tus libros", { exact: true }).first()).toBeVisible();
  const runs = await api<{ runs: Array<{ status: string }> }>(page, `${base}/payroll/runs`);
  expect(runs.runs.map((run) => run.status)).toEqual(["posted"]);
});
