import type { Page } from "@playwright/test";

import { expect, test } from "../fixtures";
import { browserApiRequest } from "../helpers/browser-api";
import { createApprovedBusiness } from "../helpers/business";
import { openMore } from "../helpers/more-menu";
import { signIn } from "../helpers/session";

test.describe.configure({ mode: "serial" });


const pdf = (name: string, marker: string) => ({
  name,
  mimeType: "application/pdf",
  buffer: Buffer.from(`%PDF-1.7\n% ${marker}\n1 0 obj\n<<>>\nendobj\nstartxref\n0\n%%EOF\n`),
});

async function uploadThroughApi(page: Page, businessId: string, file: ReturnType<typeof pdf>) {
  return browserApiRequest(page, `/api/businesses/${businessId}/documents`, { method: "POST", multipart: { file } });
}

const row = (page: Page, name: string) => page.getByTestId("document-row").filter({ hasText: name });

test("lists uploaded documents with their status and actions on desktop, mobile and in Spanish", async ({ browserWithDiagnostics: browser }) => {
  const ownerContext = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const owner = await ownerContext.newPage();
  await signIn(owner, "documents-list-owner@example.com");
  const businessId = await createApprovedBusiness(browser, owner, "E2E Documents List Harbour");

  // Loading the page first also makes another bundle create the shared in-memory repositories.
  await owner.goto(`/business/${businessId}/documents?locale=en`);
  await expect(owner.getByRole("heading", { name: "Documents", level: 1 })).toBeVisible();
  await expect(owner.getByText("No documents yet.")).toBeVisible();
  await expect(owner.getByRole("main").getByRole("link", { name: "Upload", exact: true }).last()).toHaveAttribute("href", `/business/${businessId}/upload?locale=en`);

  const read = pdf("read-invoice.pdf", "documents-list-read");
  const readUpload = await uploadThroughApi(owner, businessId, read);
  expect(readUpload.status, readUpload.body).toBe(201);
  const readId = (JSON.parse(readUpload.body) as { id: string }).id;
  const processed = await browserApiRequest(owner, `/api/documents/${readId}/process`, { method: "POST", data: {} });
  expect(processed.status, processed.body).toBe(202);
  const waitingUpload = await uploadThroughApi(owner, businessId, pdf("waiting-invoice.pdf", "documents-list-waiting"));
  expect(waitingUpload.status, waitingUpload.body).toBe(201);

  // A real duplicate (not stubbed) must answer 409, not 500, in the memory-mode dev server.
  const duplicate = await uploadThroughApi(owner, businessId, { ...read, name: "read-invoice-again.pdf" });
  expect(duplicate.status, duplicate.body).toBe(409);
  expect(JSON.parse(duplicate.body)).toMatchObject({ error: { code: "DOCUMENT_DUPLICATE_CHECKSUM" } });

  const listed = await browserApiRequest(owner, `/api/businesses/${businessId}/documents`);
  expect(listed.status, listed.body).toBe(200);
  expect(listed.body).not.toContain("privateObjectKey");
  const documents = (JSON.parse(listed.body) as { documents: { id: string; status: string; invoiceId: string | null; canRetry: boolean }[] }).documents;
  expect(documents).toHaveLength(2);
  const readInvoiceId = documents.find((document) => document.id === readId)?.invoiceId;
  expect(readInvoiceId).toBeTruthy();

  await owner.goto(`/business/${businessId}?locale=en`);
  await owner.getByRole("navigation", { name: "Workspace" }).getByRole("link", { name: "Purchases" }).click();
  await owner.locator(".section-nav").getByRole("link", { name: "Documents" }).click();
  await expect(owner).toHaveURL(new RegExp(`/business/${businessId}/documents\\?locale=en`));

  const readRow = row(owner, "read-invoice.pdf");
  await expect(readRow).toContainText("To review");
  // The row opens the paper; its invoice is the first thing in its menu, and then the download.
  await expect(readRow.getByRole("button", { name: /See the paper, in a new tab/ })).toBeVisible();
  const sheet = await openMore(readRow);
  await expect(sheet.getByRole("link").first()).toHaveText("See its invoice");
  await expect(sheet.getByRole("link").first()).toHaveAttribute("href", `/business/${businessId}/invoices/${readInvoiceId}?locale=en`);
  await expect(sheet.getByRole("link", { name: "Download", exact: true })).toHaveAttribute("href", `/api/documents/${readId}/download`);
  await owner.keyboard.press("Escape");
  // What is rarely needed is behind "More": the download and the way out of a paper taken for an invoice.
  const waitingRow = row(owner, "waiting-invoice.pdf");
  await expect(waitingRow).toContainText("Waiting to be read");
  await openMore(waitingRow);
  await expect(sheet).toContainText("waiting-invoice.pdf");
  await expect(sheet.getByRole("link", { name: "Download", exact: true })).toBeVisible();
  await expect(sheet.getByRole("link", { name: "See its invoice" })).toHaveCount(0);
  await owner.keyboard.press("Escape");
  for (const name of ["Read again", "Fill in by hand"]) await expect(waitingRow.getByRole("button", { name })).toHaveCount(0);
  await expect(owner.getByRole("button", { name: "Read again" })).toHaveCount(0);

  await owner.setViewportSize({ width: 390, height: 844 });
  await owner.reload();
  await expect(row(owner, "read-invoice.pdf")).toBeVisible();
  const overflow = await owner.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(0);
  // Without the ones inside a closed «⋯», which have no size until it opens.
  const targets = await owner.getByRole("main").locator("[data-testid=document-row] button:visible").all();
  expect(targets.length).toBeGreaterThan(0);
  for (const target of targets) {
    const box = await target.boundingBox();
    expect(box?.height ?? 0).toBeGreaterThanOrEqual(44);
  }
  const openReview = row(owner, "read-invoice.pdf").getByRole("button", { name: /See the paper, in a new tab/ });
  await openReview.focus();
  await owner.keyboard.press("Tab");
  await owner.keyboard.press("Shift+Tab");
  await expect(openReview).toBeFocused();
  // The whole row opens the paper, so the whole row carries the ring.
  expect(await row(owner, "read-invoice.pdf").locator(".lh-row-head").evaluate((element) => getComputedStyle(element).outlineStyle)).not.toBe("none");

  await owner.goto(`/business/${businessId}/documents?locale=es`);
  await expect(owner.getByRole("heading", { name: "Documentos", level: 1 })).toBeVisible();
  await expect(row(owner, "read-invoice.pdf")).toContainText("Por revisar");
  await expect((await openMore(row(owner, "read-invoice.pdf"))).getByRole("link", { name: "Ver su factura" })).toHaveAttribute("href", `/business/${businessId}/invoices/${readInvoiceId}?locale=es`);
  await owner.keyboard.press("Escape");
  await expect(row(owner, "waiting-invoice.pdf")).toContainText("Pendiente de lectura");
  await expect((await openMore(row(owner, "waiting-invoice.pdf"))).getByRole("link", { name: "Descargar", exact: true })).toBeVisible();

  const outsiderContext = await browser.newContext();
  const outsider = await outsiderContext.newPage();
  await signIn(outsider, "documents-list-outsider@example.com");
  const blocked = await browserApiRequest(outsider, `/api/businesses/${businessId}/documents`);
  expect(blocked.status).toBe(403);
  expect(blocked.body).not.toContain("read-invoice.pdf");

  await outsiderContext.close();
  await ownerContext.close();
});
