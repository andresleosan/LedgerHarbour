import { expect, test } from "../fixtures";
import { createApprovedBusiness } from "../helpers/business";
import { signIn } from "../helpers/session";
import { expectToast } from "../helpers/ui-gates";
import { relayFetches } from "../documents/relay-fetch";
import { DESKTOP, PHONE, api, expectNoOverflow, expectTargets, firstCompile, readerSwitchedOff, receiptPhoto, setUpBooks, shot } from "./capture-helpers";

test("LH-082 reader off, reading failed: fill a receipt in by hand, one question per screen, then approve", async ({ page, browserWithDiagnostics: browser }) => {
  test.setTimeout(300_000);
  const suffix = Date.now().toString();
  await page.setViewportSize(PHONE);
  await signIn(page, `capture-manual-${suffix}@example.com`);
  const businessId = await createApprovedBusiness(browser, page, `Capture Manual ${suffix}`);
  await setUpBooks(page, businessId);
  await readerSwitchedOff(page);
  // The failed reading answers 502; relayed, so the browser does not log it as an error.
  await relayFetches(page, /^\/api\/(businesses\/[^/]+\/documents|documents\/[^/]+\/process)$/);

  // P1/P2: the reader is off; the basic reader tries and cannot read this photo.
  await page.goto(`/business/${businessId}/upload?locale=en`);
  await page.getByRole("radio", { name: /Receipt/ }).check();
  await expect(page.getByText("The reader on your computer is off.", { exact: false })).toBeVisible(firstCompile);
  await page.locator('input[type="file"][multiple]').setInputFiles({ name: "fail-reading-receipt.jpg", mimeType: "image/jpeg", buffer: await receiptPhoto(page.context().browser()!) });
  const row = page.getByRole("listitem").filter({ hasText: "fail-reading-receipt.jpg" });
  await expect(row.getByRole("alert")).toContainText("We could not read this file.", firstCompile);
  await expectNoOverflow(page, "failed upload");
  await expectTargets(page, "failed upload");
  await shot(page, "10-upload-failed-reader-off-390");
  await row.getByRole("button", { name: /^Fill in by hand/ }).click();

  // P5, step 1: the question is the page's h1; the answer box has the right keyboard and gets focus.
  await expect(page.getByRole("heading", { level: 1, name: "Which shop is it from?" })).toBeVisible(firstCompile);
  await expect(page.getByText("Step 1 of 8")).toBeVisible();
  const shop = page.getByLabel("Shop", { exact: true });
  await expect(shop).toBeFocused();
  await expect(shop).toHaveAttribute("enterkeyhint", "next");
  // "Where do I find it?" opens and shows the drawing of a receipt with the zone marked.
  await page.getByText("Where do I find it?").click();
  await expect(page.getByRole("img", { name: "Drawing of a till receipt with the top line, in the middle marked" })).toBeVisible();
  await expectNoOverflow(page, "step 1");
  await expectTargets(page, "step 1");
  await shot(page, "11-manual-step-shop-390");

  // An empty answer is refused with words next to the box.
  await page.getByRole("button", { name: "Continue" }).click();
  await expect(page.locator("#main").getByRole("alert")).toContainText("Shop is needed");
  await shop.fill("Example Café");
  await shop.press("Enter");

  // Step 2: the date, with one-tap shortcuts; "Back" keeps what was typed.
  await expect(page.getByRole("heading", { level: 1, name: "What is the date of the receipt?" })).toBeVisible();
  await page.getByRole("button", { name: "Back" }).click();
  await expect(page.getByLabel("Shop", { exact: true })).toHaveValue("Example Café");
  await page.getByRole("button", { name: "Continue" }).click();
  await page.getByLabel("Date", { exact: true }).fill("2026-08-01");
  await shot(page, "12-manual-step-date-390");
  await page.getByRole("button", { name: "Continue" }).click();

  // Reloading half way resumes at the first question not answered yet.
  await expect(page.getByRole("heading", { level: 1, name: "What is the total?" })).toBeVisible();
  await page.reload();
  await expect(page.getByRole("heading", { level: 1, name: "What is the total?" })).toBeVisible(firstCompile);
  await expect(page.getByText("Step 3 of 8")).toBeVisible();
  const total = page.getByLabel("Total", { exact: true });
  await expect(total).toHaveAttribute("inputmode", "decimal");
  await total.fill("8.40");
  await page.getByRole("button", { name: "Continue" }).click();

  // GST: one tap. Number: "No number".
  await expect(page.getByRole("heading", { level: 1, name: "How much GST is on it?" })).toBeVisible();
  await page.getByRole("button", { name: "No GST on it" }).click();
  await page.getByRole("button", { name: "Continue" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "What is the receipt number?" })).toBeVisible();
  await page.getByRole("button", { name: "No number" }).click();
  await page.getByRole("button", { name: "Continue" }).click();

  // The category, the GST treatment and the payment: taps only.
  await expect(page.getByRole("heading", { level: 1, name: "What did you buy?" })).toBeFocused();
  await page.getByRole("button", { name: "See all categories" }).click();
  await page.getByLabel("Search categories").fill("prem");
  await page.getByRole("button", { name: "Premises" }).click();
  await shot(page, "13-manual-step-category-390");
  await page.getByRole("button", { name: "Continue" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Did it carry GST?" })).toBeVisible();
  await page.getByRole("button", { name: "Continue" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "How did you pay?" })).toBeVisible();
  await page.getByRole("radio", { name: "With my own money" }).check();
  await expectNoOverflow(page, "payment step");
  await expectTargets(page, "payment step");
  await shot(page, "14-manual-step-payment-390");
  await page.getByRole("button", { name: "Continue" }).click();

  // P7: check answers. "Change" opens only that question and comes back to its row.
  await expect(page.getByRole("heading", { level: 1, name: "Check and approve" })).toBeVisible();
  await expect(page.locator('[data-check-row="supplier"]')).toContainText("Example Café");
  await expect(page.locator('[data-check-row="invoiceNumber"]')).toContainText("TICKET-20260801-");
  await page.locator('[data-check-row="total"]').getByRole("button", { name: /^Change/ }).click();
  await expect(page.getByRole("heading", { level: 1, name: "What is the total?" })).toBeVisible();
  await page.getByLabel("Total", { exact: true }).fill("8.50");
  await page.getByRole("button", { name: "Save" }).click();
  await expect(page.locator('[data-check-row="total"]')).toContainText("£8.50");
  await expect(page.locator('[data-check-row="total"]').getByRole("button")).toBeFocused();
  await expectNoOverflow(page, "check answers");
  await shot(page, "15-manual-check-answers-390");

  const invoiceId = new URL(page.url()).pathname.split("/").pop()!;
  await page.getByRole("button", { name: "Approve", exact: true }).click();
  await expectToast(page, "Invoice approved.");
  const approved = await api<{ invoice: { reviewState: string; paymentStatus: string; supplier: string; total: string; taxAmount: string } }>(page, `/api/invoices/${invoiceId}/review`);
  expect(approved.invoice).toMatchObject({ reviewState: "approved", paymentStatus: "paid_privately", supplier: "Example Café", total: "8.50", taxAmount: "0.00" });

  await page.setViewportSize(DESKTOP);
  await expectNoOverflow(page, "approved at 1280");
});

test("LH-082 the list marks a paper left half way and offers to fill a failed one in by hand", async ({ page, browserWithDiagnostics: browser }) => {
  test.setTimeout(240_000);
  const suffix = Date.now().toString();
  await page.setViewportSize(PHONE);
  await signIn(page, `capture-later-${suffix}@example.com`);
  const businessId = await createApprovedBusiness(browser, page, `Capture Later ${suffix}`);
  await setUpBooks(page, businessId);
  await page.goto(`/business/${businessId}/upload?locale=en`);
  await page.locator('input[type="file"][multiple]').setInputFiles({ name: "later-invoice.pdf", mimeType: "application/pdf", buffer: Buffer.from("%PDF-1.7\n% later\n1 0 obj\n<<>>\nendobj\nstartxref\n0\n%%EOF\n") });
  const row = page.getByRole("listitem").filter({ hasText: "later-invoice.pdf" });
  await expect(row.getByRole("status")).toContainText("Ready for review", firstCompile);
  await row.getByRole("link", { name: "Review this invoice" }).click();
  await expect(page.getByTestId("capture-counter")).toBeVisible(firstCompile);
  // A PDF on a phone: the viewer says so and opens it in its own tab.
  await expect(page.getByRole("link", { name: /Open the original/ })).toBeVisible();
  await page.locator('[data-card="supplier"]').getByRole("button", { name: /looks right/ }).click();
  await expect(page.getByTestId("capture-counter")).toHaveText(/1 of \d+ left to check/);
  await page.getByRole("link", { name: "Finish later" }).click();
  await expect(page.getByTestId("invoice-half-done")).toHaveText("Half done", firstCompile);
  await expectNoOverflow(page, "invoice list");
  await shot(page, "16-list-half-done-390");
});
