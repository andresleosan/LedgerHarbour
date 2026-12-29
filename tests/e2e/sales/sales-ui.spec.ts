import type { Browser, Page } from "@playwright/test";

import { formatMoney } from "../../../src/ui/format";
import { expect, test, type DiagnosticBrowser } from "../fixtures";
import { browserApiRequest } from "../helpers/browser-api";
import { apiCall, NAV_TIMEOUT, seed, type Actor, type Ids } from "../helpers/design-seed";
import { stepTo } from "../helpers/form-steps";
import { collectGates, expectToast, runUiGates } from "../helpers/ui-gates";
import { ceiling, upTo } from "../helpers/ceilings";

/**
 * Sales and invoice detail on the shared primitives: the UI gates of the plan (9.2) and the function checks (9.3).
 * One seeded business ("Harbour Bakes": GST registered, three invoices with one overdue, takings) and one empty one.
 * The gate tests run first, on the seed as it was made; the function tests change it afterwards.
 */
// The tests share one seed and run in file order on one worker; a failure does not stop the ones after it.

const firstCompile = { timeout: 90_000 };
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const MOBILE_UA = "Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/126.0.6478.153 Mobile/15E148 Safari/604.1";
const ANDROID_UA = "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Mobile Safari/537.36";
const VIEWPORTS = {
  390: { width: 390, height: 844, mobile: true, userAgent: MOBILE_UA },
  412: { width: 412, height: 915, mobile: true, userAgent: ANDROID_UA },
  1280: { width: 1280, height: 800, mobile: false, userAgent: undefined },
} as const;
type Width = keyof typeof VIEWPORTS;

let ids: Ids;
const states = {} as Record<Actor, string>;

test.beforeAll(async ({ browser }: { browser: Browser }) => {
  test.setTimeout(upTo(ceiling.s240, ceiling.s120));
  ids = await seed(browser, states, `sales${Date.now().toString(36).slice(-5)}`);
  expect(ids.A, "seeded business").toBeTruthy();
  expect(ids.salesInvoiceId, "seeded invoice").toBeTruthy();
});

async function open(browser: DiagnosticBrowser, width: Width, who: Actor = "owner") {
  const viewport = VIEWPORTS[width];
  const context = await browser.newContext({
    storageState: JSON.parse(states[who]),
    viewport: { width: viewport.width, height: viewport.height }, userAgent: viewport.userAgent, isMobile: viewport.mobile, hasTouch: viewport.mobile, deviceScaleFactor: 1,
  });
  await context.addInitScript(() => {
    document.addEventListener("DOMContentLoaded", () => {
      const style = document.createElement("style");
      style.textContent = "nextjs-portal { display: none !important; }";
      document.head.appendChild(style);
    });
  });
  return { context, page: await context.newPage() };
}

const today = () => new Date().toLocaleDateString("en-CA");

/** Every request that is not a GET, so a test can say what a click sent (and that a cancelled dialog sent nothing). */
function captureWrites(page: Page) {
  const writes: Array<{ method: string; path: string; body: any }> = [];
  page.on("request", (request) => {
    const path = new URL(request.url()).pathname;
    if (request.method() === "GET" || !path.startsWith("/api/")) return;
    const raw = request.postData();
    writes.push({ method: request.method(), path, body: raw ? JSON.parse(raw) : null });
  });
  return writes;
}

const tabUrl = (id: string, tab: string | null, locale = "en") => `/business/${id}/sales?${tab ? `tab=${tab}&` : ""}locale=${locale}`;

interface Target { name: string; url: string; ready: (page: Page) => Promise<void> }

/** The form that records one is a button above the list, already open only when there was nothing in it. */
async function openRecordForm(page: Page, summary: "Record takings" | "Record a payout") {
  const form = page.locator("details").filter({ has: page.locator("summary", { hasText: summary }) });
  await expect(form).toBeVisible(firstCompile);
  await page.waitForLoadState("networkidle");
  if ((await form.getAttribute("open")) === null) await form.locator("summary").first().click();
  await expect(form).toHaveAttribute("open", "");
  return form;
}

function targets(locale: "en" | "es" = "en"): Target[] {
  const es = locale === "es";
  return [
    { name: "invoices", url: tabUrl(ids.A, null, locale), ready: (page) => expect(page.getByText("INV-0001").first()).toBeVisible(firstCompile) },
    { name: "takings", url: tabUrl(ids.A, "takings", locale), ready: (page) => expect(page.locator("summary", { hasText: es ? "Anotar cobros" : "Record takings" })).toBeVisible(firstCompile) },
    { name: "payouts", url: tabUrl(ids.A, "payouts", locale), ready: (page) => expect(page.locator("summary", { hasText: es ? "Anotar un pago" : "Record a payout" })).toBeVisible(firstCompile) },
    { name: "written off", url: tabUrl(ids.A, "writtenOff", locale), ready: (page) => expect(page.getByRole("heading", { name: es ? "Nada dado de baja" : "Nothing written off" })).toBeVisible(firstCompile) },
    { name: "invoice detail", url: `/business/${ids.A}/sales/invoices/${ids.salesInvoiceId}?locale=${locale}`, ready: (page) => expect(page.getByRole("heading", { name: es ? "¿Algo va mal con esta factura?" : "Something wrong with this invoice?" })).toBeVisible(firstCompile) },
    { name: "empty business", url: `/business/${ids.empty}/sales?locale=${locale}`, ready: (page) => expect(page.locator("#new-invoice[open] summary", { hasText: es ? "Nueva factura" : "New invoice" })).toBeVisible(firstCompile) },
  ];
}

async function gate(page: Page, width: Width, locale: "en" | "es" = "en") {
  const h1 = (await page.locator("h1").first().innerText()).trim();
  await expect(page).toHaveTitle(new RegExp(`^${h1.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`));
  const wide = await page.evaluate((limit) => [...document.querySelectorAll("body *")].filter((el) => { const clipped = (node: Element | null): boolean => !!node && node !== document.body && (getComputedStyle(node).overflowX !== "visible" || getComputedStyle(node).position === "fixed" || clipped(node.parentElement)); return el.getBoundingClientRect().right > limit + 1 && !clipped(el) && el.checkVisibility(); }).slice(0, 6).map((el) => `${el.tagName.toLowerCase()}.${String((el as HTMLElement).className).slice(0, 40)} right=${Math.round(el.getBoundingClientRect().right)}`), width);
  expect(wide, `elements past the right edge at ${width}px`).toEqual([]);
  if (width === 412) {
    const report = await collectGates(page, width);
    expect(report.overflow.scrollWidth, `horizontal overflow at ${width}px`).toBeLessThanOrEqual(width);
    return;
  }
  await runUiGates(page, width, { locale, wholePage: true });
}

for (const width of [390, 412, 1280] as const) {
  test(`gates: every sales page has no overflow, 44 px targets, 16 px inputs and no raw text at ${width}`, async ({ browserWithDiagnostics: browser }) => {
    const { context, page } = await open(browser, width);
    for (const target of targets()) {
      await page.goto(target.url, { timeout: NAV_TIMEOUT });
      await expect(page.locator("h1"), target.name).toHaveCount(1, firstCompile);
      await target.ready(page);
      await gate(page, width);
    }
    await context.close();
  });
}

for (const width of [390, 1280] as const) {
  test(`gates: the forms and disclosures, opened one by one, still fit at ${width}`, async ({ browserWithDiagnostics: browser }) => {
    const { context, page } = await open(browser, width);

    await page.goto(tabUrl(ids.A, null), { timeout: NAV_TIMEOUT });
    await page.locator("summary", { hasText: "New invoice" }).click({ timeout: 90_000 });
    await page.getByLabel("Customer name").fill("Acme Bakery Ltd");
    const invoice = page.locator("#new-invoice");
    await (await stepTo(invoice, invoice.getByRole("button", { name: "Add another line" }))).click();
    await expect(page.getByText("Line 2", { exact: true })).toBeVisible();
    await gate(page, width);

    await page.goto(tabUrl(ids.A, "takings"), { timeout: NAV_TIMEOUT });
    const takings = await openRecordForm(page, "Record takings");
    await takings.getByRole("button", { name: "Add tips, a deposit or another way of paying" }).click();
    await takings.getByLabel("Paid by").selectOption("cash");
    await takings.getByLabel("Amount taken, GST included").fill("20");
    await takings.getByLabel("Type").selectOption("service_charge");
    await expect(page.getByText("Is the service charge compulsory?")).toBeVisible();
    await gate(page, width);
    await takings.getByText("Yes", { exact: true }).click();
    await takings.getByLabel(/^How /).first().fill("Shared equally");
    await expect(takings.getByLabel("Cash account")).toBeVisible();
    await gate(page, width);

    await page.goto(tabUrl(ids.A, "payouts"), { timeout: NAV_TIMEOUT });
    await page.locator("summary", { hasText: "Import a payout report" }).click({ timeout: 90_000 });
    await expect(page.getByLabel("CSV file")).toBeVisible();
    await gate(page, width);

    await page.goto(`/business/${ids.A}/sales/invoices/${ids.salesInvoiceId}?locale=en`, { timeout: NAV_TIMEOUT });
    for (const question of ["The customer is owed a refund or a discount", "I sent this by mistake", "The customer will not pay"]) {
      await page.locator("summary", { hasText: question }).click({ timeout: 90_000 });
      await expect(page.locator('details[name="invoice-action"][open]')).toHaveCount(1);
      await gate(page, width);
    }
    await context.close();
  });
}

test("gates in Spanish at 390: no overflow, html lang es and the Spanish headings", async ({ browserWithDiagnostics: browser }) => {
  const { context, page } = await open(browser, 390);
  for (const target of targets("es")) {
    await page.goto(target.url, { timeout: NAV_TIMEOUT });
    await expect(page.locator("h1"), target.name).toHaveCount(1, firstCompile);
    await target.ready(page);
    await runUiGates(page, 390, { locale: "es", wholePage: true });
  }
  await page.goto(tabUrl(ids.A, null, "es"), { timeout: NAV_TIMEOUT });
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Ventas");
  await expect(page.getByRole("tab", { name: "Cobros en caja" })).toBeVisible();
  await expect(page.getByText(/^Venció el /).first()).toBeVisible();
  await context.close();
});

test("tabs: four tabs, keyboard, the tab in the URL with the locale, and Back from an invoice returns to Written off", async ({ browserWithDiagnostics: browser }) => {
  const { context, page } = await open(browser, 1280);

  // A written-off invoice to open from the Written off tab.
  await page.goto(tabUrl(ids.A, null), { timeout: NAV_TIMEOUT });
  const base = `/api/businesses/${ids.A}/sales/invoices`;
  const made = await apiCall(page, "invoice to write off", base, "POST", { customerName: "Gone Quiet Ltd", issueDate: `2026-11-01`, lines: [{ description: "Catering", quantity: "1", netPence: 30000, gstTreatment: "standard" }] });
  expect(made.ok).toBe(true);
  const written = await apiCall(page, "write off", `${base}/${made.json.id}/write-off`, "POST", { date: today() });
  expect(written.ok).toBe(true);
  await page.reload();

  for (const name of ["Invoices", "Takings", "Card payouts", "Written off"]) await expect(page.getByRole("tab", { name })).toBeVisible(firstCompile);
  await expect(page.getByRole("tab", { name: "Invoices" })).toHaveAttribute("aria-selected", "true");
  await page.getByRole("tab", { name: "Invoices" }).focus();
  await page.keyboard.press("ArrowRight");
  await expect(page.getByRole("tab", { name: "Takings" })).toHaveAttribute("aria-selected", "true");
  await expect(page).toHaveURL(/tab=takings/);

  await page.goto(tabUrl(ids.A, "payouts"), { timeout: NAV_TIMEOUT });
  await expect(page.getByRole("tab", { name: "Card payouts" })).toHaveAttribute("aria-selected", "true", firstCompile);
  await expect(page.getByRole("tabpanel")).toHaveAttribute("aria-labelledby", "tab-payouts");

  await page.getByRole("tab", { name: "Written off" }).click();
  await expect(page).toHaveURL(/tab=writtenOff/);
  await expect(page).toHaveURL(/locale=en/);
  await expect(page.getByRole("row").filter({ hasText: "Gone Quiet Ltd" })).toBeVisible(firstCompile);
  await page.getByRole("link", { name: /^Open INV-/ }).first().click();
  await expect(page.getByRole("heading", { level: 1 })).toContainText("Invoice INV-", firstCompile);
  await expect(page.getByText("Written off on")).toBeVisible();
  await page.goBack();
  await expect(page.getByRole("tab", { name: "Written off" })).toHaveAttribute("aria-selected", "true", firstCompile);

  // Which one opens by itself depends on the business, so the one chosen is always in the address.
  await page.getByRole("tab", { name: "Invoices" }).click();
  await expect(page).toHaveURL(/tab=invoices/);
  await expect(page).toHaveURL(/locale=en/);
  await context.close();
});

test("list: the seeded invoice shows its facts inside the viewport at 390, View and PDF links, one Overdue, and the owed total", async ({ browserWithDiagnostics: browser }) => {
  const { context, page } = await open(browser, 390);
  await page.goto(tabUrl(ids.A, null), { timeout: NAV_TIMEOUT });
  const row = page.getByRole("row").filter({ hasText: "INV-0003" });
  await expect(row).toBeVisible(firstCompile);
  for (const fact of ["Parish of St Helier", "No due date", "£"]) await expect(row).toContainText(fact);
  for (const locator of [row, row.getByRole("link", { name: /^View INV-0003/ }), row.getByRole("link", { name: /^PDF INV-0003/ })]) {
    const box = (await locator.boundingBox())!;
    expect(box.x, "left edge").toBeGreaterThanOrEqual(0);
    expect(box.x + box.width, "right edge").toBeLessThanOrEqual(390);
  }
  const pdf = row.getByRole("link", { name: /^PDF INV-0003/ });
  await expect(pdf).toHaveAttribute("target", "_blank");
  expect(await pdf.getAttribute("href")).toMatch(/\/pdf$/);
  await expect(page.getByText(/^Overdue since /)).toHaveCount(1);
  const late = page.getByRole("row").filter({ hasText: "INV-0001" });
  await expect(late).toContainText("Overdue since ");
  // What is overdue goes first.
  await expect(page.getByRole("row").filter({ hasText: /INV-\d{4}/ }).first()).toContainText("INV-0001");

  const listed = JSON.parse((await browserApiRequest(page, `/api/businesses/${ids.A}/sales/invoices`)).body) as Array<{ serialNumber: number; outstandingPence: number }>;
  const owed = listed.reduce((sum, invoice) => sum + invoice.outstandingPence, 0);
  await expect(page.getByText(`Still owed to you: ${formatMoney(owed)}`)).toBeVisible();
  const overdue = listed.find((invoice) => invoice.serialNumber === 1)!.outstandingPence;
  await expect(page.getByText(`${formatMoney(overdue)} overdue`)).toBeVisible();
  await context.close();
});

test("create invoice: one key per invoice, the same key on a retry after a failure, a new key after success", async ({ browserWithDiagnostics: browser, diagnostics }) => {
  diagnostics.allowConsoleError(/Failed to load resource/, 2);
  const { context, page } = await open(browser, 1280);
  const writes = captureWrites(page);
  let failed = 0;
  await page.route("**/api/businesses/*/sales/invoices", async (route) => {
    if (route.request().method() === "POST" && failed++ === 0) await route.fulfill({ status: 500, contentType: "application/json", body: JSON.stringify({ error: { code: "BOOM" } }) });
    else await route.continue();
  });

  await page.goto(tabUrl(ids.A, null), { timeout: NAV_TIMEOUT });
  await page.locator("summary", { hasText: "New invoice" }).click({ timeout: 90_000 });
  await page.getByLabel("Customer name").fill("Acme Bakery Ltd");
  await page.getByLabel("Description").first().fill("Sourdough, one week");
  await page.getByLabel("Amount before GST").first().fill("120.50");
  await expect(page.getByText("Before GST £120.50 + GST £6.03 = £126.53")).toBeVisible();
  await page.getByRole("button", { name: "Create invoice" }).click();
  await expect(page.getByRole("alert").filter({ hasText: "Something went wrong and nothing was saved." })).toBeVisible();
  await page.getByRole("button", { name: "Create invoice" }).click();
  // It opens on its own page, ready to be sent.
  await expect(page.getByText(/^Invoice INV-\d{4} is ready\. .* Acme Bakery Ltd\.$/)).toBeVisible(firstCompile);
  await expect(page.getByRole("heading", { level: 2, name: "£126.53 still owed" })).toBeVisible();

  const creates = writes.filter((entry) => entry.method === "POST" && entry.path.endsWith("/sales/invoices"));
  expect(creates).toHaveLength(2);
  expect(creates[0].body.clientKey).toMatch(UUID);
  expect(creates[1].body.clientKey, "a retry sends the same key").toBe(creates[0].body.clientKey);
  expect(creates[1].body).toMatchObject({ customerName: "Acme Bakery Ltd", issueDate: today(), lines: [{ description: "Sourdough, one week", netPence: 12050 }] });

  // Back on the list, it is there and the form is empty for the next one.
  await page.goto(tabUrl(ids.A, null), { timeout: NAV_TIMEOUT });
  await expect(page.getByRole("row").filter({ hasText: "Acme Bakery Ltd" })).toContainText("£126.53", firstCompile);
  await page.locator("summary", { hasText: "New invoice" }).click();
  await expect(page.getByLabel("Customer name")).toHaveValue("");
  await page.getByLabel("Customer name").fill("Second Customer Ltd");
  await page.getByLabel("Description").first().fill("Rolls");
  await page.getByLabel("Amount before GST").first().fill("10");
  await page.getByRole("button", { name: "Create invoice" }).click();
  await expect(page.getByText(/^Invoice INV-\d{4} is ready\. .* Second Customer Ltd\.$/)).toBeVisible(firstCompile);
  const third = writes.filter((entry) => entry.method === "POST" && entry.path.endsWith("/sales/invoices"));
  expect(third).toHaveLength(3);
  expect(third[2].body.clientKey, "a second invoice sends a different key").not.toBe(creates[0].body.clientKey);
  expect(third[2].body.clientKey).toMatch(UUID);
  await context.close();
});

test("takings: key renewed after success, Escape sends nothing, confirming cancels, the day stays with what is left", async ({ browserWithDiagnostics: browser }) => {
  const { context, page } = await open(browser, 1280);
  const writes = captureWrites(page);
  await page.goto(tabUrl(ids.A, "takings"), { timeout: NAV_TIMEOUT });
  await openRecordForm(page, "Record takings");
  const amount = page.getByLabel("Card, GST included");
  await amount.fill("50");
  await page.getByRole("button", { name: "Record £50.00", exact: true }).click();
  await expectToast(page, /^Takings of .* recorded: £50\.00\.$/);
  await amount.fill("61.25");
  await page.getByRole("button", { name: "Record £61.25", exact: true }).click();
  // One line for the day, with both inside.
  const dayRow = page.getByRole("listitem").filter({ hasText: "£111.25" });
  await expect(dayRow).toBeVisible(firstCompile);
  await dayRow.getByRole("button").first().click();
  await expect(dayRow.getByRole("listitem").filter({ hasText: "£61.25" })).toBeVisible();
  const saves = writes.filter((entry) => entry.method === "POST" && entry.path.endsWith("/sales/takings"));
  expect(saves).toHaveLength(2);
  expect(saves[0].body.clientKey).toMatch(UUID);
  expect(saves[0].body.rows).toEqual([{ method: "card", kind: "sales", grossPence: 5000 }]);
  expect(saves[1].body.clientKey, "renewed after a success").not.toBe(saves[0].body.clientKey);

  const row = page.getByRole("listitem").getByRole("listitem").filter({ hasText: "£50.00" });
  await row.getByRole("button", { name: /^Cancel takings/ }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByRole("heading")).toContainText("£50.00");
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  expect(writes.filter((entry) => entry.path.endsWith("/void"))).toHaveLength(0);

  await row.getByRole("button", { name: /^Cancel takings/ }).click();
  await dialog.getByRole("button", { name: "Cancel takings", exact: true }).click();
  await expectToast(page, "Takings cancelled.");
  const voids = writes.filter((entry) => entry.path.endsWith("/void"));
  expect(voids).toHaveLength(1);
  expect(voids[0]).toMatchObject({ method: "POST", body: {} });
  await expect(row).toContainText("Cancelled");
  await expect(page.getByRole("listitem").filter({ has: page.getByRole("list") }).filter({ hasText: "£50.00" })).toContainText("Card £61.25");
  await context.close();
});

test("payouts: the exact request body, a live preview, an inline import result and a confirmed cancel", async ({ browserWithDiagnostics: browser }) => {
  const { context, page } = await open(browser, 1280);
  const writes = captureWrites(page);
  await page.goto(tabUrl(ids.A, "payouts"), { timeout: NAV_TIMEOUT });
  const record = await openRecordForm(page, "Record a payout");
  await record.getByLabel("Card provider").fill("Square");
  await record.getByLabel("Card sales before fees").fill("100");
  await record.getByLabel("Fees taken").fill("2.50");
  await expect(page.getByText("You should receive: £97.50")).toBeVisible();
  await record.getByLabel("Refunds").fill("10");
  await expect(page.getByText("You should receive: £87.50")).toBeVisible();
  await record.getByRole("button", { name: "Record payout" }).click();
  await expectToast(page, "Square payout recorded. You should receive £87.50.");
  const saved = writes.filter((entry) => entry.method === "POST" && entry.path.endsWith("/sales/settlements"));
  expect(saved).toHaveLength(1);
  expect(Object.keys(saved[0].body).sort()).toEqual(["clientKey", "date", "feesPence", "grossPence", "provider", "refundsPence"]);
  expect(saved[0].body).toEqual({ clientKey: expect.stringMatching(UUID), date: today(), provider: "Square", grossPence: 10000, feesPence: 250, refundsPence: 1000 });

  await record.getByLabel("Card provider").fill("Square");
  await record.getByLabel("Reference (optional)").fill("REF-9");
  await record.getByLabel("Card sales before fees").fill("20");
  await record.getByRole("button", { name: "Record payout" }).click();
  await expectToast(page, "Square payout recorded. You should receive £20.00.");
  const withReference = writes.filter((entry) => entry.method === "POST" && entry.path.endsWith("/sales/settlements"));
  expect(Object.keys(withReference[1].body).sort()).toEqual(["clientKey", "date", "feesPence", "grossPence", "provider", "reference", "refundsPence"]);
  expect(withReference[1].body.clientKey, "another payout, another key").not.toBe(saved[0].body.clientKey);

  const importer = page.locator("details").filter({ has: page.locator("summary", { hasText: "Import a payout report" }) });
  await importer.locator("summary").click();
  await importer.getByLabel("Card provider").fill("Square");
  await importer.getByLabel("CSV file").setInputFiles({ name: "report.csv", mimeType: "text/csv", buffer: Buffer.from("date,gross,reference\n2026-12-01,50.00,IMP-1\n") });
  await importer.getByRole("button", { name: "Import report" }).click();
  await expect(importer.getByText("Payouts recorded: 1.")).toBeVisible();
  const imports = writes.filter((entry) => entry.path.endsWith("/settlements/import"));
  expect(imports).toHaveLength(1);
  expect(Object.keys(imports[0].body).sort()).toEqual(["csv", "provider"]);

  await page.getByRole("listitem").filter({ hasText: "£20.00" }).getByRole("button").first().click();
  const row = page.getByRole("listitem").filter({ hasText: "REF-9" });
  await row.getByRole("button", { name: /^Cancel payout/ }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByRole("heading")).toContainText("Square");
  await page.keyboard.press("Escape");
  expect(writes.filter((entry) => entry.path.endsWith("/void"))).toHaveLength(0);
  await row.getByRole("button", { name: /^Cancel payout/ }).click();
  await dialog.getByRole("button", { name: "Cancel payout", exact: true }).click();
  await expectToast(page, "Payout cancelled.");
  expect(writes.filter((entry) => entry.path.endsWith("/void"))).toHaveLength(1);
  await context.close();
});

test("a failed list shows an alert with Try again, and the record forms stay available", async ({ browserWithDiagnostics: browser, diagnostics }) => {
  diagnostics.allowConsoleError(/Failed to load resource/, 8);
  const { context, page } = await open(browser, 1280);
  const refuse = async (route: import("@playwright/test").Route) => {
    if (route.request().method() === "GET") await route.fulfill({ status: 500, contentType: "application/json", body: JSON.stringify({ error: { code: "BOOM" } }) });
    else await route.continue();
  };
  await page.route("**/api/businesses/*/sales/invoices", refuse);
  await page.route("**/api/businesses/*/sales/takings", refuse);

  await page.goto(tabUrl(ids.A, null), { timeout: NAV_TIMEOUT });
  const alert = page.getByRole("alert").filter({ hasText: "We could not load your sales." });
  await expect(alert).toBeVisible(firstCompile);
  await expect(alert.getByRole("button", { name: "Try again" })).toBeVisible();
  // The new invoice form does not wait for the list.
  await expect(page.locator("summary", { hasText: "New invoice" })).toBeVisible();

  await page.getByRole("tab", { name: "Takings" }).click();
  await expect(page.getByRole("alert").filter({ hasText: "We could not load your sales." })).toBeVisible(firstCompile);
  await expect(page.locator("summary", { hasText: "Record takings" })).toBeVisible();
  await expect(page.getByLabel("Card, GST included")).toBeVisible();

  await page.unroute("**/api/businesses/*/sales/takings", refuse);
  await page.unroute("**/api/businesses/*/sales/invoices", refuse);
  await page.getByRole("button", { name: "Try again" }).click();
  await expect(page.getByRole("listitem").filter({ hasText: "£542.00" })).toBeVisible(firstCompile);
  await page.getByRole("tab", { name: "Invoices" }).click();
  await page.getByRole("button", { name: "Try again" }).click();
  await expect(page.getByRole("row").filter({ hasText: "INV-0001" })).toBeVisible(firstCompile);
  await context.close();
});

test("invoice detail: three closed disclosures that close each other, a write-off dialog, and a credit note with no amount", async ({ browserWithDiagnostics: browser }) => {
  const { context, page } = await open(browser, 1280);
  const writes = captureWrites(page);
  await page.goto(`/business/${ids.A}/sales/invoices/${ids.salesInvoiceId}?locale=en`, { timeout: NAV_TIMEOUT });
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Invoice INV-0001", firstCompile);
  const disclosures = page.locator('details[name="invoice-action"]');
  await expect(disclosures).toHaveCount(3);
  await expect(page.locator('details[name="invoice-action"][open]')).toHaveCount(0);
  // How it becomes paid is told where it is asked, already open because it is overdue.
  await expect(page.getByText("import the statement, and when the payment shows in To review, choose this invoice.")).toBeVisible();
  await expect(page.getByRole("link", { name: "Import statement" })).toHaveAttribute("href", /\/movements\/import\?locale=en$/);
  await expect(page.getByRole("link", { name: "See the bank lines" })).toHaveAttribute("href", /\/movements\/review\?locale=en$/);
  await expect(page.getByRole("link", { name: /^Open the PDF/ })).toHaveAttribute("target", "_blank");

  await page.locator("summary", { hasText: "I sent this by mistake" }).click();
  await page.locator("summary", { hasText: "The customer will not pay" }).click();
  await expect(page.locator('details[name="invoice-action"][open]')).toHaveCount(1);
  await expect(page.getByLabel("Write-off date")).toBeVisible();

  await page.getByRole("button", { name: /^Write off £/ }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByRole("heading")).toContainText("INV-0001");
  await expect(dialog.getByRole("heading")).toContainText("£");
  await dialog.getByRole("button", { name: "Keep it" }).click();
  await expect(dialog).toBeHidden();
  expect(writes, "a cancelled dialog sends nothing").toEqual([]);

  await page.locator("summary", { hasText: "The customer is owed a refund or a discount" }).click();
  await expect(page.locator('details[name="invoice-action"][open]')).toHaveCount(1);
  // It starts on a part, and with no amount it asks for one: only «All of it» takes off the whole invoice.
  await expect(page.getByRole("radio", { name: "Part of it" })).toBeChecked();
  await page.getByRole("button", { name: "Issue credit note" }).click();
  await expect(page.getByLabel(/^Amount to take off/)).toHaveAttribute("aria-invalid", "true");
  await expect(dialog).toBeHidden();
  expect(writes, "with no amount nothing is sent").toEqual([]);
  await page.getByText(/^All of it \(£/).click();
  await expect(page.getByRole("radio", { name: /^All of it \(£/ })).toBeChecked();
  await page.getByRole("button", { name: "Issue credit note" }).click();
  // It says how much first.
  await page.getByRole("dialog").getByRole("button", { name: "Issue credit note" }).click();
  // Credit notes take the business's next number, after the invoices issued so far.
  await expectToast(page, /Credit note CN-\d{4} issued for £/);
  await expect(page.getByText("Taken off by credit notes")).toBeVisible(firstCompile);
  await expect(page.getByRole("heading", { level: 1 })).toBeFocused();
  expect(writes).toHaveLength(1);
  expect(writes[0].path).toMatch(/\/sales\/invoices\/[^/]+\/credit-notes$/);
  expect(writes[0].body).toEqual({ clientKey: expect.stringMatching(UUID), date: today() });
  await context.close();
});

test("a viewer sees the read-only notice on first paint, no write controls, and sends nothing but GET", async ({ browserWithDiagnostics: browser }) => {
  // The seeded invitee is an accountant (cannot edit finance). Accept the invitation first.
  const invitee = await open(browser, 1280, "invitee");
  await invitee.page.goto(`${ids.invitePath}${ids.invitePath.includes("?") ? "&" : "?"}locale=en`, { timeout: NAV_TIMEOUT });
  await invitee.page.getByRole("button", { name: "Accept" }).click();
  // Accepting opens the business.
  await expect(invitee.page).toHaveURL(new RegExp(`/business/${ids.A}\\?`), firstCompile);
  await expect(invitee.page.locator("#main h1")).toBeAttached(firstCompile);
  const accepted = JSON.stringify(await invitee.context.storageState());
  await invitee.context.close();

  // First paint: with scripts switched off, only the server's HTML is there.
  const bare = await browser.newContext({ storageState: JSON.parse(accepted), javaScriptEnabled: false });
  const server = await bare.newPage();
  await server.goto(tabUrl(ids.A, null), { timeout: NAV_TIMEOUT });
  // The page streams in: without scripts the notice is in the HTML but is not moved into place, so it is counted, not seen.
  await expect(server.getByText("You can look at this, but not change it.")).toHaveCount(1);
  await expect(server.locator("summary", { hasText: "New invoice" })).toHaveCount(0);
  await bare.close();

  const viewer = await browser.newContext({ storageState: JSON.parse(accepted), viewport: { width: 1280, height: 800 } });
  const page = await viewer.newPage();
  const writes = captureWrites(page);
  await page.goto(tabUrl(ids.A, null), { timeout: NAV_TIMEOUT });
  await expect(page.getByText("INV-0001").first()).toBeVisible(firstCompile);
  await expect(page.getByText("You can look at this, but not change it.")).toBeVisible();
  await expect(page.getByRole("button", { name: "Create invoice" })).toHaveCount(0);
  await expect(page.locator("summary", { hasText: "New invoice" })).toHaveCount(0);
  await page.getByRole("tab", { name: "Takings" }).click();
  await expect(page.getByRole("listitem").filter({ hasText: "£542.00" })).toBeVisible(firstCompile);
  await expect(page.locator("summary", { hasText: "Record takings" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: /^Cancel takings/ })).toHaveCount(0);
  await page.getByRole("tab", { name: "Card payouts" }).click();
  await expect(page.getByRole("heading", { name: "Card payouts" })).toBeVisible();
  await expect(page.locator("summary", { hasText: "Record a payout" })).toHaveCount(0);

  await page.goto(`/business/${ids.A}/sales/invoices/${ids.salesInvoiceId}?locale=en`, { timeout: NAV_TIMEOUT });
  await expect(page.getByRole("heading", { level: 1 })).toContainText("INV-0001", firstCompile);
  await expect(page.getByText("You can look at this, but not change it.")).toBeVisible();
  await expect(page.getByRole("heading", { name: "Something wrong with this invoice?" })).toHaveCount(0);
  expect(writes, "a viewer's page sends only GET requests").toEqual([]);
  await viewer.close();
});
