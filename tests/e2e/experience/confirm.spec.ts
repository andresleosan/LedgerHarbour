import { expect, test } from "../fixtures";
import { browserApiRequest } from "../helpers/browser-api";
import { VIEWPORTS, createBooks, expectNoHorizontalOverflow, firstCompile, signIn } from "./helpers";

test.describe.configure({ mode: "serial" });

const PDF = { name: "confirm-invoice.pdf", mimeType: "application/pdf", buffer: Buffer.from("%PDF-1.7\n1 0 obj\n<<>>\nendobj\nstartxref\n0\n%%EOF\n") };

for (const viewport of VIEWPORTS) {
  test(`confirm: opening an inbox item leads to the invoice, and approving it empties the inbox, at ${viewport.name}`, async ({ browserWithDiagnostics: browser }) => {
    test.setTimeout(420_000);
    const context = await browser.newContext({ viewport: { width: viewport.width, height: viewport.height } });
    const page = await context.newPage();
    await signIn(page, `confirm-${viewport.width}-${Date.now()}@example.com`);
    const { businessId, premisesId } = await createBooks(browser, page, `Confirm Books ${viewport.width}`);

    await page.goto(`/business/${businessId}/upload?locale=en`);
    const processed = page.waitForResponse((response) => response.url().endsWith("/process") && response.request().method() === "POST", firstCompile);
    await page.locator('input[type="file"][multiple]').setInputFiles(PDF);
    expect((await processed).status()).toBe(202);

    await page.goto(`/business/${businessId}/inbox?locale=en`);
    const item = page.getByTestId("inbox-item").filter({ hasText: "Check the invoice from" });
    await expect(item).toHaveCount(1, firstCompile);
    await item.getByRole("link", { name: "Open" }).click();
    await expect(page).toHaveURL(new RegExp(`/business/${businessId}/invoices/[^?]+\\?locale=en`));
    const invoiceId = new URL(page.url()).pathname.split("/").at(-1)!;
    await expectNoHorizontalOverflow(page, `${viewport.name} review`);

    // The owner confirms it: a category, then approval.
    const saved = await browserApiRequest(page, `/api/invoices/${invoiceId}/review`, { method: "PATCH", data: { supplier: "Garage Ltd", invoiceNumber: "G-1", coding: [{ headingId: premisesId, amount: "120.00" }] } });
    expect(saved.status, saved.body).toBe(200);
    const approved = await browserApiRequest(page, `/api/invoices/${invoiceId}/review`, { method: "PATCH", data: { action: "approve", payment: { status: "unpaid" } } });
    expect(approved.status, approved.body).toBe(200);

    await page.goto(`/business/${businessId}/inbox?locale=en`);
    await expect(page.getByTestId("inbox-item").filter({ hasText: "Check the invoice from" })).toHaveCount(0, firstCompile);
    await expectNoHorizontalOverflow(page, `${viewport.name} inbox`);
    await context.close();
  });
}
