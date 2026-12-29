/**
 * Group C function preservation for the paper pages: upload, documents, supplier invoices and suppliers
 * (plan 11.5). Each assertion is that a function still works, at 390 and at 1280. The gates (targets,
 * overflow, text size) are in gates-body.ts.
 */
import type { BrowserContext, Page } from "@playwright/test";

import { buildSyntheticTemplate } from "../../fixtures/workbook/synthetic-template";
import { expect, test, type DiagnosticBrowser } from "../fixtures";
import { relayFetches } from "../documents/relay-fetch";
import { browserApiRequest } from "../helpers/browser-api";
import { createApprovedBusiness } from "../helpers/business";
import { paperHref } from "../helpers/papers";
import { openMore } from "../helpers/more-menu";
import { signIn } from "../helpers/session";
import { expectToast } from "../helpers/ui-gates";

const XLSX_TYPE = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
const firstCompile = { timeout: 90_000 };
const NAV = { timeout: 90_000 };
const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/;

const VIEWPORTS = [
  { width: 390, height: 844, mobile: true },
  { width: 1280, height: 800, mobile: false },
];

const pdf = (name: string) => ({ name, mimeType: "application/pdf", buffer: Buffer.from(`%PDF-1.7\n% ${name}\n1 0 obj\n<<>>\nendobj\nstartxref\n0\n%%EOF\n`) });

interface World { state: string; booksId: string; uploadId: string; emptyId: string; failedDocumentName: string }

async function api<T>(page: Page, url: string, method: string, data?: unknown): Promise<T> {
  const response = await browserApiRequest(page, url, data === undefined ? { method } : { method, data });
  expect(response.status, `${method} ${url}: ${response.body}`).toBeLessThan(300);
  return JSON.parse(response.body) as T;
}

/** A read invoice, corrected and, when asked, approved as not paid yet, all through the API. */
async function addInvoice(page: Page, businessId: string, headingId: string, file: string, supplier: string, number: string, approve: boolean) {
  const uploaded = await browserApiRequest(page, `/api/businesses/${businessId}/documents`, { method: "POST", multipart: { file: pdf(file) } });
  expect(uploaded.status, uploaded.body).toBe(201);
  const documentId = (JSON.parse(uploaded.body) as { id: string }).id;
  const processed = await browserApiRequest(page, `/api/documents/${documentId}/process`, { method: "POST", data: {} });
  expect(processed.status, processed.body).toBe(202);
  const listed = await api<{ documents: Array<{ id: string; invoiceId: string | null }> }>(page, `/api/businesses/${businessId}/documents`, "GET");
  const invoiceId = listed.documents.find((document) => document.id === documentId)?.invoiceId;
  expect(invoiceId).toBeTruthy();
  await api(page, `/api/invoices/${invoiceId}/review`, "PATCH", { supplier, invoiceNumber: number, coding: [{ headingId, amount: "120.00" }] });
  if (approve) await api(page, `/api/invoices/${invoiceId}/review`, "PATCH", { action: "approve", payment: { status: "unpaid" } });
  return invoiceId as string;
}

/**
 * Answers the next POSTs to the documents route from the page itself, so the browser logs no network error.
 * A step is `{ status, code }` or "hang"; once the queue is used up the real server answers.
 */
async function stubUploads(page: Page, steps: Array<{ status: number; code: string } | "hang">) {
  await page.evaluate((queue) => {
    const originalFetch = window.fetch.bind(window);
    let used = 0;
    window.fetch = async (input, init) => {
      const requestUrl = typeof input === "string" ? input : input instanceof Request ? input.url : input.toString();
      const isUpload = (init?.method ?? "GET").toUpperCase() === "POST" && /\/api\/businesses\/[^/]+\/documents$/.test(new URL(requestUrl, location.href).pathname);
      if (isUpload && used < queue.length) {
        const step = queue[used++];
        if (step === "hang") return new Promise<Response>(() => undefined);
        return new Response(JSON.stringify({ error: { code: step.code } }), { status: step.status, headers: { "Content-Type": "application/json" } });
      }
      return originalFetch(input, init);
    };
  }, steps);
}

for (const viewport of VIEWPORTS) {
  test.describe(`papers at ${viewport.width}px`, () => {
    test.describe.configure({ mode: "serial" });
    let world: World;

    test.beforeAll(async ({ browser }) => {
      const tag = `${viewport.width}${Date.now().toString(36).slice(-4)}`;
      const diagnosticBrowser = browser as unknown as DiagnosticBrowser;
      const context = await browser.newContext();
      const page = await context.newPage();
      await signIn(page, `papers-${tag}@example.com`);
      const booksId = await createApprovedBusiness(diagnosticBrowser, page, `Papers Books ${tag}`);
      const uploadId = await createApprovedBusiness(diagnosticBrowser, page, `Papers Upload ${tag}`);
      const emptyId = await createApprovedBusiness(diagnosticBrowser, page, `Papers Empty ${tag}`);

      // The books business: template, one open year, three supplier invoices (two approved and not paid, one to review),
      // one invoice that cannot be read, and one loan paper that is only filed.
      const base = `/api/businesses/${booksId}`;
      await page.goto(`/business/${booksId}/movements?locale=en`, NAV);
      const template = await browserApiRequest(page, `${base}/template`, { method: "POST", multipart: { file: { name: "accounts.xlsx", mimeType: XLSX_TYPE, buffer: await buildSyntheticTemplate() } } });
      expect(template.status, template.body).toBe(200);
      const year = new Date().getFullYear();
      await api(page, `${base}/financial-years`, "POST", { startDate: `${year}-01-01`, endDate: `${year}-12-31` });
      const headings = await api<Array<{ id: string; displayName: string }>>(page, `${base}/headings`, "GET");
      const premises = headings.find((heading) => heading.displayName === "Premises")!.id;
      // The test reader takes the supplier from a file name that starts with "supplier-": three suppliers, three contacts.
      await addInvoice(page, booksId, premises, `supplier-Alpha_Supplies-${tag}.pdf`, "Alpha Supplies", "INV-A", true);
      await addInvoice(page, booksId, premises, `supplier-Beta_Supplies-${tag}.pdf`, "Beta Supplies", "INV-B", true);
      await addInvoice(page, booksId, premises, `supplier-Gamma_Supplies-${tag}.pdf`, "Gamma Supplies", "INV-C", false);
      const failedDocumentName = `fail-reading-${tag}.pdf`;
      const failed = await browserApiRequest(page, `${base}/documents`, { method: "POST", multipart: { file: pdf(failedDocumentName) } });
      expect(failed.status, failed.body).toBe(201);
      // The reading answers 502 and leaves the document as "could not be read".
      await browserApiRequest(page, `/api/documents/${(JSON.parse(failed.body) as { id: string }).id}/process`, { method: "POST", data: {} });
      const loan = await browserApiRequest(page, `${base}/documents`, { method: "POST", multipart: { file: pdf(`loan-agreement-${tag}.pdf`), documentType: "loan", documentYear: "2025" } });
      expect(loan.status, loan.body).toBe(201);

      world = { state: JSON.stringify(await context.storageState()), booksId, uploadId, emptyId, failedDocumentName };
      await context.close();
    });

    async function open(browser: DiagnosticBrowser): Promise<{ context: BrowserContext; page: Page }> {
      const context = await browser.newContext({
        storageState: JSON.parse(world.state), viewport: { width: viewport.width, height: viewport.height }, isMobile: viewport.mobile, hasTouch: viewport.mobile, deviceScaleFactor: 1,
      });
      return { context, page: await context.newPage() };
    }
    const url = (businessId: string, path: string, locale = "en") => `/business/${businessId}${path}${path.includes("?") ? "&" : "?"}locale=${locale}`;
    const main = (page: Page) => page.locator("#main");
    const queueRow = (page: Page, name: string) => page.getByRole("listitem").filter({ hasText: name });
    const filesInput = (page: Page) => page.locator('input[type="file"][multiple]');

    // ------------------------------------------------------------------ upload

    test("upload: a PDF reaches Ready for review, can be downloaded and opens its invoice", async ({ browserWithDiagnostics: browser }) => {
      const { context, page } = await open(browser);
      await page.goto(url(world.uploadId, "/upload"), NAV);
      await expect(page.getByRole("heading", { level: 1, name: "Upload papers" })).toBeVisible(firstCompile);
      await filesInput(page).setInputFiles(pdf(`first-${viewport.width}.pdf`));
      const row = queueRow(page, `first-${viewport.width}.pdf`);
      await expect(row).toHaveAttribute("data-group", "review", firstCompile);
      const downloaded = await browserApiRequest(page, await paperHref(row));
      expect(downloaded.status).toBe(200);
      await row.getByRole("link", { name: /Review this invoice$/ }).click();
      await expect(page).toHaveURL(new RegExp(`/business/${world.uploadId}/invoices/[^/?]+\\?locale=en$`), firstCompile);
      await context.close();
    });

    test("upload: an other paper with a year is filed and links to the documents", async ({ browserWithDiagnostics: browser }) => {
      const { context, page } = await open(browser);
      await page.goto(url(world.uploadId, "/upload"), NAV);
      // A tap made before the page is hydrated is lost, so repeat it until the year field appears.
      await expect(async () => {
        if (!await page.getByLabel("Which year is it for?").isVisible()) await page.getByText(/^Keep another paper/).click();
        await expect(page.getByLabel("Which year is it for?")).toBeVisible({ timeout: 2_000 });
      }).toPass({ timeout: 30_000 });
      await page.getByLabel("What paper is it?").selectOption({ label: "A loan agreement" });
      await page.getByLabel("Which year is it for?").fill("2025", { timeout: 10_000 });
      await page.getByTestId("other-files").setInputFiles(pdf(`filed-loan-${viewport.width}.pdf`));
      const row = queueRow(page, `filed-loan-${viewport.width}.pdf`);
      await expect(row).toContainText("Kept in Documents", firstCompile);
      await expect(row.getByRole("link", { name: /See your documents$/ })).toHaveAttribute("href", `/business/${world.uploadId}/documents?locale=en&papers=other#other-papers`);
      await expect(row.getByRole("link", { name: /Review this invoice$/ })).toHaveCount(0);
      await context.close();
    });

    test("upload: a failed file shows its reason, Try again sends it again and Remove drops it", async ({ browserWithDiagnostics: browser }) => {
      const { context, page } = await open(browser);
      await page.goto(url(world.uploadId, "/upload"), NAV);
      await stubUploads(page, [{ status: 500, code: "UPLOAD_FAILED" }]);

      await filesInput(page).setInputFiles(pdf(`retry-${viewport.width}.pdf`));
      const retried = queueRow(page, `retry-${viewport.width}.pdf`);
      await expect(retried).toContainText("We could not save it.", firstCompile);
      await expect(retried.getByRole("button", { name: /^Take off the list/ })).toBeVisible();
      await retried.getByRole("button", { name: "Try again" }).click();
      await expect(retried).toHaveAttribute("data-group", "review", firstCompile);

      await stubUploads(page, [{ status: 500, code: "UPLOAD_FAILED" }]);
      await filesInput(page).setInputFiles(pdf(`drop-${viewport.width}.pdf`));
      const dropped = queueRow(page, `drop-${viewport.width}.pdf`);
      await expect(dropped).toContainText("We could not save it.", firstCompile);
      await dropped.getByRole("button", { name: /^Take off the list/ }).click();
      await expect(queueRow(page, `drop-${viewport.width}.pdf`)).toHaveCount(0);
      await expect(retried).toHaveCount(1);
      await context.close();
    });

    test("upload: too many uploads waits by itself, with a countdown and no button", async ({ browserWithDiagnostics: browser }) => {
      const { context, page } = await open(browser);
      await page.goto(url(world.uploadId, "/upload"), NAV);
      await stubUploads(page, [{ status: 429, code: "RATE_LIMITED" }]);
      await filesInput(page).setInputFiles(pdf(`limited-${viewport.width}.pdf`));
      const row = queueRow(page, `limited-${viewport.width}.pdf`);
      await expect(page.getByRole("status")).toHaveText("Many uploads in a row. We will carry on by ourselves in a moment.", firstCompile);
      await expect(row).toContainText("Waiting");
      await expect(row.getByRole("button", { name: /Try again/ })).toHaveCount(0);
      // Without a time from the server it waits a minute; the seconds are only to be seen, not read out one by one.
      const left = Number((await page.getByTestId("paper-summary").innerText()).match(/(\d+) s/)?.[1]);
      expect(left).toBeGreaterThan(50);
      expect(left).toBeLessThanOrEqual(60);
      await context.close();
    });

    test("upload: the camera is offered on a phone, where it is the primary button", async ({ browserWithDiagnostics: browser }) => {
      const { context, page } = await open(browser);
      await page.goto(url(world.uploadId, "/upload"), NAV);
      const camera = page.getByRole("button", { name: "Take photo" });
      const choose = page.getByRole("button", { name: "Choose files" });
      await expect(choose).toBeVisible(firstCompile);
      // A computer without a touch screen has no use for it.
      await expect(camera).toHaveCount(viewport.mobile ? 1 : 0);
      await expect(page.locator('input[type="file"][capture="environment"]')).toBeHidden();
      await expect(page.locator('input[type="file"][capture="environment"]')).toHaveCount(1);
      await expect(viewport.mobile ? camera : choose).toHaveClass(/lh-button-primary/);
      if (viewport.mobile) await expect(choose).toHaveClass(/lh-button-secondary/);
      await context.close();
    });

    test("upload: leaving while a file is still going up asks for confirmation", async ({ browserWithDiagnostics: browser }) => {
      const { context, page } = await open(browser);
      await page.goto(url(world.uploadId, "/upload"), NAV);
      const asksBeforeLeaving = () => page.evaluate(() => { const event = new Event("beforeunload", { cancelable: true }); window.dispatchEvent(event); return event.defaultPrevented; });
      await expect(page.getByRole("button", { name: "Choose files" })).toBeVisible(firstCompile);
      expect(await asksBeforeLeaving()).toBe(false);
      await stubUploads(page, ["hang"]);
      await filesInput(page).setInputFiles(pdf(`hanging-${viewport.width}.pdf`));
      await expect(queueRow(page, `hanging-${viewport.width}.pdf`)).toContainText("Uploading");
      expect(await asksBeforeLeaving()).toBe(true);
      await context.close();
    });

    // --------------------------------------------------------------- documents

    test("documents: read invoices show their status when it needs a look, their invoice and Download", async ({ browserWithDiagnostics: browser }) => {
      const { context, page } = await open(browser);
      await page.goto(url(world.booksId, "/documents"), NAV);
      await expect(page.getByRole("heading", { level: 1, name: "Documents" })).toBeVisible(firstCompile);
      const rows = page.getByTestId("document-row");
      const approved = rows.filter({ hasText: "supplier-Alpha_Supplies-" });
      await expect(approved).toBeVisible();
      // In the books is the usual thing and is not said; the menu explains why its paper cannot be deleted.
      await expect(approved.getByText(/^(Approved|To review)$/)).toHaveCount(0);
      const sheet = await openMore(approved);
      await expect(sheet).toContainText("Its invoice is in your books.");
      await expect(sheet.getByRole("button", { name: "Delete this paper" })).toHaveCount(0);
      await expect(sheet.getByRole("link", { name: "See its invoice" })).toHaveAttribute("href", new RegExp(`^/business/${world.booksId}/invoices/[^/?]+\\?locale=en$`));
      const toReview = rows.filter({ hasText: "supplier-Gamma_Supplies-" });
      await expect(toReview.getByText("To review", { exact: true })).toBeVisible();
      await page.keyboard.press("Escape");
      await openMore(toReview);
      await expect(sheet).toContainText("supplier-Gamma_Supplies-");
      const download = sheet.getByRole("link", { name: "Download", exact: true });
      const downloaded = await browserApiRequest(page, (await download.getAttribute("href")) as string);
      expect(downloaded.status).toBe(200);
      await expect(sheet).toContainText(/Uploaded \d/);
      await page.keyboard.press("Escape");
      // The row opens the paper itself.
      const paper = context.waitForEvent("page");
      await toReview.getByRole("button", { name: /See the paper, in a new tab/ }).click();
      await (await paper).close();
      // Uploading is in the app's own menu, not repeated in the page.
      await expect(main(page).getByRole("link", { name: "Upload", exact: true })).toHaveCount(0);
      await expect(page.getByRole("link", { name: /^Upload/ }).first()).toBeAttached();
      await context.close();
    });

    test("documents: a paper that is only filed appears under Other papers with its type, year and a working Download", async ({ browserWithDiagnostics: browser }) => {
      const { context, page } = await open(browser);
      await page.goto(url(world.booksId, "/documents"), NAV);
      await page.getByRole("button", { name: "Other papers (1)" }).click(firstCompile);
      const section = page.getByRole("region", { name: "Other papers" });
      await expect(section).toBeVisible(firstCompile);
      await expect(section).toContainText("A loan agreement");
      await expect(section).toContainText("2025");
      await expect(section).not.toContainText("loan_agreement");
      const link = (await openMore(section.getByRole("listitem"))).getByRole("link", { name: "Download", exact: true });
      const downloaded = await browserApiRequest(page, (await link.getAttribute("href")) as string);
      expect(downloaded.status).toBe(200);
      expect(downloaded.headers["content-disposition"]).toContain("loan-agreement-");
      await context.close();
    });

    test("documents: a business with no documents shows one Upload link", async ({ browserWithDiagnostics: browser }) => {
      const { context, page } = await open(browser);
      await page.goto(url(world.emptyId, "/documents"), NAV);
      await expect(main(page).getByText("No documents yet.")).toBeVisible(firstCompile);
      await expect(main(page).getByRole("link", { name: "Upload", exact: true })).toHaveCount(1);
      await expect(page.locator("#other-papers")).toHaveCount(0);
      await context.close();
    });

    // ---------------------------------------------------------------- invoices

    test("invoices: the list opens on what needs review, each count equals its rows, and All is one history step", async ({ browserWithDiagnostics: browser }) => {
      const { context, page } = await open(browser);
      await page.goto(url(world.booksId, "/movements"), NAV);
      await page.goto(`/business/${world.booksId}/invoices?locale=en`, NAV);
      const rows = page.getByTestId("invoice-row");
      await expect(page.getByRole("button", { name: "To review (1)" })).toHaveAttribute("aria-pressed", "true", firstCompile);
      await expect(rows).toHaveCount(1);
      await expect(rows.first()).toContainText("Gamma Supplies");

      for (const [chip, count] of [["All (3)", 3], ["Not paid (2)", 2], ["To review (1)", 1]] as const) {
        await page.getByRole("button", { name: chip, exact: true }).click();
        await expect(page.getByRole("button", { name: chip, exact: true })).toHaveAttribute("aria-pressed", "true");
        await expect(rows).toHaveCount(count);
      }
      // "Not read" is offered only when there is one.
      await expect(page.getByRole("button", { name: /^Not read/ })).toHaveCount(0);

      // One Back leaves the page: the chips replace the address instead of adding to it.
      await page.goto(url(world.booksId, "/movements"));
      await page.goto(`/business/${world.booksId}/invoices?locale=en`);
      await page.getByRole("button", { name: "All (3)", exact: true }).click();
      await expect(page).toHaveURL(/status=all/);
      await page.goBack();
      await expect(page).toHaveURL(new RegExp(`/business/${world.booksId}/movements`));
      await context.close();
    });

    test("invoices: ?status=unpaid still filters, and a row shows what is owed, its date and how to pay it, never an id", async ({ browserWithDiagnostics: browser }) => {
      const { context, page } = await open(browser);
      await page.goto(`/business/${world.booksId}/invoices?status=unpaid&locale=en`, NAV);
      const rows = page.getByTestId("invoice-row");
      await expect(rows).toHaveCount(2, firstCompile);
      await expect(page.getByRole("button", { name: "Not paid (2)" })).toHaveAttribute("aria-pressed", "true");
      const alpha = rows.filter({ hasText: "Alpha Supplies" });
      await expect(alpha).toContainText("£120.00");
      await expect(alpha).toContainText("1 Aug 2026");
      await expect(alpha.getByRole("button", { name: "Mark paid Alpha Supplies" })).toBeVisible();
      // What is still to review is owed too, so the sum says it is not the whole of it.
      await expect(main(page)).toContainText("£240.00 to pay so far");
      await expect(main(page).getByRole("link", { name: "1 invoice to review is not counted here" })).toBeVisible();
      await expect(alpha.getByRole("link", { name: "Open review" })).toHaveAttribute("href", new RegExp(`/business/${world.booksId}/invoices/[^/?]+\\?locale=en&status=unpaid$`));
      expect(await main(page).innerText()).not.toMatch(UUID);
      // The category is said in the whole list.
      await page.goto(`/business/${world.booksId}/invoices?status=all&locale=en`);
      await expect(rows.filter({ hasText: "Alpha Supplies" })).toContainText("Premises", firstCompile);
      expect(await main(page).innerText()).not.toMatch(UUID);
      await context.close();
    });

    test("invoices: a business with no invoices says so and offers the upload", async ({ browserWithDiagnostics: browser }) => {
      const { context, page } = await open(browser);
      await page.goto(`/business/${world.emptyId}/invoices?locale=en`, NAV);
      await expect(main(page).getByRole("heading", { level: 2, name: "No invoices yet" })).toBeVisible(firstCompile);
      await expect(main(page).getByRole("link", { name: "Upload an invoice" })).toHaveAttribute("href", `/business/${world.emptyId}/upload?locale=en`);
      await context.close();
    });

    // ---------------------------------------------------------------- contacts

    test("contacts: the list has one line per supplier", async ({ browserWithDiagnostics: browser }) => {
      const { context, page } = await open(browser);
      await page.goto(url(world.booksId, "/contacts"), NAV);
      await expect(page.getByRole("heading", { level: 1, name: "Suppliers" })).toBeVisible(firstCompile);
      await expect(page.getByRole("list", { name: "Suppliers" })).toContainText("Alpha Supplies");
      await expect(page.getByRole("list", { name: "Suppliers" })).toContainText("Beta Supplies");
      for (const supplier of ["Alpha Supplies", "Beta Supplies"]) await expect(page.getByTestId("supplier-row").filter({ hasText: supplier })).toHaveCount(1);
      // Each supplier leads to its invoices, and each of those to its paper.
      await page.getByRole("list", { name: "Suppliers" }).getByRole("link", { name: "Alpha Supplies" }).click();
      await expect(page.getByRole("heading", { level: 1, name: "Alpha Supplies" })).toBeVisible(firstCompile);
      await expect(page.getByRole("list", { name: "Invoices from Alpha Supplies" }).getByRole("link").first()).toHaveAttribute("href", /\/invoices\/[^/]+\?locale=en$/);
      await expect(page.getByRole("link", { name: "‹ Suppliers" })).toHaveAttribute("href", `/business/${world.booksId}/contacts?locale=en`);
      await context.close();
    });

    test("contacts: merge needs two different suppliers, asks first, and only then merges", async ({ browserWithDiagnostics: browser }) => {
      const { context, page } = await open(browser);
      await page.goto(url(world.booksId, "/contacts"), NAV);
      const from = page.getByLabel("Merge this supplier");
      const into = page.getByLabel("Into this one");
      await page.getByText("Same supplier, two names?").click(firstCompile);
      await expect(from).toBeVisible();

      await from.selectOption({ label: "Alpha Supplies" });
      await into.selectOption({ label: "Alpha Supplies" });
      await page.getByRole("button", { name: "Merge suppliers" }).click();
      await expect(main(page).getByText("Choose two different suppliers.")).toBeVisible();
      await expect(into).toBeFocused();

      await into.selectOption({ label: "Beta Supplies" });
      await page.getByRole("button", { name: "Merge suppliers" }).click();
      const dialog = page.getByRole("dialog");
      await expect(dialog.getByRole("heading", { name: "Merge Alpha Supplies into Beta Supplies?" })).toBeVisible();
      await dialog.getByRole("button", { name: "Cancel" }).click();
      await expect(dialog).toBeHidden();
      await expect(page.getByRole("list", { name: "Suppliers" })).toContainText("Alpha Supplies");

      await page.getByRole("button", { name: "Merge suppliers" }).click();
      await dialog.getByRole("button", { name: "Merge", exact: true }).click();
      await expectToast(page, "Alpha Supplies was merged into Beta Supplies.");
      await expect(main(page)).not.toContainText("Alpha Supplies", firstCompile);
      await expect(page.getByRole("list", { name: "Suppliers" })).toContainText("Beta Supplies");
      await context.close();
    });

    test("contacts: a business with no suppliers says so and offers the upload", async ({ browserWithDiagnostics: browser }) => {
      const { context, page } = await open(browser);
      await page.goto(url(world.emptyId, "/contacts"), NAV);
      await expect(main(page).getByRole("heading", { level: 2, name: "No suppliers yet" })).toBeVisible(firstCompile);
      await expect(main(page).getByRole("link", { name: "Upload an invoice" })).toHaveAttribute("href", `/business/${world.emptyId}/upload?locale=en`);
      await context.close();
    });

    // ----------------------------------------- documents: the actions on an unreadable file (last: it adds an invoice)

    test("documents: a file that could not be read offers Read again and Fill in by hand, and both work", async ({ browserWithDiagnostics: browser }) => {
      const { context, page } = await open(browser);
      // The real 502 would be logged as a console error: relay the page's own posts past the gate.
      const relayed = await relayFetches(page, /^\/api\/documents\/[^/]+\/(process|manual-invoice)$/);
      await page.goto(url(world.booksId, "/documents"), NAV);
      const failed = page.getByTestId("document-row").filter({ hasText: world.failedDocumentName });
      await expect(failed.getByText("Could not be read", { exact: true })).toBeVisible(firstCompile);
      await expect(failed.getByRole("button", { name: "Read again" })).toBeVisible();
      await failed.getByRole("button", { name: "Read again" }).click();
      await expect(failed.getByRole("alert")).toContainText("It still could not be read.", firstCompile);
      expect(relayed.at(-1)?.status).toBe(502);
      await failed.getByRole("button", { name: "Fill in by hand" }).click();
      await expect(page).toHaveURL(new RegExp(`/business/${world.booksId}/invoices/[^/?]+\\?locale=en$`), firstCompile);
      expect(relayed.at(-1)?.status).toBe(201);
      await context.close();
    });
  });
}
