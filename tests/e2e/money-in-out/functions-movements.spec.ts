/**
 * Function preservation for the movements page and the statement import page (plan C 11.5), at 390 and at 1280.
 * Each bullet is an assertion that the function still works, not only that a control exists.
 * One signed-in owner per viewport; one business per job so the tests never share rows.
 */
import type { BrowserContext, Page } from "@playwright/test";

import { buildSyntheticTemplate, SYNTHETIC_SHEETS } from "../../fixtures/workbook/synthetic-template";
import { expect, test, type DiagnosticBrowser } from "../fixtures";
import { browserApiRequest } from "../helpers/browser-api";
import { createApprovedBusiness } from "../helpers/business";
import { openLine } from "../helpers/bank-lines";
import { signIn } from "../helpers/session";
import { expectToast } from "../helpers/ui-gates";

const XLSX_TYPE = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
// The dev server compiles pages and routes on first use.
const firstCompile = { timeout: 90_000 };
const YEAR = 2026;

interface Viewport { name: string; width: number; height: number; mobile: boolean; userAgent?: string }
const VIEWPORTS: Viewport[] = [
  { name: "390", width: 390, height: 844, mobile: true, userAgent: "Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/126.0.6478.153 Mobile/15E148 Safari/604.1" },
  { name: "1280", width: 1280, height: 800, mobile: false },
];

interface Biz { id: string; yearId: string; bank: string; cash: string; headings: Record<string, string> }
interface World { state: string; main: Biz; invoiceId: string; big: Biz; ready: Biz; empty: { id: string } }

async function api<T>(page: Page, url: string, method: string, data?: unknown): Promise<T> {
  const response = await browserApiRequest(page, url, data === undefined ? { method } : { method, data });
  expect(response.status, `${method} ${url}: ${response.body}`).toBeLessThan(300);
  return JSON.parse(response.body) as T;
}

/** A business with the synthetic template, the 2026 year, a bank and a cash account, as an owner sets one up. */
async function setUp(browser: DiagnosticBrowser, page: Page, name: string): Promise<Biz> {
  const id = await createApprovedBusiness(browser, page, name);
  const base = `/api/businesses/${id}`;
  const template = await browserApiRequest(page, `${base}/template`, { method: "POST", multipart: { file: { name: "accounts.xlsx", mimeType: XLSX_TYPE, buffer: await buildSyntheticTemplate() } } });
  expect(template.status, template.body).toBeLessThan(300);
  const year = await api<{ id: string }>(page, `${base}/financial-years`, "POST", { startDate: `${YEAR}-01-01`, endDate: `${YEAR}-12-31` });
  const bank = await api<{ id: string }>(page, `${base}/money-accounts`, "POST", { name: "Barclays", kind: "bank", sheetName: SYNTHETIC_SHEETS.main });
  const cash = await api<{ id: string }>(page, `${base}/money-accounts`, "POST", { name: "Petty cash", kind: "cash", sheetName: SYNTHETIC_SHEETS.cash });
  await api(page, `${base}/money-accounts/${bank.id}`, "PATCH", { openingBalance: { yearId: year.id, amount: "1000.00" } });
  const list = await api<Array<{ id: string; displayName: string }>>(page, `${base}/headings`, "GET");
  return { id, yearId: year.id, bank: bank.id, cash: cash.id, headings: Object.fromEntries(list.map((heading) => [heading.displayName, heading.id])) };
}

const post = (page: Page, biz: Biz, accountId: string, narrative: string, amount: string, heading = "Sales", date = `${YEAR}-05-04`) =>
  api(page, `/api/businesses/${biz.id}/movements`, "POST", { accountId, date, narrative, headingId: biz.headings[heading], amount });

/** A supplier invoice approved and paid from the bank, through the routes the screens use, so its movement is invoice-origin. */
async function approvedInvoice(page: Page, biz: Biz): Promise<string> {
  const upload = await browserApiRequest(page, `/api/businesses/${biz.id}/documents`, { method: "POST", multipart: { file: { name: "flour-supplier.pdf", mimeType: "application/pdf", buffer: Buffer.from("%PDF-1.7\n% flour-supplier.pdf\n1 0 obj\n<<>>\nendobj\nstartxref\n0\n%%EOF\n") } } });
  expect(upload.status, upload.body).toBeLessThan(300);
  const documentId = (JSON.parse(upload.body) as { id: string }).id;
  const processed = await browserApiRequest(page, `/api/documents/${documentId}/process`, { method: "POST", data: {} });
  expect(processed.status, processed.body).toBeLessThan(300);
  const listed = await api<{ documents: Array<{ id: string; invoiceId: string | null }> }>(page, `/api/businesses/${biz.id}/documents`, "GET");
  const invoiceId = listed.documents.find((document) => document.id === documentId)?.invoiceId;
  expect(invoiceId).toBeTruthy();
  const review = await api<{ invoice: Record<string, string | null> }>(page, `/api/invoices/${invoiceId}/review`, "GET");
  const { supplier, invoiceNumber, invoiceDate, subtotal, taxAmount, total, currencyReference } = review.invoice;
  await api(page, `/api/invoices/${invoiceId}/review`, "PATCH", { supplier, invoiceNumber, invoiceDate, subtotal, taxAmount, total, currencyReference, coding: [{ headingId: biz.headings.Premises, amount: total }] });
  await api(page, `/api/invoices/${invoiceId}/review`, "PATCH", { action: "approve", payment: { status: "paid", accountId: biz.bank, paidOn: invoiceDate, amountDebited: total } });
  return invoiceId as string;
}

/** The four figures of one account, shown while its button filters the list; ends with every account shown again. */
function balance(page: Page, name: string) {
  const balances = page.getByRole("region", { name: "Balances this year" });
  return async () => {
    await balances.getByRole("button", { name: new RegExp(`^${name}`) }).click();
    const figures = await balances.locator("dl > div").evaluateAll((rows) => rows.map((row) => row.querySelector("dd")?.textContent ?? ""));
    await balances.getByRole("button", { name: /^All accounts/ }).click();
    return figures;
  };
}

/** Opens the form, which closes each time something is saved. */
async function openForm(page: Page, name = "Add movement") {
  const button = page.getByRole("button", { name, exact: true });
  await button.click({ timeout: 90_000 });
  return page.getByRole("dialog", { name });
}
const pence = (shown: string) => Math.round(Number(shown.replace(/[£,]/g, "")) * 100);

for (const viewport of VIEWPORTS) {
  test.describe(`movements and import functions at ${viewport.name}`, () => {
    test.describe.configure({ mode: "serial" });
    const { width, height, mobile } = viewport;
    let world: World;

    test.beforeAll(async ({ browser }) => {
      const suffix = `${width}${Date.now().toString(36).slice(-5)}`;
      const context = await browser.newContext();
      const owner = await context.newPage();
      await signIn(owner, `functions-movements-${suffix}@example.com`);

      const main = await setUp(browser, owner, `Movements Main ${suffix}`);
      const invoiceId = await approvedInvoice(owner, main);
      await api(owner, `/api/businesses/${main.id}/statement-imports`, "POST", { accountId: main.bank, csv: ["Date,Description,Amount", `02/03/${YEAR},Waiting line,-12.00`].join("\r\n") });

      // 52 movements: 51 in Barclays and one in Petty cash, so "Show more" and the account filter both have something to do.
      const big = await setUp(browser, owner, `Movements Big ${suffix}`);
      for (let index = 1; index <= 51; index += 1) await post(owner, big, big.bank, `Bulk ${String(index).padStart(2, "0")}`, "1.00", "Sales", `${YEAR}-06-${String((index % 28) + 1).padStart(2, "0")}`);
      await post(owner, big, big.cash, "Cash only line", "2.00");

      // A business for the statement import tests; "Coffee Co" is already categorised by hand, so a statement line with that name is suggested.
      const ready = await setUp(browser, owner, `Movements Import ${suffix}`);
      await post(owner, ready, ready.bank, "Coffee Co", "-3.00", "Premises");

      const empty = { id: await createApprovedBusiness(browser, owner, `Movements Empty ${suffix}`) };
      world = { state: JSON.stringify(await context.storageState()), main, invoiceId, big, ready, empty };
      await context.close();
    });

    async function open(browser: DiagnosticBrowser): Promise<{ context: BrowserContext; page: Page }> {
      const context = await browser.newContext({ storageState: JSON.parse(world.state), viewport: { width, height }, userAgent: viewport.userAgent, isMobile: mobile, hasTouch: mobile, deviceScaleFactor: 1 });
      // The Next.js dev indicator sits on top of the phone bar.
      await context.addInitScript(() => document.addEventListener("DOMContentLoaded", () => { const style = document.createElement("style"); style.textContent = "nextjs-portal { display: none !important; }"; document.head.appendChild(style); }));
      return { context, page: await context.newPage() };
    }
    const movementsUrl = (id: string) => `/business/${id}/movements?locale=en`;

    test("movements: add money in, add a transfer", async ({ browserWithDiagnostics: browser }) => {
      const { context, page } = await open(browser);
      await page.goto(movementsUrl(world.main.id), { timeout: 90_000 });
      const add = page.getByRole("dialog", { name: "Add movement" });
      const list = page.getByRole("region", { name: "Movements this year" });
      const row = (text: string) => list.getByRole("listitem").filter({ hasText: text });
      const barclays = balance(page, "Barclays");
      const before = pence((await barclays())[1]);
      await openForm(page);

      await add.getByRole("radio", { name: "Money came in" }).check();
      await add.getByLabel("Account", { exact: true }).selectOption({ label: "Barclays" });
      await add.getByLabel("Amount (£)").fill("120");
      await add.getByLabel("Category", { exact: true }).selectOption({ label: "Sales" });
      await add.getByLabel(/^Description/).fill("Card takings F");
      await add.getByRole("button", { name: "Save movement" }).click();
      await expect(row("Card takings F")).toHaveCount(1, firstCompile);
      await expectToast(page, "Movement saved.");
      await expect(list.getByRole("listitem").first()).toContainText("Card takings F");
      await expect(list.getByRole("listitem").first()).toContainText("+£120.00 in");
      await expect.poll(async () => pence((await barclays())[1])).toBe(before + 12000);

      await openForm(page);
      await add.getByRole("radio", { name: "I moved money between my accounts" }).check();
      await add.getByLabel("From", { exact: true }).selectOption({ label: "Barclays" });
      await add.getByLabel("To", { exact: true }).selectOption({ label: "Petty cash" });
      await add.getByLabel("Amount (£)").fill("30");
      await add.getByLabel("Category", { exact: true }).selectOption({ label: "Loans" });
      await add.getByRole("button", { name: "Save transfer" }).click();
      // The first write to a route waits for the dev server to compile it, so the state is awaited before the toast.
      await expect(row("Transfer")).toHaveCount(2, firstCompile);
      await expectToast(page, "Transfer saved.");
      await context.close();
    });

    test("movements: edit keeps the keyboard in the form and returns it to the row", async ({ browserWithDiagnostics: browser }) => {
      const { context, page } = await open(browser);
      await page.goto(movementsUrl(world.main.id), { timeout: 90_000 });
      await post(page, world.main, world.main.bank, "Edit me F", "50.00");
      await page.reload();
      const list = page.getByRole("region", { name: "Movements this year" });
      const row = list.getByRole("listitem").filter({ hasText: "Edit me F" });
      // The row opens to be read; «Edit» opens the form.
      await row.locator("[data-row-for]").click({ timeout: 90_000 });
      await expect(row.locator("form")).toHaveCount(0);
      await row.getByRole("button", { name: /^Edit/ }).click();
      await expect(row.locator("form :focus")).toHaveCount(1);
      await row.getByLabel("Amount (£)").fill("75");
      await row.getByRole("button", { name: "Save changes" }).click();
      await expect(row).toContainText("+£75.00 in", firstCompile);
      await expectToast(page, "Changes saved.");
      await expect(row.locator("[data-row-for]")).toBeFocused();
      // Cancel returns to the same button.
      await row.locator("[data-row-for]").click();
      await row.getByRole("button", { name: /^Edit/ }).click();
      await row.getByRole("button", { name: "Cancel" }).click();
      await expect(row.locator("[data-row-for]")).toBeFocused();
      await context.close();
    });

    test("movements: delete asks first", async ({ browserWithDiagnostics: browser }) => {
      const { context, page } = await open(browser);
      await page.goto(movementsUrl(world.main.id), { timeout: 90_000 });
      await post(page, world.main, world.main.bank, "Delete me F", "9.00");
      await page.reload();
      const list = page.getByRole("region", { name: "Movements this year" });
      const row = list.getByRole("listitem").filter({ hasText: "Delete me F" });
      const dialog = page.getByRole("dialog");
      await row.locator("[data-row-for]").click({ timeout: 90_000 });
      await row.getByRole("button", { name: /^Delete/ }).click();
      await expect(dialog).toContainText("Delete this movement?");
      await expect(dialog).toContainText("Delete me F");
      await dialog.getByRole("button", { name: "Cancel" }).click();
      await expect(row).toHaveCount(1);
      await row.getByRole("button", { name: /^Delete/ }).click();
      await dialog.getByRole("button", { name: "Delete", exact: true }).click();
      await expect(row).toHaveCount(0, firstCompile);
      await expectToast(page, "Movement deleted.");
      await context.close();
    });

    test("movements: Show account filters, Show more adds rows", async ({ browserWithDiagnostics: browser }) => {
      const { context, page } = await open(browser);
      await page.goto(movementsUrl(world.big.id), { timeout: 90_000 });
      const list = page.getByRole("region", { name: "Movements this year" });
      await expect(list.getByRole("listitem")).toHaveCount(50, firstCompile);
      await list.getByRole("button", { name: "Show more" }).click();
      await expect(list.getByRole("listitem")).toHaveCount(52);
      await expect(list.getByRole("button", { name: "Show more" })).toHaveCount(0);
      await page.getByRole("group", { name: "Show account" }).getByRole("button", { name: /^Petty cash/ }).click();
      await expect(list.getByRole("listitem")).toHaveCount(1);
      await expect(list.getByRole("listitem")).toContainText("Cash only line");
      await context.close();
    });

    test("movements: Open invoice and Give it a category lead to the right page", async ({ browserWithDiagnostics: browser }) => {
      const { context, page } = await open(browser);
      await page.goto(movementsUrl(world.main.id), { timeout: 90_000 });
      const list = page.getByRole("region", { name: "Movements this year" });
      await list.getByRole("listitem").filter({ hasText: "Invoice" }).first().locator("[data-row-for]").click({ timeout: 90_000 });
      await list.getByRole("link", { name: /^Open invoice/ }).click();
      await expect(page).toHaveURL(new RegExp(`/business/${world.main.id}/invoices/${world.invoiceId}`), firstCompile);
      await page.goto(movementsUrl(world.main.id));
      await list.getByRole("listitem").filter({ hasText: "Waiting line" }).locator("[data-row-for]").click({ timeout: 90_000 });
      await list.getByRole("link", { name: /^Give it a category/ }).click();
      await expect(page).toHaveURL(new RegExp(`/business/${world.main.id}/movements/review\\?(.*&)?line=`), firstCompile);
      await context.close();
    });

    test("movements: a business with no set-up is told how to start; a failing load can be retried", async ({ browserWithDiagnostics: browser, diagnostics }) => {
      const { context, page } = await open(browser);
      await page.goto(movementsUrl(world.empty.id), { timeout: 90_000 });
      await expect(page.getByRole("heading", { name: "Start with your bank statement" })).toBeVisible(firstCompile);
      await expect(page.getByRole("main").getByRole("link", { name: "Import statement" })).toHaveAttribute("href", `/business/${world.empty.id}/movements/import?locale=en`);
      await expect(page.getByRole("main").getByRole("button", { name: "Add account" })).toBeVisible();
      await expect(page.getByRole("button", { name: "Add movement" })).toHaveCount(0);

      // Chromium logs the interception's 500 as a console error: it is the one this test provokes.
      diagnostics.allowConsoleError(/Failed to load resource/i, 3);
      await page.route("**/financial-years", (route) => route.fulfill({ status: 500, contentType: "application/json", body: JSON.stringify({ error: { code: "BOOM" } }) }));
      await page.goto(movementsUrl(world.main.id));
      await expect(page.getByRole("heading", { name: "Movements did not load" })).toBeVisible(firstCompile);
      await page.unroute("**/financial-years");
      await page.getByRole("button", { name: "Try again" }).click();
      await expect(page.getByRole("button", { name: "Add movement" })).toBeVisible(firstCompile);
      await context.close();
    });

    test("import: preview, change a column, import, and the tray", async ({ browserWithDiagnostics: browser }) => {
      const { context, page } = await open(browser);
      await page.goto(`/business/${world.ready.id}/movements/import?locale=en`, { timeout: 90_000 });
      const step1 = page.getByRole("region", { name: "Statement file" });
      const step2 = page.getByRole("region", { name: "Check what we understood" });
      const tray = page.getByRole("region", { name: /^Lines to review \(\d+\)$/ });
      await expect(step1).toBeVisible(firstCompile);
      // Nothing was imported in this visit: the lines left from before are a tap away.
      await expect(tray).toHaveCount(0);
      await expect(page.getByRole("link", { name: "See the lines to review" })).toHaveAttribute("href", `/business/${world.ready.id}/movements/review?locale=en`);

      // A fourth column gives the date column somewhere else to point at without two items sharing a column.
      const file = { name: "statement.csv", mimeType: "text/csv", buffer: Buffer.from(["Date,Description,Amount,Notes", `02/03/${YEAR},Coffee Co,-4.50,a`, `03/03/${YEAR},Bank fee,-7.50,b`, `04/03/${YEAR},Card takings,120.00,c`, `05/03/${YEAR},Customer refund,25.00,d`].join("\r\n"), "utf8") };
      await page.locator("#statement-file").setInputFiles(file);
      await expect(step2).toContainText("4 new lines to import", firstCompile);
      await expect(page.getByRole("heading", { name: "Check what we understood" })).toBeFocused();

      // Changing a column asks for a new preview, and does not move focus away from the control.
      const repreview = page.waitForResponse((response) => response.url().includes("/statement-imports/preview") && response.request().method() === "POST");
      await step2.getByText("Change the columns").click();
      await step2.getByLabel("Date column").selectOption({ label: "Notes" });
      await repreview;
      await step2.getByLabel("Date column").selectOption({ label: "Date" });
      await expect(step2).toContainText("4 new lines to import");
      await expect(step2.getByLabel("Date column")).toHaveValue("0");

      await step2.getByRole("button", { name: "Import 4 lines" }).click();
      await expect(page.locator("#main").getByRole("status").filter({ hasText: "4 lines imported." })).toBeVisible();
      await expect(step2).toHaveCount(0);
      await expect(tray.getByRole("listitem")).toHaveCount(4);

      // The same file again: nothing is new, so there is no button and it says why.
      await page.locator("#statement-file").setInputFiles(file);
      await expect(step2).toContainText("You already have all of these.");
      await expect(step2.getByRole("button", { name: /^Import/ })).toHaveCount(0);
      await context.close();
    });

    test("lines to review: choose a category, confirm the proposal, delete asks first", async ({ browserWithDiagnostics: browser }) => {
      const { context, page } = await open(browser);
      await page.goto(`/business/${world.ready.id}/movements/review?locale=en`, { timeout: 90_000 });
      const rows = page.getByTestId("review-line");
      await expect(rows).toHaveCount(4, firstCompile);

      const fee = rows.filter({ hasText: "Bank fee" });
      // Only the open row shows its controls.
      await expect(page.getByLabel("What is it?")).toHaveCount(0);
      await openLine(fee);
      await fee.getByLabel("What is it?").fill("Premises");
      await fee.getByRole("group", { name: "Categories", exact: true }).getByRole("button", { name: "Premises", exact: true }).click();
      await expect(rows).toHaveCount(3, firstCompile);
      await expect(page.getByTestId("review-filed")).toContainText("Premises");
      // The keyboard lands on the row now at that place.
      await expect.poll(() => page.evaluate(() => document.activeElement?.closest("[data-testid='review-line']") !== null)).toBe(true);

      // "Coffee Co" has its answer marked because it was categorised by hand before.
      const coffee = rows.filter({ hasText: "Coffee Co" });
      await expect(coffee.getByTestId("review-answer")).toContainText("Premises");
      await expect(coffee.getByTestId("review-answer")).toContainText("Same as last time");
      await coffee.getByRole("button", { name: /^Confirm/ }).click();
      await expect(coffee).toHaveCount(0, firstCompile);

      const dialog = page.getByRole("dialog");
      const takings = rows.filter({ hasText: "Card takings" });
      await openLine(takings);
      await takings.getByRole("button", { name: /^Delete the line/ }).click();
      await expect(dialog).toContainText("Delete this statement line?");
      await expect(dialog).toContainText("Card takings");
      await dialog.getByRole("button", { name: "Cancel" }).click();
      await expect(takings).toHaveCount(1);
      await takings.getByRole("button", { name: /^Delete the line/ }).click();
      await dialog.getByRole("button", { name: "Delete the line", exact: true }).click();
      await expect(takings).toHaveCount(0, firstCompile);
      await expectToast(page, "Line deleted.");
      await context.close();
    });

    test("import: a file over 1 MB and a malformed file show their error under the file button", async ({ browserWithDiagnostics: browser, diagnostics }) => {
      const { context, page } = await open(browser);
      diagnostics.allowConsoleError(/Failed to load resource/i, 3);
      await page.goto(`/business/${world.ready.id}/movements/import?locale=en`, { timeout: 90_000 });
      const step1 = page.getByRole("region", { name: "Statement file" });
      await expect(step1).toBeVisible(firstCompile);
      await page.locator("#statement-file").setInputFiles({ name: "big.csv", mimeType: "text/csv", buffer: Buffer.alloc(1024 * 1024 + 10, "a") });
      await expect(step1.getByRole("alert")).toContainText("This file is too big");
      await page.locator("#statement-file").setInputFiles({ name: "broken.csv", mimeType: "text/csv", buffer: Buffer.from("Date,Description,Amount\r\n\"never closed,1.00\r\n") });
      await expect(step1.getByRole("alert")).toContainText("This file is not a valid CSV");
      await expect(step1.getByRole("button", { name: "Change file" })).toBeVisible();
      await context.close();
    });
  });
}
