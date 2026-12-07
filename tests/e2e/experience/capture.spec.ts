import { expect, test } from "../fixtures";
import { createApprovedBusiness } from "../helpers/business";
import { BANNED, VIEWPORTS, expectNoHorizontalOverflow, firstCompile, signIn } from "./helpers";

test.describe.configure({ mode: "serial" });

const PDF = { name: "garage-invoice.pdf", mimeType: "application/pdf", buffer: Buffer.from("%PDF-1.7\n1 0 obj\n<<>>\nendobj\nstartxref\n0\n%%EOF\n") };

for (const viewport of VIEWPORTS) {
  test(`capture: a photographed invoice appears in the inbox with what is asked, why and what happens if it is skipped, at ${viewport.name}`, async ({ browserWithDiagnostics: browser }) => {
    test.setTimeout(300_000);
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
    const item = page.getByTestId("inbox-item").filter({ hasText: "Check the invoice from" });
    await expect(item).toHaveCount(1, firstCompile);
    await expect(item).toContainText("Why we ask");
    await expect(item).toContainText("If you leave it");
    await expect(item).toContainText("It is left out of your books and of any GST you could claim.");
    await expect(item.getByRole("link", { name: "Open" })).toHaveAttribute("href", new RegExp(`/business/${businessId}/invoices/[^?]+\\?locale=en`));
    await expect(page.getByRole("main")).not.toContainText(BANNED);
    await expectNoHorizontalOverflow(page, `${viewport.name} inbox`);
    await context.close();
  });
}
