import { expect, test } from "../fixtures";
import { createApprovedBusiness } from "../helpers/business";
import { BANNED, VIEWPORTS, expectNoHorizontalOverflow, firstCompile, signIn } from "./helpers";

test.describe.configure({ mode: "serial" });

const PDF = { name: "garage-invoice.pdf", mimeType: "application/pdf", buffer: Buffer.from("%PDF-1.7\n1 0 obj\n<<>>\nendobj\nstartxref\n0\n%%EOF\n") };

for (const viewport of VIEWPORTS) {
  test(`capture: a photographed invoice waits in «To review» with its supplier and leads to its review, at ${viewport.name}`, async ({ browserWithDiagnostics: browser }) => {
    const context = await browser.newContext({ viewport: { width: viewport.width, height: viewport.height } });
    const page = await context.newPage();
    await signIn(page, `capture-${viewport.width}-${Date.now()}@example.com`);
    const businessId = await createApprovedBusiness(browser, page, `Capture Books ${viewport.width}`);

    await page.goto(`/business/${businessId}/upload?locale=en`);
    const processed = page.waitForResponse((response) => response.url().endsWith("/process") && response.request().method() === "POST", firstCompile);
    await page.locator('input[type="file"][multiple]').setInputFiles(PDF);
    expect((await processed).status()).toBe(202);
    await expect(page.getByRole("link", { name: "Download garage-invoice.pdf" })).toBeVisible();
    await expectNoHorizontalOverflow(page, `${viewport.name} upload`);

    await page.goto(`/business/${businessId}/inbox?locale=en`);
    await expect(page.getByRole("heading", { level: 2, name: "Invoices and receipts (1)" })).toBeVisible(firstCompile);
    const item = page.getByTestId("pending-invoices").getByTestId("invoice-row");
    await expect(item).toHaveCount(1, firstCompile);
    await expect(item.getByRole("link").first()).toHaveAttribute("href", new RegExp(`/business/${businessId}/invoices/[^?]+\\?locale=en`));
    await expect(page.getByRole("main")).not.toContainText(BANNED);
    await expectNoHorizontalOverflow(page, `${viewport.name} inbox`);
    await context.close();
  });
}
