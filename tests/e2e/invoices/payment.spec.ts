import { readFileSync } from "node:fs";

import type { Page } from "@playwright/test";

import { buildSyntheticTemplate, SYNTHETIC_SHEETS } from "../../fixtures/workbook/synthetic-template";
import { expect, test, type DiagnosticBrowser } from "../fixtures";
import { browserApiRequest } from "../helpers/browser-api";
import { createApprovedBusiness } from "../helpers/business";
import { signIn } from "../helpers/session";
import { expectToast } from "../helpers/ui-gates";
import { ceiling, upTo } from "../helpers/ceilings";

const XLSX_TYPE = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
// The dev server compiles the routes and pages on first use.
const firstCompile = { timeout: 90_000 };
/** The words of the screen, which Playwright cannot import: the config reads them as JSON modules. */
type Words = (typeof import("../../../src/i18n/config"))["messages"]["en"];
const wordsOf = (file: string) => JSON.parse(readFileSync(new URL(`../../../src/i18n/messages/${file}.json`, import.meta.url), "utf8")) as Words;

type Movement = { sourceInvoiceId: string | null; moneyAccountId: string; movementDate: string; narrative: string; headingId: string | null; amount: string };


async function api<T>(page: Page, url: string, method = "GET", body?: unknown): Promise<T> {
  const result = await browserApiRequest(page, url, body === undefined ? { method } : { method, data: body });
  expect(result.status, `${method} ${url}: ${result.body}`).toBeLessThan(300);
  return JSON.parse(result.body) as T;
}

/** Reads the movements through the movements API from the page itself, as the app would. */
async function invoiceMovements(page: Page, businessId: string, yearId: string, invoiceId: string): Promise<Movement[]> {
  const movements = await page.evaluate(async (url) => (await fetch(url)).json(), `/api/businesses/${businessId}/movements?yearId=${yearId}`) as Movement[];
  return movements.filter((movement) => movement.sourceInvoiceId === invoiceId);
}

async function uploadInvoice(page: Page, businessId: string, name: string) {
  await page.goto(`/business/${businessId}/upload?locale=en`);
  await page.locator('input[type="file"][multiple]').setInputFiles({
    name,
    mimeType: "application/pdf",
    buffer: Buffer.from(`%PDF-1.7\n% ${name}\n1 0 obj\n<<>>\nendobj\nstartxref\n0\n%%EOF\n`),
  });
  await expect(page.getByRole("listitem").filter({ hasText: name })).toHaveAttribute("data-group", "review", firstCompile);
}

/** Opens the only invoice waiting for review, gives it the category Premises and saves the confirmed fields. */
async function reviewAndCode(page: Page, businessId: string, options: { creditNote?: boolean } = {}): Promise<string> {
  await page.goto(`/business/${businessId}/invoices?status=needs_review&locale=en`);
  const link = page.getByRole("link", { name: "Open review" });
  await expect(link).toHaveCount(1);
  const invoiceId = (await link.getAttribute("href"))?.match(/invoices\/([^?]+)\?/)?.[1];
  expect(invoiceId).toBeTruthy();
  // An invoice to review opens on the simple screen (LH-082); these checks are of the full form.
  await page.goto(`${await link.getAttribute("href")}&view=form`);
  await expect(page.getByRole("heading", { name: "What we read" })).toBeVisible(firstCompile);
  await page.getByLabel("Category", { exact: true }).selectOption({ label: "Premises" });
  await expect(page.getByLabel("Invoice", { exact: true })).toBeChecked();
  if (options.creditNote) await page.getByLabel("Credit note").check();
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expectToast(page, "Saved.");
  return invoiceId as string;
}

// Chromium logs a real 4xx as a console error; the real status is asserted through the API first.
async function stubNextApproval(page: Page, status: number, code: string) {
  await page.evaluate(({ status, code }) => {
    const originalFetch = window.fetch.bind(window);
    let remaining = 1;
    window.fetch = async (input, init) => {
      if (remaining > 0 && init?.method === "PATCH" && typeof init.body === "string" && init.body.includes("\"approve\"")) {
        remaining -= 1;
        return new Response(JSON.stringify({ error: { code } }), { status, headers: { "Content-Type": "application/json" } });
      }
      return originalFetch(input, init);
    };
  }, { status, code });
}

async function expectNoHorizontalOverflow(page: Page) {
  for (const viewport of [{ width: 390, height: 844 }, { width: 1280, height: 800 }]) {
    await page.setViewportSize(viewport);
    const fits = await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth);
    expect(fits, `no horizontal overflow at ${viewport.width}px`).toBe(true);
  }
}

test("owner says how each approved invoice was paid and its movement follows every change", async ({ page, browserWithDiagnostics: browser }) => {
  test.setTimeout(upTo(ceiling.s150));
  const suffix = Date.now().toString();
  await signIn(page, `payment-${suffix}@example.com`);
  const businessId = await createApprovedBusiness(browser, page, `Payment Books ${suffix}`);
  await page.goto(`/business/${businessId}/invoices?locale=en`);
  const template = await browserApiRequest(page, `/api/businesses/${businessId}/template`, {
    method: "POST",
    multipart: { file: { name: "accounts.xlsx", mimeType: XLSX_TYPE, buffer: await buildSyntheticTemplate() } },
  });
  expect(template.status, template.body).toBeLessThan(300);
  const year = await api<{ id: string }>(page, `/api/businesses/${businessId}/financial-years`, "POST", { startDate: "2026-04-06", endDate: "2027-04-05" });
  const bank = await api<{ id: string }>(page, `/api/businesses/${businessId}/money-accounts`, "POST", { name: "Main bank", kind: "bank", sheetName: SYNTHETIC_SHEETS.main });
  const cash = await api<{ id: string }>(page, `/api/businesses/${businessId}/money-accounts`, "POST", { name: "Cash float", kind: "cash", sheetName: SYNTHETIC_SHEETS.cash });
  const headings = await api<Array<{ id: string; displayName: string }>>(page, `/api/businesses/${businessId}/headings`);
  const premises = headings.find((heading) => heading.displayName === "Premises")!.id;

  // 1. Paid from a business account: one negative movement, "supplier number", the category, the date.
  await uploadInvoice(page, businessId, "payment-first.pdf");
  const firstId = await reviewAndCode(page, businessId);
  await page.getByRole("button", { name: "Approve invoice" }).click();
  await expect(page.getByRole("group", { name: "How was it paid?" })).toBeVisible();
  // One option for each account, with the day and the amount of the paper already filled in.
  await page.getByRole("radio", { name: "Main bank" }).check();
  await expect(page.getByText("Paid on 1 Aug 2026, £120.00")).toBeVisible();
  await page.getByText("Change date or amount").click();
  await expect(page.getByLabel("Paid on")).toHaveValue("2026-08-01");
  await expect(page.getByLabel("Amount taken")).toHaveValue("120.00");
  await expectNoHorizontalOverflow(page);
  await page.getByRole("button", { name: "Approve", exact: true }).click();
  await expectToast(page, "Invoice approved.");
  await expect(page.getByTestId("payment-summary")).toHaveText("Paid from Main bank on 1 Aug 2026: £120.00");
  const first = (await api<{ invoice: { supplier: string; invoiceNumber: string } }>(page, `/api/invoices/${firstId}/review`)).invoice;
  expect(await invoiceMovements(page, businessId, year.id, firstId)).toEqual([expect.objectContaining({ moneyAccountId: bank.id, movementDate: "2026-08-01", narrative: `${first.supplier} ${first.invoiceNumber}`, headingId: premises, amount: "-120.00" })]);

  // 2. Changing the account, date and amount replaces the movement: still exactly one.
  await page.getByRole("button", { name: "Change payment" }).click();
  await expect(page.getByRole("radio", { name: "Main bank" })).toBeChecked();
  await page.getByRole("radio", { name: "Cash float" }).check();
  await page.getByText("Change date or amount").click();
  await page.getByLabel("Paid on").fill("2026-09-15");
  await page.getByLabel("Amount taken").fill("119.5");
  await page.getByRole("button", { name: "Save payment" }).click();
  await expectToast(page, "Payment saved.");
  await expect(page.getByTestId("payment-summary")).toHaveText(/^Paid from Cash float on 15 Sept? 2026: £119\.50$/);
  expect(await invoiceMovements(page, businessId, year.id, firstId)).toEqual([expect.objectContaining({ moneyAccountId: cash.id, movementDate: "2026-09-15", amount: "-119.50" })]);

  // 3. Not paid yet: no movement, listed under "Not paid", and marked as paid later.
  await uploadInvoice(page, businessId, "payment-second.pdf");
  const secondId = await reviewAndCode(page, businessId);
  await page.getByRole("button", { name: "Approve invoice" }).click();
  await page.getByLabel("Not paid yet").check();
  await page.getByRole("button", { name: "Approve", exact: true }).click();
  await expectToast(page, "Invoice approved.");
  await expect(page.getByTestId("payment-summary")).toHaveText("Not paid yet");
  expect(await invoiceMovements(page, businessId, year.id, secondId)).toEqual([]);
  const creditors = await page.evaluate(async (url) => (await fetch(url)).json(), `/api/businesses/${businessId}/invoices/unpaid`) as { unpaid: Array<{ id: string }>; paidPrivately: unknown[] };
  expect(creditors.unpaid.map((item) => item.id)).toEqual([secondId]);
  expect(creditors.paidPrivately).toEqual([]);

  await page.goto(`/business/${businessId}/invoices?locale=en`);
  await page.getByRole("button", { name: /^Not paid/ }).click();
  await expect(page).toHaveURL(/status=unpaid/);
  const unpaidRows = page.getByTestId("invoice-row");
  await expect(unpaidRows).toHaveCount(1);
  await expect(unpaidRows.getByRole("link", { name: "Open review" })).toHaveAttribute("href", new RegExp(`/invoices/${secondId}\\?`));
  await expect(page.locator("#main")).toContainText("£120.00 to pay");
  await expect(unpaidRows).toContainText("£120.00");
  await expect(unpaidRows.getByRole("button", { name: /^Mark paid/ })).toBeVisible();
  await expectNoHorizontalOverflow(page);

  await unpaidRows.getByRole("link", { name: "Open review" }).click();
  await page.getByRole("button", { name: "Mark as paid" }).click(firstCompile);
  // With two accounts the owner says which; the day proposed is today, and here it was another.
  await page.getByRole("radio", { name: "Main bank" }).check();
  await expect(page.getByText("Paid today, £120.00")).toBeVisible();
  await page.getByText("Change date or amount").click();
  await page.getByLabel("Paid on").fill("2026-08-20");
  await page.getByRole("button", { name: "Save payment" }).click();
  await expectToast(page, "Payment saved.");
  expect(await invoiceMovements(page, businessId, year.id, secondId)).toEqual([expect.objectContaining({ moneyAccountId: bank.id, movementDate: "2026-08-20", amount: "-120.00" })]);

  // 4. Voiding the first invoice removes its movement for good.
  await page.goto(`/business/${businessId}/invoices/${firstId}?locale=en`);
  await page.getByRole("button", { name: "Void invoice" }).click(firstCompile);
  const confirmVoid = page.getByRole("dialog");
  await expect(confirmVoid).toContainText("its payment is removed from your movements");
  await confirmVoid.getByRole("button", { name: "Void invoice" }).click();
  await expectToast(page, "Invoice voided.");
  await expect(page.getByText("This invoice was voided.")).toBeVisible();
  await expect(page.getByRole("button", { name: "Change payment" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Void invoice" })).toHaveCount(0);
  expect(await invoiceMovements(page, businessId, year.id, firstId)).toEqual([]);
  await page.goto(`/business/${businessId}/invoices?status=approved&locale=en`);
  await expect(page.getByTestId("invoice-row").filter({ has: page.locator(`a[href*="${firstId}"]`) }).getByTestId("invoice-payment")).toHaveText("Voided");

  // 5. A credit note enters positive; a date outside the open year is refused in plain words.
  await uploadInvoice(page, businessId, "payment-credit.pdf");
  const creditId = await reviewAndCode(page, businessId, { creditNote: true });
  const outside = await browserApiRequest(page, `/api/invoices/${creditId}/review`, { method: "PATCH", data: { action: "approve", payment: { status: "paid", accountId: bank.id, paidOn: "2028-01-01", amountDebited: "120.00" } } });
  expect(outside.status).toBe(409);
  expect(JSON.parse(outside.body).error.code).toBe("MOVEMENT_OUTSIDE_OPEN_YEAR");
  await page.getByRole("button", { name: "Approve invoice" }).click();
  await page.getByRole("radio", { name: "Main bank" }).check();
  await stubNextApproval(page, 409, "MOVEMENT_OUTSIDE_OPEN_YEAR");
  await page.getByRole("button", { name: "Approve", exact: true }).click();
  await expect(page.locator("#payment-step").getByRole("alert")).toHaveText("That date is outside the open financial year. Choose a date inside it.");
  await page.getByRole("button", { name: "Approve", exact: true }).click();
  await expectToast(page, "Invoice approved.");
  expect(await invoiceMovements(page, businessId, year.id, creditId)).toEqual([expect.objectContaining({ moneyAccountId: bank.id, headingId: premises, amount: "120.00" })]);
  await expectNoHorizontalOverflow(page);
});

/** A business whose only invoice, of £120 and dated 1 August 2026, is approved and not paid. */
async function unpaidInvoice(browser: DiagnosticBrowser, page: Page, name: string) {
  const suffix = Date.now().toString();
  await signIn(page, `${name}-${suffix}@example.com`);
  const businessId = await createApprovedBusiness(browser, page, `Books ${name} ${suffix}`);
  const base = `/api/businesses/${businessId}`;
  await page.goto(`/business/${businessId}/invoices?locale=en`);
  const template = await browserApiRequest(page, `${base}/template`, { method: "POST", multipart: { file: { name: "accounts.xlsx", mimeType: XLSX_TYPE, buffer: await buildSyntheticTemplate() } } });
  expect(template.status, template.body).toBeLessThan(300);
  const year = await api<{ id: string }>(page, `${base}/financial-years`, "POST", { startDate: "2026-04-06", endDate: "2027-04-05" });
  const bank = await api<{ id: string }>(page, `${base}/money-accounts`, "POST", { name: "Main bank", kind: "bank", sheetName: SYNTHETIC_SHEETS.main });
  await uploadInvoice(page, businessId, `${name}.pdf`);
  const invoiceId = await reviewAndCode(page, businessId);
  await api(page, `/api/invoices/${invoiceId}/review`, "PATCH", { action: "approve", payment: { status: "unpaid" } });
  const { invoice } = await api<{ invoice: { supplier: string; invoiceNumber: string } }>(page, `/api/invoices/${invoiceId}/review`);
  return { businessId, base, year, bank, invoiceId, ...invoice };
}

test("a payment a bank line made is taken off the invoice on its own screen, and the line waits again", async ({ page, browserWithDiagnostics: browser }) => {
  test.setTimeout(upTo(ceiling.s150));
  const { businessId, base, year, bank, invoiceId } = await unpaidInvoice(browser, page, "bank-payment");
  await api(page, `${base}/statement-imports`, "POST", { accountId: bank.id, csv: "Date,Description,Amount\n2026-08-05,PART OF IT,-50.00\n2026-08-06,ALL OF IT,-120.00\n" });
  const lines = await api<Array<{ id: string; narrative: string }>>(page, `${base}/movements?yearId=${year.id}`);
  const waiting = async () => (await api<{ lines: Array<{ narrative: string }> }>(page, `${base}/review`)).lines.map((line) => line.narrative).sort();

  for (const [narrative, amountPence, summary] of [["PART OF IT", 5_000, "The bank paid £50.00. The rest is not paid yet."], ["ALL OF IT", 12_000, "Paid from Main bank on 6 Aug 2026: £120.00"]] as const) {
    await api(page, `${base}/bank/allocations`, "POST", { movementId: lines.find((line) => line.narrative === narrative)!.id, parts: [{ source: "purchase_invoice", itemId: invoiceId, amountPence }] });
    expect(await waiting()).not.toContain(narrative);
    await page.goto(`/business/${businessId}/invoices/${invoiceId}?locale=en`);
    await expect(page.getByTestId("payment-summary")).toHaveText(summary, firstCompile);
    // Any other payment would count twice, so none is offered until this one is off.
    await expect(page.getByRole("button", { name: /^(Change payment|Mark as paid)$/ })).toHaveCount(0);
    await expectNoHorizontalOverflow(page);
    await page.getByRole("button", { name: "Take the bank payment off" }).click();
    const ask = page.getByRole("dialog");
    await expect(ask).toContainText("the bank line goes back to “To review”");
    await ask.getByRole("button", { name: "Take the bank payment off" }).click();
    await expectToast(page, "Invoice not paid. The bank line is in “To review”.");
    await expect(page.getByTestId("payment-summary")).toHaveText("Not paid yet");
    await expect(page.getByRole("button", { name: "Mark as paid" })).toBeVisible();
    expect(await waiting()).toEqual(["ALL OF IT", "PART OF IT"]);
  }
});

for (const [locale, width] of [["es", 390], ["en", 1280]] as const) {
  const { review: copy, invoices: words } = wordsOf(locale);
  const { bankLine, paid } = wordsOf(`${locale}/capture`) as unknown as Words["capture"];
  const starts = (text: string) => new RegExp(`^${text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`);

  test(`an invoice the bank paid in two parts is chosen in the review, by its supplier or from the whole list (${locale}, ${width})`, async ({ page, browserWithDiagnostics: browser }) => {
    test.setTimeout(upTo(ceiling.s150));
    const { businessId, base, bank, invoiceId, supplier, invoiceNumber } = await unpaidInvoice(browser, page, `two-parts-${locale}`);
    await api(page, `${base}/bank/rules`, "POST", { descriptionContains: supplier, headingId: (await api<Array<{ id: string; displayName: string }>>(page, `${base}/headings`)).find((heading) => heading.displayName === "Premises")!.id });
    await api(page, `${base}/statement-imports`, "POST", { accountId: bank.id, csv: `Date,Description,Amount\n2026-08-05,${supplier} PART 1,-80.00\n2026-08-06,CARD 4410,-40.00\n` });
    await page.setViewportSize({ width, height: 844 });
    await page.goto(`/business/${businessId}/movements/review?locale=${locale}`);
    const row = (text: string) => page.getByTestId("review-line").filter({ hasText: text });
    const filed = (text: string) => page.getByTestId("review-filed").filter({ hasText: text });
    const invoice = (left: string) => `${copy.kinds.invoice}: ${supplier}: ${invoiceNumber} · ${copy.left.replace("{amount}", left)}`;
    // Its supplier has an invoice to pay: nothing is marked, and the invoice and the category of the rule are both a tap away.
    await expect(row("PART 1")).toContainText(copy.mayPay, firstCompile);
    await expect(row("PART 1").getByRole("button", { name: starts(copy.confirm) })).toHaveCount(0);
    await row("PART 1").getByRole("button", { name: starts(copy.choose) }).click();
    await expect(row("PART 1").getByRole("group", { name: copy.quickAnswers }).getByRole("button")).toHaveText([invoice("£120.00"), "Premises"]);
    await row("PART 1").getByRole("button", { name: invoice("£120.00") }).click();
    await expect(filed("PART 1")).toContainText(invoiceNumber);
    // A tap by mistake goes back.
    await filed("PART 1").getByRole("button", { name: starts(copy.undo) }).click();
    await row("PART 1").getByRole("button", { name: starts(copy.choose) }).click();
    await row("PART 1").getByRole("button", { name: invoice("£120.00") }).click();
    await expect(filed("PART 1")).toBeVisible();
    // The other line names nobody: the invoice is in the whole list, before the categories, and by its number.
    await row("CARD 4410").getByRole("button", { name: starts(copy.choose) }).click();
    await row("CARD 4410").getByRole("button", { name: starts(copy.allWithInvoices) }).click();
    const first = row("CARD 4410").getByRole("group", { name: copy.categories }).getByRole("button").first();
    await expect(first).toHaveText(invoice("£40.00"));
    expect(await first.evaluate((option) => option.scrollHeight <= option.clientHeight), "what is left to pay is in sight").toBe(true);
    await expectNoHorizontalOverflow(page);
    await page.setViewportSize({ width, height: 844 });
    await row("CARD 4410").getByRole("searchbox").fill(invoiceNumber);
    await row("CARD 4410").getByRole("button", { name: invoice("£40.00") }).click();
    await expect(filed("CARD 4410")).toBeVisible();
    await page.goto(`/business/${businessId}/invoices/${invoiceId}?locale=${locale}`);
    await expect(page.getByRole("button", { name: words.bankPaymentOff })).toBeVisible(firstCompile);
    await expect(page.getByTestId("payment-summary")).toContainText("£120.00");
  });

  test(`a payment typed by hand stays in Movements when it is taken off, and every notice says so (${locale}, ${width})`, async ({ page, browserWithDiagnostics: browser, diagnostics }) => {
    // Marked as paid, the server asks which payment of the bank it was.
    diagnostics.allowConsoleError(/status of 409/, 1);
    test.setTimeout(upTo(ceiling.s150));
    const { businessId, base, year, bank, invoiceId } = await unpaidInvoice(browser, page, `typed-${locale}`);
    const headingId = (await api<Array<{ id: string; displayName: string }>>(page, `${base}/headings`)).find((heading) => heading.displayName === "Premises")!.id;
    const { id } = await api<{ id: string }>(page, `${base}/movements`, "POST", { accountId: bank.id, date: "2026-08-03", narrative: "Typed payment", headingId, amount: "-120.00" });
    await api(page, `${base}/bank/allocations`, "POST", { movementId: id, parts: [{ source: "purchase_invoice", itemId: invoiceId, amountPence: 12_000 }] });
    await page.setViewportSize({ width, height: 844 });
    await page.goto(`/business/${businessId}/invoices/${invoiceId}?locale=${locale}`);
    const ask = page.getByRole("dialog");
    const told = async (button: string, body: string) => {
      await page.getByRole("button", { name: button, exact: true }).click(firstCompile);
      await expect(ask).toContainText(body);
      await ask.getByRole("button", { name: words.cancel }).click();
      await expect(ask).toHaveCount(0);
    };
    await told(words.voidInvoice, words.voidBodyTyped);
    await told(words.correct, words.correctBodyTyped);
    await page.getByRole("button", { name: words.bankPaymentOff }).click();
    await expect(ask).toContainText(words.bankPaymentOffTyped);
    await ask.getByRole("button", { name: words.bankPaymentOff }).click();
    // Told once, not asked again whether it is its payment.
    await expectToast(page, words.bankPaymentOffTypedDone);
    await expect(ask).toHaveCount(0);
    await expect(page.getByTestId("payment-summary")).toHaveText(words.paymentUnpaidSummary);
    const typed = async () => (await api<Array<{ id: string; headingId: string | null; settles?: object }>>(page, `${base}/movements?yearId=${year.id}`)).filter((movement) => movement.id === id);
    expect(await typed()).toEqual([expect.objectContaining({ headingId })]);
    expect((await api<{ total: number }>(page, `${base}/review`)).total).toBe(0);
    // Marked as paid again it is the same movement, so it is taken off and not changed.
    await page.getByRole("button", { name: words.markAsPaid }).click();
    // The only account there is comes chosen; the day is not today's.
    await expect(page.getByRole("radio", { name: "Main bank" })).toBeChecked();
    await page.getByText(paid.changeProposal).click();
    await page.getByLabel(paid.dateLabel).fill("2026-08-03");
    await page.getByRole("button", { name: words.savePayment }).click();
    await ask.getByRole("radio", { name: /Typed payment/ }).check();
    await ask.getByRole("button", { name: bankLine.save, exact: true }).click();
    await expectToast(page, words.paymentSaved);
    await expect(page.getByRole("button", { name: words.bankPaymentOff })).toBeVisible();
    await expectNoHorizontalOverflow(page);
  });
}
