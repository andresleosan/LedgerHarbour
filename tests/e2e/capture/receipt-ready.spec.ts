import { expect, test } from "../fixtures";
import { createApprovedBusiness } from "../helpers/business";
import { signIn } from "../helpers/session";
import { expectToast } from "../helpers/ui-gates";
import { DESKTOP, PHONE, api, expectNoOverflow, expectTargets, firstCompile, receiptPhoto, setUpBooks, shot } from "./capture-helpers";

test("LH-082 a receipt read by the reader: check the cards, choose with taps, check answers, approve", async ({ page, browserWithDiagnostics: browser }) => {
  test.setTimeout(300_000);
  const suffix = Date.now().toString();
  await page.setViewportSize(PHONE);
  await signIn(page, `capture-receipt-${suffix}@example.com`);
  const businessId = await createApprovedBusiness(browser, page, `Capture Receipt ${suffix}`);
  const { cashId } = await setUpBooks(page, businessId);

  // P1: choose "Receipt", see the photo tips, upload a photo.
  await page.goto(`/business/${businessId}/upload?locale=en`);
  await expect(page.getByRole("group", { name: "What are you uploading?" })).toBeVisible(firstCompile);
  await page.getByRole("radio", { name: /Receipt/ }).check();
  await expect(page.getByText("All four edges in view")).toBeVisible();
  await expectNoOverflow(page, "upload");
  await expectTargets(page, "upload");
  await shot(page, "01-upload-receipt-390");
  await page.locator('input[type="file"][multiple]').setInputFiles({ name: "supplier-Example_Cafe-receipt.jpg", mimeType: "image/jpeg", buffer: await receiptPhoto(page.context().browser()!) });
  const row = page.getByRole("listitem").filter({ hasText: "supplier-Example_Cafe-receipt.jpg" });
  await expect(row.getByRole("status")).toContainText("Ready for review: check 2 details", firstCompile);
  await shot(page, "02-upload-ready-390");
  const review = row.getByRole("link", { name: "Review this invoice" });
  await expect(review).toHaveAttribute("href", /&paper=receipt$/);
  const invoiceId = (await review.getAttribute("href"))!.match(/invoices\/([^?]+)\?/)![1];
  await review.click();

  // P3: the cards, in the receipt's order, with the counter; the two the reader was unsure of say "Check this".
  await expect(page.getByRole("heading", { level: 1, name: "Receipt from Example Cafe" })).toBeVisible(firstCompile);
  await expect(page.getByTestId("capture-counter")).toHaveText("2 of 5 left to check");
  const supplierCard = page.locator('[data-card="supplier"]');
  await expect(supplierCard.getByText("Check this")).toBeVisible();
  await expectNoOverflow(page, "cards");
  await expectTargets(page, "cards");
  await shot(page, "03-review-cards-390");

  // "Looks right" confirms one; focus goes on to the next one waiting.
  await supplierCard.getByRole("button", { name: "Supplier looks right" }).or(supplierCard.getByRole("button", { name: "Shop looks right" })).click();
  await expect(page.getByTestId("capture-counter")).toHaveText("1 of 5 left to check");
  await expect(page.locator('[data-card="invoiceNumber"] [data-card-primary]').first()).toBeFocused();

  // "Change" opens the control in the card; "No number" gives the receipt one made by the app.
  await page.locator('[data-card="invoiceNumber"]').getByRole("button", { name: /^Change/ }).click();
  await page.getByRole("button", { name: "No number" }).click();
  await page.locator('[data-card="invoiceNumber"]').getByRole("button", { name: /^Save/ }).click();
  await expect(page.getByTestId("capture-counter")).toHaveText("All details checked");
  await expect(page.locator('[data-card="invoiceNumber"]')).toContainText(/TICKET-20260801-[A-Z0-9]{1,6}/);

  // P6: the category from the sheet, the GST in one tap, the payment with what the paper says already filled in.
  await page.getByRole("button", { name: "See all categories" }).click();
  await page.getByLabel("Search categories").fill("prem");
  await page.getByRole("button", { name: "Premises" }).click();
  await page.getByRole("radio", { name: "Standard rate (GST charged)" }).check();
  await page.getByRole("radio", { name: "With the business's cash" }).check();
  await expect(page.getByRole("radio", { name: /Cash float/ })).toBeChecked();
  await expect(page.getByText("Paid on 1 Aug 2026, £120.00")).toBeVisible();
  await expectNoOverflow(page, "cards with payment");
  await shot(page, "04-review-blocks-390");

  // The action bar stays above the tab bar and never covers the last control.
  const bar = page.locator(".lh-sticky-actions").last();
  const tabBar = page.locator(".shell-tabbar");
  const [barBox, tabBox] = [await bar.boundingBox(), await tabBar.boundingBox()];
  expect(barBox && tabBox && barBox.y + barBox.height <= tabBox.y + 1).toBeTruthy();

  // P7: check answers, then approve.
  await bar.getByRole("button", { name: "Continue" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Check and approve" })).toBeFocused();
  await expect(page.locator('[data-check-row="invoiceNumber"]')).toContainText("TICKET-");
  await expect(page.locator('[data-check-row="dueDate"]')).toContainText("Not given");
  await expectNoOverflow(page, "check answers");
  await expectTargets(page, "check answers");
  await shot(page, "05-check-answers-390");
  await page.getByRole("button", { name: "Approve", exact: true }).click();
  await expectToast(page, "Invoice approved.");
  await expect(page.getByTestId("capture-done")).toBeVisible();
  await expect(page.getByRole("link", { name: "Upload another" })).toHaveAttribute("href", /paper=receipt/);
  await shot(page, "06-approved-390");

  const approved = await api<{ invoice: { reviewState: string; paymentStatus: string; paidAccountId: string; invoiceNumber: string } }>(page, `/api/invoices/${invoiceId}/review`);
  expect(approved.invoice).toMatchObject({ reviewState: "approved", paymentStatus: "paid", paidAccountId: cashId });
  expect(approved.invoice.invoiceNumber).toMatch(/^TICKET-20260801-/);

  // The desktop keeps its form; the list and the upload page fit at 1280 too.
  await page.setViewportSize(DESKTOP);
  await page.goto(`/business/${businessId}/invoices/${invoiceId}?locale=en`);
  await expect(page.getByRole("heading", { name: "Extracted fields" })).toBeVisible(firstCompile);
  await expectNoOverflow(page, "review at 1280");
  await page.goto(`/business/${businessId}/upload?locale=en`);
  await expect(page.getByRole("radio", { name: /Receipt/ })).toBeChecked();
  await expectNoOverflow(page, "upload at 1280");
});
