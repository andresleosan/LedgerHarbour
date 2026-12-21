import { buildSyntheticTemplate } from "../fixtures/workbook/synthetic-template";
import { expect, test } from "./fixtures";
import { hydrated } from "./helpers/ui-gates";
import { createApprovedBusiness } from "./helpers/business";
import { browserApiRequest } from "./helpers/browser-api";
import { signIn } from "./helpers/session";
import { ceiling, upTo } from "./helpers/ceilings";

test.describe.configure({ mode: "serial" });


test("verifies the local MVP critical path and cross-tenant access block", async ({ browserWithDiagnostics: browser }, testInfo) => {
  // The walk opens a dozen routes the dev server has not compiled yet; on a busy runner that alone can pass the 90 s default.
  test.setTimeout(upTo(ceiling.s120));
  // The server keeps its memory between attempts, so each repeat and retry signs in as its own owners.
  const run = `${testInfo.repeatEachIndex}-${testInfo.retry}`;
  const ownerContext = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const owner = await ownerContext.newPage();
  await signIn(owner, `task11-owner-${run}@example.com`);
  const businessId = await createApprovedBusiness(browser, owner, "Task Eleven Harbour");

  await owner.goto(`/business/${businessId}?locale=en`);
  await expect(owner.getByRole("heading", { name: "Task Eleven Harbour" })).toBeVisible();
  await expect(owner.getByRole("main").getByText("Documents")).toBeVisible();
  await expect(owner.getByRole("main").getByText("Invoices needing review")).toBeVisible();
  await expect(owner.getByText("0", { exact: true }).first()).toBeVisible();

  await owner.goto(`/business/${businessId}/upload`);
  const processResponsePromise = owner.waitForResponse((response) => response.url().endsWith("/process") && response.request().method() === "POST");
  await owner.locator('input[type="file"][multiple]').setInputFiles({
    name: "task11-invoice.pdf",
    mimeType: "application/pdf",
    buffer: Buffer.from("%PDF-1.7\n1 0 obj\n<<>>\nendobj\nstartxref\n0\n%%EOF\n"),
  });
  const download = owner.getByRole("link", { name: "Download task11-invoice.pdf" });
  await expect(download).toBeVisible();
  const downloadHref = await download.getAttribute("href");
  expect(downloadHref).toMatch(/\/api\/documents\/.+\/download/);

  const documentId = downloadHref?.match(/documents\/([^/]+)\/download/)?.[1];
  expect(documentId).toBeTruthy();

  const processResponse = await processResponsePromise;
  expect(processResponse.url()).toContain(`/api/documents/${documentId}/process`);
  expect(processResponse.status()).toBe(202);
  await expect(processResponse.json()).resolves.toMatchObject({ job: { documentId, status: "completed" } });
  await expect(owner.getByRole("listitem").filter({ hasText: "task11-invoice.pdf" }).getByRole("status")).toContainText("Ready for review");
  // The success link opens the review of the invoice just read.
  const reviewLink = owner.getByRole("link", { name: "Review this invoice" });
  await expect(reviewLink).toHaveCount(1);
  const reviewHref = await reviewLink.getAttribute("href");
  expect(reviewHref).toMatch(new RegExp(`/business/${businessId}/invoices/[^?]+\\?locale=en`));
  const invoiceId = reviewHref?.match(/invoices\/([^?]+)\?/)?.[1];
  expect(invoiceId).toBeTruthy();

  const directReview = await browserApiRequest(owner, `/api/invoices/${invoiceId}/review`);
  const directReviewResponse = { status: directReview.status, body: JSON.parse(directReview.body) };
  expect(directReviewResponse.status).toBe(200);
  expect(directReviewResponse.body.invoice).toMatchObject({ id: invoiceId, reviewState: "needs_review" });

  const reviewResponse = owner.waitForResponse((response) => response.url().endsWith(`/api/invoices/${invoiceId}/review`) && response.request().method() === "GET");
  await reviewLink.click();
  expect((await reviewResponse).status()).toBe(200);
  await expect(owner).toHaveURL(`/business/${businessId}/invoices/${invoiceId}?locale=en`);
  // On a phone the review opens guided (LH-082); "view=form" is the full form this check fills in.
  await owner.goto(`/business/${businessId}/invoices/${invoiceId}?locale=es&view=form`);
  await expect(owner).toHaveURL(`/business/${businessId}/invoices/${invoiceId}?locale=es&view=form`);
  await expect(owner.getByRole("heading", { name: /Campos extraídos/ })).toBeVisible();
  await expect(owner.getByText(/confianza baja/i).first()).toBeVisible();
  await owner.getByLabel(/proveedor/i).fill("Corrected Supplier");
  await owner.getByLabel(/número de factura/i).fill("TASK-11-001");
  await owner.getByLabel(/notas/i).fill("Reviewed in Task 11");
  // Approval needs a code from the chart of accounts, which comes from the business's template.
  const template = await browserApiRequest(owner, `/api/businesses/${businessId}/template`, {
    method: "POST",
    multipart: { file: { name: "accounts.xlsx", mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", buffer: await buildSyntheticTemplate() } },
  });
  expect(template.status).toBeLessThan(300);
  const headings = JSON.parse((await browserApiRequest(owner, `/api/businesses/${businessId}/headings`)).body) as Array<{ id: string; isActive: boolean; blockedReason: string | null }>;
  const headingId = headings.find((heading) => heading.isActive && heading.blockedReason === null)?.id;
  expect(headingId).toBeTruthy();
  const savedResponse = await owner.evaluate(async ({ id, headingId }) => {
    const response = await fetch(`/api/invoices/${id}/review`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ supplier: "Corrected Supplier", invoiceNumber: "TASK-11-001", notes: "Reviewed in Task 11", coding: [{ headingId, amount: "120.00" }] }),
    });
    return { status: response.status, body: await response.json() };
  }, { id: invoiceId, headingId });
  expect(savedResponse.status).toBe(200);
  expect(savedResponse.body).toMatchObject({ supplier: "Corrected Supplier", invoiceNumber: "TASK-11-001", notes: "Reviewed in Task 11" });

  const approveResponse = await owner.evaluate(async (id) => {
    const response = await fetch(`/api/invoices/${id}/review`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "approve", payment: { status: "unpaid" } }),
    });
    return { status: response.status, body: await response.json() };
  }, invoiceId);
  expect(approveResponse.status).toBe(200);
  expect(approveResponse.body).toMatchObject({ reviewState: "approved" });

  const approvedReview = await owner.evaluate(async (url) => (await fetch(url)).json(), `/api/invoices/${invoiceId}/review`) as { invoice: { reviewState: string; notes: string; supplier: string } };
  expect(approvedReview.invoice.reviewState).toBe("approved");
  const editAfterApprovalResult = await browserApiRequest(owner, `/api/invoices/${invoiceId}/review`, {
    method: "PATCH",
    data: { notes: "Should not change" },
  });
  const editAfterApproval = { status: editAfterApprovalResult.status, body: JSON.parse(editAfterApprovalResult.body) };
  expect(editAfterApproval.status).toBe(409);
  expect((await owner.evaluate(async (url) => (await fetch(url)).json(), `/api/invoices/${invoiceId}/review`)).invoice).toMatchObject({ reviewState: "approved", notes: "Reviewed in Task 11", supplier: "Corrected Supplier" });

  await owner.goto(`/business/${businessId}/invoices?locale=es`);
  await expect(owner.getByRole("heading", { name: /Facturas/ })).toBeVisible();
  // On a phone the language switcher is in the More sheet.
  await (await hydrated(owner.getByRole("button", { name: "Más", exact: true }))).click();
  await expect(owner.getByRole("link", { name: "Español" })).toBeVisible();

  await owner.goto(`/business/${businessId}/upload?locale=es`);
  await expect(owner.getByRole("heading", { name: "Cargar un documento" })).toBeVisible();
  // The language switcher is in the More sheet on a phone, opened here from the keyboard so the focus ring shows.
  await (await hydrated(owner.getByRole("button", { name: "Más", exact: true }))).focus();
  await owner.keyboard.press("Enter");
  await owner.getByRole("link", { name: "English" }).focus();
  await expect(owner.getByRole("link", { name: "English" })).toBeFocused();
  await expect(owner.getByRole("link", { name: "English" })).toHaveCSS("outline-style", "solid");
  await owner.keyboard.press("Escape");
  await owner.emulateMedia({ reducedMotion: "reduce" });
  expect(await owner.evaluate(() => window.matchMedia("(prefers-reduced-motion: reduce)").matches)).toBe(true);
  expect(await owner.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
    await owner.evaluate(() => document.documentElement.clientWidth),
  );

  const otherContext = await browser.newContext();
  const other = await otherContext.newPage();
  await signIn(other, `task11-other-${run}@example.com`);
  const otherBusinessId = await createApprovedBusiness(browser, other, "Task Eleven Other Harbour");
  await other.goto(`/business/${businessId}`);
  await expect(other).toHaveURL(/\/portfolio(\?locale=en)?$/);
  const crossTenantReview = await browserApiRequest(other, `/api/invoices/${invoiceId}/review`);
  expect(crossTenantReview.status).toBe(403);
  const crossTenant = await browserApiRequest(other, downloadHref as string);
  expect(crossTenant.status).toBe(403);
  expect(otherBusinessId).not.toBe(businessId);

  await ownerContext.close();
  await otherContext.close();
});
