/**
 * Function preservation for the invoice review page (plan C, 8 and 11.5 "invoice review"), at 390 and at 1280.
 * Each viewport seeds its own small business through the HTTP API: a template, an open year, one bank account
 * and a handful of invoices read by the fake OCR (a PDF each, plus a JPEG for the image preview).
 */
import type { BrowserContext, Page } from "@playwright/test";

import { buildSyntheticTemplate, SYNTHETIC_SHEETS } from "../../fixtures/workbook/synthetic-template";
import { expect as baseExpect, test, type DiagnosticBrowser } from "../fixtures";
import { VIEWPORTS, type GateViewport } from "../foundation/shell-body";
import { browserApiRequest } from "../helpers/browser-api";
import { approve, createBusiness } from "../helpers/design-seed";
import { signIn } from "../helpers/session";
import { runUiGates } from "../helpers/ui-gates";

// A route is compiled by the dev server the first time a test uses it, which can take a long while on a busy host.
const expect = baseExpect.configure({ timeout: 60_000 });
/** A toast lives six seconds in the live region; polling for it from the moment the action started is enough. */
const expectToast = (page: Page, text: string) => expect(page.locator(".lh-toast-region .lh-toast").filter({ hasText: text }).first()).toBeVisible();

const XLSX_TYPE = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
const firstCompile = { timeout: 90_000 };
// A real 2 by 2 pixel baseline JPEG, so the browser can decode it (natural width above 0).
const JPEG = Buffer.from("/9j/2wBDAAYEBQYFBAYGBQYHBwYIChAKCgkJChQODwwQFxQYGBcUFhYaHSUfGhsjHBYWICwgIyYnKSopGR8tMC0oMCUoKSj/2wBDAQcHBwoIChMKChMoGhYaKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCj/wAARCAACAAIDASIAAhEBAxEB/8QAFQABAQAAAAAAAAAAAAAAAAAAAAX/xAAUEAEAAAAAAAAAAAAAAAAAAAAA/8QAFAEBAAAAAAAAAAAAAAAAAAAABv/EABQRAQAAAAAAAAAAAAAAAAAAAAD/2gAMAwEAAhEDEQA/AKgASfv/2Q==", "base64");
const pdf = (name: string) => Buffer.from(`%PDF-1.7\n% ${name}\n1 0 obj\n<<>>\nendobj\nstartxref\n0\n%%EOF\n`);

interface Seed {
  ownerState: string;
  businessId: string;
  /** invoice ids by what each test does with them */
  invoices: { preview: string; jpeg: string; unsaved: string; missing: string; stored: string; coding: string };
  headings: { premises: string; staff: string };
}

async function api<T>(page: Page, url: string, method: string, body?: unknown, multipart?: Record<string, { name: string; mimeType: string; buffer: Buffer }>): Promise<T> {
  const result = await browserApiRequest(page, url, multipart ? { method, multipart } : body === undefined ? { method } : { method, data: body });
  expect(result.status, `${method} ${url}: ${result.body.slice(0, 200)}`).toBeLessThan(300);
  return JSON.parse(result.body) as T;
}

/** Uploads a file and has it read; returns the invoice the reading produced. */
async function readInvoice(page: Page, businessId: string, name: string, mimeType: string, buffer: Buffer): Promise<string> {
  const document = await api<{ id: string }>(page, `/api/businesses/${businessId}/documents`, "POST", undefined, { file: { name, mimeType, buffer } });
  await api(page, `/api/documents/${document.id}/process`, "POST", {});
  const listed = await api<{ documents: Array<{ id: string; invoiceId: string | null }> }>(page, `/api/businesses/${businessId}/documents`, "GET");
  const invoiceId = listed.documents.find((entry) => entry.id === document.id)?.invoiceId;
  expect(invoiceId, `invoice read from ${name}`).toBeTruthy();
  return invoiceId as string;
}

async function seedBusiness(browser: DiagnosticBrowser, suffix: string): Promise<Seed> {
  const adminContext = await browser.newContext();
  const admin = await adminContext.newPage();
  await signIn(admin, "platform-admin@example.com");
  const ownerContext = await browser.newContext();
  const owner = await ownerContext.newPage();
  await signIn(owner, `review-fn-${suffix}@example.com`);
  const businessId = await createBusiness(owner, `Review Functions ${suffix}`);
  await approve(admin, businessId);
  const base = `/api/businesses/${businessId}`;
  // Any light page of the app gives the API calls below their origin.
  await owner.goto("/login?locale=en", { timeout: 90_000 });
  await api(owner, `${base}/template`, "POST", undefined, { file: { name: "accounts.xlsx", mimeType: XLSX_TYPE, buffer: await buildSyntheticTemplate() } });
  await api(owner, `${base}/financial-years`, "POST", { startDate: "2026-04-06", endDate: "2027-04-05" });
  await api(owner, `${base}/money-accounts`, "POST", { name: "Main bank", kind: "bank", sheetName: SYNTHETIC_SHEETS.main });
  const headings = await api<Array<{ id: string; displayName: string }>>(owner, `${base}/headings`, "GET");
  const premises = headings.find((heading) => heading.displayName === "Premises")!.id;
  const staff = headings.find((heading) => heading.displayName === "Staff costs")!.id;

  const invoices = {
    preview: await readInvoice(owner, businessId, `${suffix}-preview.pdf`, "application/pdf", pdf(`${suffix}-preview.pdf`)),
    jpeg: await readInvoice(owner, businessId, `${suffix}-photo.jpg`, "image/jpeg", JPEG),
    unsaved: await readInvoice(owner, businessId, `${suffix}-unsaved.pdf`, "application/pdf", pdf(`${suffix}-unsaved.pdf`)),
    missing: await readInvoice(owner, businessId, `${suffix}-missing.pdf`, "application/pdf", pdf(`${suffix}-missing.pdf`)),
    stored: await readInvoice(owner, businessId, `${suffix}-stored.pdf`, "application/pdf", pdf(`${suffix}-stored.pdf`)),
    coding: await readInvoice(owner, businessId, `${suffix}-coding.pdf`, "application/pdf", pdf(`${suffix}-coding.pdf`)),
  };
  // Approval needs a stored category; three of the invoices get theirs through the API (the fields stay as read, still low confidence).
  for (const id of [invoices.unsaved, invoices.missing, invoices.stored]) {
    await api(owner, `/api/invoices/${id}/review`, "PATCH", { coding: [{ headingId: premises, amount: "120.00" }] });
  }
  const ownerState = JSON.stringify(await ownerContext.storageState());
  await Promise.all([adminContext.close(), ownerContext.close()]);
  return { ownerState, businessId, invoices, headings: { premises, staff } };
}

async function hideDevIndicatorEverywhere(context: BrowserContext) {
  await context.addInitScript(() => {
    document.addEventListener("DOMContentLoaded", () => {
      const style = document.createElement("style");
      style.textContent = "nextjs-portal { display: none !important; }";
      document.head.appendChild(style);
    });
  });
}

function registerInvoiceReview(viewport: GateViewport) {
  const { width, height, mobile } = viewport;
  const wide = width >= 900;
  let seed: Seed;

  test.beforeAll(async ({ browser }) => {
    seed = await seedBusiness(browser, `${width}${Date.now().toString(36).slice(-4)}`);
  });

  async function openReview(browser: DiagnosticBrowser, invoiceId: string) {
    const context = await browser.newContext({
      storageState: JSON.parse(seed.ownerState),
      viewport: { width, height }, userAgent: viewport.userAgent, isMobile: mobile, hasTouch: mobile, deviceScaleFactor: 1,
    });
    await hideDevIndicatorEverywhere(context);
    const page = await context.newPage();
    // LH-082: an invoice to review opens on the simple screen; "view=form" is the full form these tests check.
    await page.goto(`/business/${seed.businessId}/invoices/${invoiceId}?locale=en&view=form`, { timeout: 90_000 });
    await expect(page.getByRole("heading", { name: "What we read" })).toBeVisible(firstCompile);
    return { context, page };
  }

  const reviewOf = async (page: Page, invoiceId: string) => api<{ invoice: Record<string, string | null>; documentDownloadUrl: string }>(page, `/api/invoices/${invoiceId}/review`, "GET");

  test.describe(`${viewport.name} invoice review`, () => {
    test("the title, the badge, the field types and the original document", async ({ browserWithDiagnostics: browser }) => {
      const { context, page } = await openReview(browser, seed.invoices.preview);
      await expect(page.getByRole("heading", { level: 1 })).toHaveText("LedgerHarbour Demo Supplier");
      await expect(page.getByTestId("review-state")).toHaveText("To review");
      await expect(page.getByText("We are not sure we read this right").first()).toBeVisible();
      await expect(page.getByLabel("Total", { exact: true })).toHaveAttribute("inputmode", "decimal");
      await expect(page.getByLabel("Invoice date", { exact: true })).toHaveAttribute("type", "date");
      await expect(page.getByRole("link", { name: "Download", exact: true })).toHaveAttribute("href", /\/api\/documents\/[^/]+\/download$/);

      // LH-082: a link at every width. Chrome draws an embedded, sandboxed PDF blank, which left the box empty at 1280 px.
      await expect(page.locator("object")).toHaveCount(0);
      await expect(page.getByRole("link", { name: wide ? /^Open the original/ : /^See the paper/ })).toHaveAttribute("href", /\/download\?inline=1$/);

      // The route answers inline only for the flag, and says how it is sandboxed.
      const { documentDownloadUrl } = await reviewOf(page, seed.invoices.preview);
      const inline = await browserApiRequest(page, `${documentDownloadUrl}?inline=1`);
      expect(inline.status).toBe(200);
      expect(inline.headers["content-disposition"]).toMatch(/^inline;/);
      expect(inline.headers["content-type"]).toBe("application/pdf");
      expect(inline.headers["content-security-policy"]).toBe("sandbox");
      expect(inline.headers["x-content-type-options"]).toBe("nosniff");
      const plain = await browserApiRequest(page, documentDownloadUrl);
      expect(plain.headers["content-disposition"]).toMatch(/^attachment;/);
      expect(plain.headers["content-security-policy"]).toBeUndefined();

      await runUiGates(page, width, { wholePage: true });

      // Without "view=form" every width gets the simple review.
      await page.goto(`/business/${seed.businessId}/invoices/${seed.invoices.preview}?locale=en`, { timeout: 90_000 });
      await expect(page.getByTestId("simple-review")).toBeVisible(firstCompile);
      await runUiGates(page, width, { wholePage: true });
      await context.close();
    });

    test("a JPEG shows as an image that decoded", async ({ browserWithDiagnostics: browser }) => {
      const { context, page } = await openReview(browser, seed.invoices.jpeg);
      // On a phone the paper is a strip that opens over the page.
      if (!wide) await page.getByRole("button", { name: "See the paper" }).click();
      const image = page.getByRole("img", { name: /^Original document: / });
      await expect(image).toBeVisible();
      await expect.poll(() => image.evaluate((element) => (element as HTMLImageElement).naturalWidth)).toBeGreaterThan(0);
      await context.close();
    });

    test("unsaved changes are saved first when approving", async ({ browserWithDiagnostics: browser }) => {
      const { context, page } = await openReview(browser, seed.invoices.unsaved);
      await page.getByLabel("Supplier", { exact: true }).fill("Unsaved Supplier Ltd");
      await expect(page.getByText("Your changes are saved first when you approve.")).toBeVisible();
      await page.getByRole("button", { name: "Approve invoice" }).click();
      await page.getByLabel("Not paid yet").check();
      await page.getByRole("button", { name: "Approve", exact: true }).click();
      await expectToast(page, "Invoice approved.");
      expect((await reviewOf(page, seed.invoices.unsaved)).invoice.supplier).toBe("Unsaved Supplier Ltd");
      await expect(page.getByRole("heading", { level: 1 })).toHaveText("Unsaved Supplier Ltd");
      await expect(page.getByTestId("review-state")).toHaveText("In your books");
      await context.close();
    });

    test("approving with an empty total marks the field; the payment step moves focus and gives it back", async ({ browserWithDiagnostics: browser, diagnostics }) => {
      // The server refuses the first approval on purpose (400); Chromium logs a refused request as a console error.
      diagnostics.allowConsoleError(/status of 400/);
      const { context, page } = await openReview(browser, seed.invoices.missing);
      await page.getByLabel("Total", { exact: true }).fill("");
      await page.getByRole("button", { name: "Approve invoice" }).click();
      const question = page.getByText("How was it paid?");
      await expect(question).toBeFocused();
      await runUiGates(page, width, { wholePage: true });
      await page.getByRole("button", { name: "Cancel" }).click();
      await expect(page.getByRole("button", { name: "Approve invoice" })).toBeFocused();

      await page.getByRole("button", { name: "Approve invoice" }).click();
      await page.getByLabel("Not paid yet").check();
      await page.getByRole("button", { name: "Approve", exact: true }).click();
      await expect(page.getByText("Fill this in before approving.")).toBeVisible();
      await expect(page.getByText("Some details are missing or not checked yet. They are marked above.")).toBeVisible();
      await expect(page.getByLabel("Total", { exact: true })).toBeFocused();

      await page.getByLabel("Total", { exact: true }).fill("120.00");
      await page.getByRole("button", { name: "Approve invoice" }).click();
      await page.getByLabel("Not paid yet").check();
      await page.getByRole("button", { name: "Approve", exact: true }).click();
      await expectToast(page, "Invoice approved.");
      expect((await reviewOf(page, seed.invoices.missing)).invoice.total).toBe("120.00");
      await context.close();
    });

    test("an invoice with a stored category and a low-confidence supplier is saved first, then approved", async ({ browserWithDiagnostics: browser }) => {
      const { context, page } = await openReview(browser, seed.invoices.stored);
      await expect(page.getByText("We are not sure we read this right").first()).toBeVisible();
      await page.getByRole("button", { name: "Approve invoice" }).click();
      await page.getByLabel("Not paid yet").check();
      await page.getByRole("button", { name: "Approve", exact: true }).click();
      await expectToast(page, "Invoice approved.");
      await expect(page.getByTestId("review-state")).toHaveText("In your books");
      await context.close();
    });

    test("categories: save, split between two, a split that does not add up, payment, change payment and void", async ({ browserWithDiagnostics: browser }) => {
      const { context, page } = await openReview(browser, seed.invoices.coding);
      await page.getByLabel("Category", { exact: true }).selectOption({ label: "Premises" });
      await page.getByRole("button", { name: "Save", exact: true }).click();
      await expectToast(page, "Saved.");
      await expect(page.locator("#main").getByRole("alert")).toHaveCount(0);

      await page.getByRole("button", { name: "Split between categories" }).click();
      await page.getByLabel("Category 2").selectOption({ label: "Staff costs" });
      await page.getByLabel("Amount 1").fill("100.00");
      await page.getByLabel("Amount 2").fill("10");
      await expect(page.getByText("Left to assign: £10.00")).toBeVisible();
      await page.getByRole("button", { name: "Save", exact: true }).click();
      await expect(page.getByTestId("coding-error")).toContainText("left to assign must be £0.00");
      await runUiGates(page, width, { wholePage: true });
      await page.getByLabel("Amount 2").fill("20");
      await page.getByRole("button", { name: "Save", exact: true }).click();
      await expectToast(page, "Saved.");
      await expect(page.getByTestId("coding-error")).toHaveCount(0);

      // Payment from the account: the step opens with the invoice's date and total.
      await page.getByRole("button", { name: "Approve invoice" }).click();
      await expect(page.getByText("How was it paid?")).toBeFocused();
      await page.getByRole("radio", { name: "Main bank" }).check();
      await expect(page.getByText("Paid on 1 Aug 2026, £120.00")).toBeVisible();
      await page.getByText("Change date or amount").click();
      await expect(page.getByLabel("Paid on")).toHaveValue("2026-08-01");
      await expect(page.getByLabel("Amount taken")).toHaveValue("120.00");
      await runUiGates(page, width, { wholePage: true });
      await page.getByRole("button", { name: "Approve", exact: true }).click();
      await expectToast(page, "Invoice approved.");
      await expect(page.getByTestId("payment-summary")).toHaveText("Paid from Main bank on 1 Aug 2026: £120.00");
      await expect(page.getByRole("heading", { name: "Payment" })).toBeFocused();
      await expect(page.getByRole("button", { name: "Approve invoice" })).toHaveCount(0);

      await page.getByRole("button", { name: "Change payment" }).click();
      await page.getByLabel("Not paid yet").check();
      await page.getByRole("button", { name: "Save payment" }).click();
      await expectToast(page, "Invoice not paid.");
      await expect(page.getByTestId("payment-summary")).toHaveText("Not paid yet");
      await expect(page.getByRole("button", { name: "Mark as paid" })).toBeFocused();

      // Void asks first: Cancel keeps the invoice, Void invoice removes it from use.
      await page.getByRole("button", { name: "Void invoice" }).click();
      const dialog = page.getByRole("dialog");
      await expect(dialog).toContainText("Void this invoice?");
      await expect(dialog).toContainText("its payment is removed from your movements");
      await dialog.getByRole("button", { name: "Cancel" }).click();
      await expect(dialog).toBeHidden();
      await expect(page.getByTestId("review-state")).toHaveText("In your books");
      await page.getByRole("button", { name: "Void invoice" }).click();
      await dialog.getByRole("button", { name: "Void invoice" }).click();
      await expectToast(page, "Invoice voided.");
      await expect(page.getByText("This invoice was voided.")).toBeVisible();
      await expect(page.getByTestId("review-state")).toHaveText("Voided");
      await expect(page.getByLabel("Supplier", { exact: true })).toHaveCount(0);
      await expect(page.getByRole("button", { name: "Review again" })).toBeVisible();
      await expect(page.getByRole("button", { name: "Save", exact: true })).toHaveCount(0);
      await expect(page.getByRole("button", { name: /Change payment|Mark as paid|^Void invoice$/ })).toHaveCount(0);
      await runUiGates(page, width, { wholePage: true });
      await context.close();
    });
  });
}

for (const key of ["390", "1280"] as const) test.describe(`invoice review ${key}`, () => registerInvoiceReview(VIEWPORTS[key]));
