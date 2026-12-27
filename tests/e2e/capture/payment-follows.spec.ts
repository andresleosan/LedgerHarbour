import type { Page } from "@playwright/test";

import { expect, test } from "../fixtures";
import { createApprovedBusiness } from "../helpers/business";
import { signIn } from "../helpers/session";
import { DESKTOP, api, firstCompile, setUpBooks } from "./capture-helpers";

/** The test reader does not say what a paper is, and one account is all this business has: both are said for it here. */
async function readAs(page: Page, codeOf: (invoiceId: string) => "paper_paid" | "paper_payment_unsure") {
  await page.route((url) => /\/api\/invoices\/[^/]+\/review$/.test(url.pathname), async (route) => {
    if (route.request().method() !== "GET") { await route.fallback(); return; }
    const response = await route.fetch();
    const review = await response.json() as { warnings?: unknown[] };
    const code = codeOf(new URL(route.request().url()).pathname.split("/")[3]);
    await route.fulfill({ response, json: { ...review, warnings: [...(review.warnings ?? []), { field: "document", code }] } });
  });
  await page.route((url) => /\/money-accounts$/.test(url.pathname), async (route) => {
    const response = await route.fetch();
    await route.fulfill({ response, json: (await response.json() as { kind: string }[]).filter((account) => account.kind === "bank") });
  });
}

test("a payment proposed from the paper follows the corrected total and date, and is only proposed when the paper says it was paid", async ({ page, browserWithDiagnostics: browser }) => {
  test.setTimeout(300_000);
  const suffix = Date.now().toString();
  await page.setViewportSize(DESKTOP);
  await signIn(page, `payment-follows-${suffix}@example.com`);
  const businessId = await createApprovedBusiness(browser, page, `Payment Follows ${suffix}`);
  const { bankId } = await setUpBooks(page, businessId);
  const upload = async (name: string) => {
    await page.goto(`/business/${businessId}/upload?locale=en`);
    await page.locator('input[type="file"][multiple]').setInputFiles({ name, mimeType: "application/pdf", buffer: Buffer.from(`%PDF-1.7\n% ${name}\n1 0 obj\n<<>>\nendobj\nstartxref\n0\n%%EOF\n`) });
    const row = page.getByRole("listitem").filter({ hasText: name });
    await expect(row).toHaveAttribute("data-group", "review", firstCompile);
    const href = (await row.getByRole("link", { name: /Review this invoice$/ }).getAttribute("href"))!;
    return { href, id: href.match(/invoices\/([^?]+)\?/)![1] };
  };
  const paid = await upload("paid.pdf");
  const unsure = await upload("unsure.pdf");

  await readAs(page, (invoiceId) => (invoiceId === paid.id ? "paper_paid" : "paper_payment_unsure"));
  await page.goto(paid.href);
  const review = page.getByTestId("simple-review");
  await expect(review.getByText("Paid on 1 Aug 2026, £120.00")).toBeVisible(firstCompile);
  await expect(page.getByTestId("chosen-category")).toBeVisible(firstCompile);
  // The reader took the wrong total and the wrong day: the owner corrects both, and what left the bank is the same money.
  const correct = async (field: string, value: string) => {
    await review.locator(`[data-detail="${field}"] button`).click();
    await review.locator(`[data-detail="${field}"] input`).first().fill(value);
    await review.locator(`[data-detail="${field}"]`).getByRole("button", { name: /^Save/ }).click();
    await expect(review.locator(`[data-detail="${field}"] input`)).toHaveCount(0);
  };
  await correct("total", "210.00");
  await correct("invoiceDate", "2026-08-03");
  await expect(review.getByText("Paid on 3 Aug 2026, £210.00")).toBeVisible();
  await page.getByRole("button", { name: "Approve", exact: true }).click();
  await expect.poll(async () => (await api<{ invoice: Record<string, unknown> }>(page, `/api/invoices/${paid.id}/review`)).invoice.reviewState).toBe("approved");
  const { invoice } = await api<{ invoice: Record<string, unknown> }>(page, `/api/invoices/${paid.id}/review`);
  expect(invoice).toMatchObject({ total: "210.00", paymentStatus: "paid", paidAccountId: bankId, paidOn: "2026-08-03", amountDebited: "210.00" });

  // The next one comes up by itself. Not known whether it was paid: nothing is marked, so one tap never takes money out of the bank.
  await expect(page).toHaveURL(new RegExp(unsure.id), firstCompile);
  await expect(page.getByTestId("chosen-category")).toBeVisible(firstCompile);
  await expect(review.locator('[data-block="payment"]')).toBeVisible();
  await expect(review.locator('[data-block="payment"] input[type="radio"]:checked')).toHaveCount(0);

  // On a slow connection, approving waits for what is still being saved instead of taking it for a change made elsewhere.
  await page.route((url) => url.pathname.endsWith(`/invoices/${unsure.id}/review`), async (route) => {
    const body = route.request().method() === "PATCH" ? route.request().postDataJSON() as { coding?: unknown; approving?: boolean } : {};
    if (body.coding && !body.approving) await new Promise((resolve) => setTimeout(resolve, 3_000));
    await route.fallback();
  });
  await correct("total", "130.00");
  await page.getByRole("button", { name: "Approve", exact: true }).click();
  await expect.poll(async () => (await api<{ invoice: Record<string, unknown> }>(page, `/api/invoices/${unsure.id}/review`)).invoice.reviewState).toBe("approved");
});
