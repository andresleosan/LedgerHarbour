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
import { signIn } from "../helpers/session";
import { expectToast } from "../helpers/ui-gates";

const XLSX_TYPE = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
const firstCompile = { timeout: 240_000 };
const NAV = { timeout: 180_000 };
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
      test.setTimeout(900_000);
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
      test.setTimeout(480_000);
      const { context, page } = await open(browser);
      await page.goto(url(world.uploadId, "/upload"), NAV);
      await expect(page.getByRole("heading", { level: 1, name: "Upload a paper" })).toBeVisible(firstCompile);
      await filesInput(page).setInputFiles(pdf(`first-${viewport.width}.pdf`));
      const row = queueRow(page, `first-${viewport.width}.pdf`);
      await expect(row.getByRole("status")).toHaveCount(1);
      await expect(row.getByRole("status")).toContainText("Ready for review", firstCompile);
      const download = row.getByRole("link", { name: `Download first-${viewport.width}.pdf` });
      await expect(download).toBeVisible();
      const downloaded = await browserApiRequest(page, (await download.getAttribute("href")) as string);
      expect(downloaded.status).toBe(200);
      await row.getByRole("link", { name: "Review this invoice" }).click();
      await expect(page).toHaveURL(new RegExp(`/business/${world.uploadId}/invoices/[^/?]+\\?locale=en$`), firstCompile);
      await context.close();
    });

    test("upload: an other paper with a year is filed and links to the documents", async ({ browserWithDiagnostics: browser }) => {
      test.setTimeout(480_000);
      const { context, page } = await open(browser);
      await page.goto(url(world.uploadId, "/upload"), NAV);
      // A pick made before the page is hydrated snaps back, so repeat it until the year field appears.
      await expect(async () => {
        await page.getByLabel("What is this paper?").selectOption({ label: "A loan agreement" });
        await expect(page.getByLabel("Which year is it for?")).toBeVisible({ timeout: 2_000 });
      }).toPass({ timeout: 30_000 });
      await page.getByLabel("Which year is it for?").fill("2025", { timeout: 10_000 });
      await filesInput(page).setInputFiles(pdf(`filed-loan-${viewport.width}.pdf`));
      const row = queueRow(page, `filed-loan-${viewport.width}.pdf`);
      await expect(row.getByRole("status")).toContainText("Filed.", firstCompile);
      await expect(row.getByRole("link", { name: "See your documents" })).toHaveAttribute("href", `/business/${world.uploadId}/documents?locale=en#other-papers`);
      await expect(row.getByRole("link", { name: "Review this invoice" })).toHaveCount(0);
      await context.close();
    });

    test("upload: a failed file shows its reason, Try again sends it again and Remove drops it", async ({ browserWithDiagnostics: browser }) => {
      test.setTimeout(480_000);
      const { context, page } = await open(browser);
      await page.goto(url(world.uploadId, "/upload"), NAV);
      await stubUploads(page, [{ status: 500, code: "UPLOAD_FAILED" }]);

      await filesInput(page).setInputFiles(pdf(`retry-${viewport.width}.pdf`));
      const retried = queueRow(page, `retry-${viewport.width}.pdf`);
      await expect(retried.getByRole("alert")).toContainText("The document could not be stored.", firstCompile);
      await expect(retried.getByRole("status")).toHaveCount(0);
      await expect(retried.getByRole("button", { name: "Remove" })).toBeVisible();
      await retried.getByRole("button", { name: "Try again" }).click();
      await expect(retried.getByRole("status")).toContainText("Ready for review", firstCompile);
      await expect(retried.getByRole("alert")).toHaveCount(0);

      await stubUploads(page, [{ status: 500, code: "UPLOAD_FAILED" }]);
      await filesInput(page).setInputFiles(pdf(`drop-${viewport.width}.pdf`));
      const dropped = queueRow(page, `drop-${viewport.width}.pdf`);
      await expect(dropped.getByRole("alert")).toBeVisible(firstCompile);
      await dropped.getByRole("button", { name: "Remove" }).click();
      await expect(queueRow(page, `drop-${viewport.width}.pdf`)).toHaveCount(0);
      await expect(retried).toHaveCount(1);
      await context.close();
    });

    test("upload: too many uploads makes Try again wait, with a countdown", async ({ browserWithDiagnostics: browser }) => {
      test.setTimeout(480_000);
      const { context, page } = await open(browser);
      await page.goto(url(world.uploadId, "/upload"), NAV);
      await stubUploads(page, [{ status: 429, code: "RATE_LIMITED" }]);
      await filesInput(page).setInputFiles(pdf(`limited-${viewport.width}.pdf`));
      const row = queueRow(page, `limited-${viewport.width}.pdf`);
      await expect(row.getByRole("alert")).toContainText("Too many uploads right now", firstCompile);
      const wait = row.getByRole("button", { name: /^Try again in \d+ s/ });
      await expect(wait).toBeDisabled();
      const first = Number((await wait.innerText()).match(/in (\d+) s/)?.[1]);
      expect(first).toBeGreaterThan(50);
      expect(first).toBeLessThanOrEqual(60);
      await expect(row.getByRole("button", { name: "Remove" })).toBeEnabled();
      await context.close();
    });

    test("upload: the camera and file buttons swap which one is primary by screen size", async ({ browserWithDiagnostics: browser }) => {
      const { context, page } = await open(browser);
      await page.goto(url(world.uploadId, "/upload"), NAV);
      const camera = page.getByRole("button", { name: "Take photo" });
      const choose = page.getByRole("button", { name: "Choose files" });
      await expect(camera).toBeVisible(firstCompile);
      await expect(choose).toBeVisible();
      await expect(page.locator('input[type="file"][capture="environment"]')).toBeHidden();
      await expect(page.locator('input[type="file"][capture="environment"]')).toHaveCount(1);
      await expect(viewport.mobile ? camera : choose).toHaveClass(/lh-button-primary/);
      await expect(viewport.mobile ? choose : camera).toHaveClass(/lh-button-secondary/);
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
      await expect(queueRow(page, `hanging-${viewport.width}.pdf`).getByRole("status")).toContainText("Uploading");
      expect(await asksBeforeLeaving()).toBe(true);
      await context.close();
    });

    // --------------------------------------------------------------- documents

    test("documents: read invoices show their status, Open review and Download", async ({ browserWithDiagnostics: browser }) => {
      test.setTimeout(480_000);
      const { context, page } = await open(browser);
      await page.goto(url(world.booksId, "/documents"), NAV);
      await expect(page.getByRole("heading", { level: 1, name: "Documents" })).toBeVisible(firstCompile);
      const rows = page.locator("article");
      const approved = rows.filter({ hasText: "supplier-Alpha_Supplies-" });
      await expect(approved.getByText("Approved", { exact: true })).toBeVisible();
      await expect(approved.getByRole("link", { name: "Open review" })).toHaveAttribute("href", new RegExp(`^/business/${world.booksId}/invoices/[^/?]+\\?locale=en$`));
      const toReview = rows.filter({ hasText: "supplier-Gamma_Supplies-" });
      await expect(toReview.getByText("Needs review", { exact: true })).toBeVisible();
      const download = toReview.getByRole("link", { name: /^Download supplier-Gamma_Supplies-/ });
      const downloaded = await browserApiRequest(page, (await download.getAttribute("href")) as string);
      expect(downloaded.status).toBe(200);
      await expect(toReview.getByText(/^Uploaded /)).toBeVisible();
      // The header offers one upload link when there is something on the page.
      await expect(main(page).getByRole("link", { name: "Upload an invoice" })).toHaveCount(1);
      await context.close();
    });

    test("documents: a paper that is only filed appears under Other papers with its type, year and a working Download", async ({ browserWithDiagnostics: browser }) => {
      test.setTimeout(480_000);
      const { context, page } = await open(browser);
      await page.goto(url(world.booksId, "/documents"), NAV);
      const section = page.locator("#other-papers");
      await expect(section.getByRole("heading", { level: 2, name: "Other papers" })).toBeVisible(firstCompile);
      await expect(section).toContainText("A loan agreement");
      await expect(section).toContainText("2025");
      await expect(section).not.toContainText("loan_agreement");
      const link = section.getByRole("link", { name: /^Download loan-agreement-/ });
      const downloaded = await browserApiRequest(page, (await link.getAttribute("href")) as string);
      expect(downloaded.status).toBe(200);
      expect(downloaded.headers["content-disposition"]).toContain("loan-agreement-");
      await context.close();
    });

    test("documents: a business with no documents shows one Upload an invoice link", async ({ browserWithDiagnostics: browser }) => {
      const { context, page } = await open(browser);
      await page.goto(url(world.emptyId, "/documents"), NAV);
      await expect(main(page).getByText("No documents yet.")).toBeVisible(firstCompile);
      await expect(main(page).getByRole("link", { name: "Upload an invoice" })).toHaveCount(1);
      await expect(page.locator("#other-papers")).toHaveCount(0);
      await context.close();
    });

    // ---------------------------------------------------------------- invoices

    test("invoices: the list opens on what needs review, each count equals its rows, and All is one history step", async ({ browserWithDiagnostics: browser }) => {
      test.setTimeout(480_000);
      const { context, page } = await open(browser);
      await page.goto(url(world.booksId, "/movements"), NAV);
      await page.goto(`/business/${world.booksId}/invoices?locale=en`, NAV);
      const rows = page.getByTestId("invoice-row");
      await expect(page.getByRole("button", { name: "Needs review (1)" })).toHaveAttribute("aria-pressed", "true", firstCompile);
      await expect(rows).toHaveCount(1);
      await expect(rows.first()).toContainText("Gamma Supplies");

      for (const [chip, count] of [["All", 3], ["Approved", 2], ["Not paid", 2], ["Needs review", 1]] as const) {
        await page.getByRole("button", { name: `${chip} (${count})` }).click();
        await expect(page.getByRole("button", { name: `${chip} (${count})` })).toHaveAttribute("aria-pressed", "true");
        await expect(rows).toHaveCount(count);
      }
      await page.getByRole("button", { name: "Failed (0)" }).click();
      await expect(main(page).getByRole("heading", { level: 2, name: "Nothing here" })).toBeVisible();
      await main(page).getByRole("link", { name: "Show all invoices" }).click();
      await expect(rows).toHaveCount(3);

      // One Back leaves the page: the chips replace the address instead of adding to it.
      await page.goto(url(world.booksId, "/movements"));
      await page.goto(`/business/${world.booksId}/invoices?locale=en`);
      await page.getByRole("button", { name: "All (3)" }).click();
      await expect(page).toHaveURL(/status=all/);
      await page.goBack();
      await expect(page).toHaveURL(new RegExp(`/business/${world.booksId}/movements`));
      await context.close();
    });

    test("invoices: ?status=unpaid still filters, and a row shows total, date and number, never an id", async ({ browserWithDiagnostics: browser }) => {
      test.setTimeout(480_000);
      const { context, page } = await open(browser);
      await page.goto(`/business/${world.booksId}/invoices?status=unpaid&locale=en`, NAV);
      const rows = page.getByTestId("invoice-row");
      await expect(rows).toHaveCount(2, firstCompile);
      await expect(page.getByRole("button", { name: "Not paid (2)" })).toHaveAttribute("aria-pressed", "true");
      const alpha = rows.filter({ hasText: "Alpha Supplies" });
      await expect(alpha).toContainText("£120.00");
      await expect(alpha).toContainText("1 Aug 2026");
      await expect(alpha).toContainText("INV-A");
      await expect(alpha.getByTestId("invoice-payment")).toHaveText("Not paid");
      await expect(alpha.getByRole("link", { name: "Open review" })).toHaveAttribute("href", new RegExp(`/business/${world.booksId}/invoices/[^/?]+\\?locale=en&status=unpaid$`));
      expect(await main(page).innerText()).not.toMatch(UUID);
      await context.close();
    });

    test("invoices: the four set-up links stay on the page and lead to their settings", async ({ browserWithDiagnostics: browser }) => {
      test.setTimeout(480_000);
      const { context, page } = await open(browser);
      await page.goto(`/business/${world.booksId}/invoices?locale=en`, NAV);
      // Each link carries the title of the settings page it opens.
      for (const [name, slug] of [["Invoice categories", "categories"], ["Currencies", "currencies"], ["Your accountant's workbook", "workbook"], ["Money accounts and year", "accounts"]] as const) {
        await expect(main(page).getByRole("link", { name, exact: true })).toHaveAttribute("href", `/business/${world.booksId}/settings/${slug}?locale=en`, firstCompile);
      }
      await main(page).getByRole("link", { name: "Your accountant's workbook", exact: true }).click();
      await expect(page).toHaveURL(`/business/${world.booksId}/settings/workbook?locale=en`, firstCompile);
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

    test("contacts: the table lists the suppliers with their GST values or Not known yet", async ({ browserWithDiagnostics: browser }) => {
      test.setTimeout(480_000);
      const { context, page } = await open(browser);
      await page.goto(url(world.booksId, "/contacts"), NAV);
      await expect(page.getByRole("heading", { level: 1, name: "Suppliers" })).toBeVisible(firstCompile);
      await expect(page.getByRole("region", { name: "Suppliers" })).toContainText("Alpha Supplies");
      await expect(page.getByRole("region", { name: "Suppliers" })).toContainText("Beta Supplies");
      await expect(page.getByRole("region", { name: "Suppliers" })).toContainText("Not known yet");
      await context.close();
    });

    test("contacts: merge needs two different suppliers, asks first, and only then merges", async ({ browserWithDiagnostics: browser }) => {
      test.setTimeout(480_000);
      const { context, page } = await open(browser);
      await page.goto(url(world.booksId, "/contacts"), NAV);
      const from = page.getByLabel("Merge this supplier");
      const into = page.getByLabel("Into this one");
      await expect(from).toBeVisible(firstCompile);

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
      await expect(page.getByRole("region", { name: "Suppliers" })).toContainText("Alpha Supplies");

      await page.getByRole("button", { name: "Merge suppliers" }).click();
      await dialog.getByRole("button", { name: "Merge", exact: true }).click();
      await expectToast(page, "Alpha Supplies was merged into Beta Supplies.");
      await expect(main(page)).not.toContainText("Alpha Supplies", firstCompile);
      await expect(page.getByRole("region", { name: "Suppliers" })).toContainText("Beta Supplies");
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
      test.setTimeout(480_000);
      const { context, page } = await open(browser);
      // The real 502 would be logged as a console error: relay the page's own posts past the gate.
      const relayed = await relayFetches(page, /^\/api\/documents\/[^/]+\/(process|manual-invoice)$/);
      await page.goto(url(world.booksId, "/documents"), NAV);
      const failed = page.locator("article").filter({ hasText: world.failedDocumentName });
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
