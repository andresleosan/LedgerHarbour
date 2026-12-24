import type { Page } from "@playwright/test";

import { buildSyntheticTemplate } from "../../fixtures/workbook/synthetic-template";
import { expect, test } from "../fixtures";
import { browserApiRequest } from "../helpers/browser-api";
import { createApprovedBusiness } from "../helpers/business";
import { signIn } from "../helpers/session";
import { expectToast } from "../helpers/ui-gates";
import { ceiling, upTo } from "../helpers/ceilings";

const XLSX_TYPE = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
// The dev server compiles the template route, its reader and the review page on first use.
const firstCompile = { timeout: 90_000 };


async function uploadInvoice(page: Page, businessId: string, name: string) {
  await page.goto(`/business/${businessId}/upload?locale=en`);
  await page.locator('input[type="file"][multiple]').setInputFiles({
    name,
    mimeType: "application/pdf",
    buffer: Buffer.from(`%PDF-1.7\n% ${name}\n1 0 obj\n<<>>\nendobj\nstartxref\n0\n%%EOF\n`),
  });
  await expect(page.getByRole("listitem").filter({ hasText: name })).toHaveAttribute("data-group", "review", firstCompile);
}

async function openPendingReview(page: Page, businessId: string): Promise<string> {
  await page.goto(`/business/${businessId}/invoices?status=needs_review&locale=en`);
  const link = page.getByRole("link", { name: "Open review" });
  await expect(link).toHaveCount(1);
  const invoiceId = (await link.getAttribute("href"))?.match(/invoices\/([^?]+)\?/)?.[1];
  expect(invoiceId).toBeTruthy();
  // An invoice to review opens on the simple screen (LH-082); these checks are of the full form.
  await page.goto(`${await link.getAttribute("href")}&view=form`);
  await expect(page.getByRole("heading", { name: "Extracted fields" })).toBeVisible(firstCompile);
  return invoiceId as string;
}

// Chromium logs a real 4xx as a console error; the real status is asserted through the API first.
async function stubNextApproval(page: Page, status: number, code: string) {
  await page.evaluate(({ status, code }) => {
    const originalFetch = window.fetch.bind(window);
    let remaining = 1;
    window.fetch = async (input, init) => {
      if (remaining > 0 && init?.method === "PATCH" && typeof init.body === "string" && init.body.includes("\"approve\"")) {
        remaining -= 1;
        return new Response(JSON.stringify({ error: { code } }), { status, headers: { "Content-Type": "application/json" } });
      }
      return originalFetch(input, init);
    };
  }, { status, code });
}

async function expectNoHorizontalOverflow(page: Page) {
  for (const viewport of [{ width: 390, height: 844 }, { width: 1280, height: 800 }]) {
    await page.setViewportSize(viewport);
    const fits = await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth);
    expect(fits, `no horizontal overflow at ${viewport.width}px`).toBe(true);
  }
}

test("owner categorises invoices from the chart of accounts, gets the supplier's last category and splits an invoice", async ({ page, browserWithDiagnostics: browser }) => {
  test.setTimeout(upTo(ceiling.s150));
  const suffix = Date.now().toString();
  await signIn(page, `coding-${suffix}@example.com`);
  const businessId = await createApprovedBusiness(browser, page, `Coding Books ${suffix}`);
  await page.goto(`/business/${businessId}/invoices?locale=en`);
  const template = await browserApiRequest(page, `/api/businesses/${businessId}/template`, {
    method: "POST",
    multipart: { file: { name: "accounts.xlsx", mimeType: XLSX_TYPE, buffer: await buildSyntheticTemplate() } },
  });
  expect(template.status, template.body).toBeLessThan(300);

  await uploadInvoice(page, businessId, "coding-first.pdf");
  const firstId = await openPendingReview(page, businessId);
  const category = page.getByLabel("Category", { exact: true });
  await expect(category).toBeVisible();
  expect(await category.locator("optgroup").evaluateAll((groups) => groups.map((group) => group.getAttribute("label")))).toEqual(["Income", "Cost of sales", "Expenses", "Assets", "Liabilities", "Equity"]);
  await expect(category.locator("optgroup[label='Expenses'] option")).toHaveText(["Premises", "Staff costs", "Phone"]);
  await expect(category.locator("option", { hasText: "Motor - do not use" })).toHaveCount(0);

  // Confirm the extracted fields first so that the only thing missing for approval is the category.
  await page.getByRole("button", { name: "Save correction" }).click();
  await expectToast(page, "Correction saved.");
  // The list files the model's category by itself; without one the approval is refused.
  expect((await browserApiRequest(page, `/api/invoices/${firstId}/review`, { method: "PATCH", data: { coding: [] } })).status).toBe(200);
  const uncoded = await browserApiRequest(page, `/api/invoices/${firstId}/review`, { method: "PATCH", data: { action: "approve" } });
  expect(uncoded.status).toBe(409);
  expect(JSON.parse(uncoded.body).error.code).toBe("CODING_REQUIRED");
  await stubNextApproval(page, 409, "CODING_REQUIRED");
  // Approving asks how the invoice was paid first; "Not paid yet" creates no movement.
  await page.getByRole("button", { name: "Approve invoice" }).click();
  await page.getByLabel("Not paid yet").check();
  const approve = page.getByRole("button", { name: "Approve", exact: true });
  await approve.click();
  await expect(page.getByTestId("coding-error")).toContainText("Choose a category and save it before approving.");
  await expect(approve).toBeEnabled();

  await category.selectOption({ label: "Premises" });
  await page.getByRole("button", { name: "Save correction" }).click();
  await expectToast(page, "Correction saved.");
  await approve.click();
  await expectToast(page, "Invoice approved.");
  await expect(page.locator("#main").getByRole("alert")).toHaveCount(0);
  // Once approved it is told in a few lines, with nothing greyed out.
  await expect(category).toHaveCount(0);
  await expect(page.getByTestId("invoice-summary")).toContainText("Premises");

  await uploadInvoice(page, businessId, "coding-second.pdf");
  const secondId = await openPendingReview(page, businessId);
  expect(secondId).not.toBe(firstId);
  await expect(category.locator("option:checked")).toHaveText("Premises");
  // Supplier memory (AUT-2) now categorises the reading itself, so the page shows a saved category rather than a suggestion.
  await expect(page.getByText("Suggested from your last invoice from this supplier")).toHaveCount(0);

  await page.getByRole("button", { name: "Split between categories" }).click();
  await expect(page.getByLabel("Category 1").locator("option:checked")).toHaveText("Premises");
  await page.getByLabel("Category 2").selectOption({ label: "Staff costs" });
  await expect(page.getByText("Left to assign: £120.00")).toBeVisible();
  await page.getByLabel("Amount 1").fill("100.00");
  await expect(page.getByText("Left to assign: £20.00")).toBeVisible();
  await page.getByLabel("Amount 2").fill("20");
  await expect(page.getByText("Left to assign: £0.00")).toBeVisible();
  await expectNoHorizontalOverflow(page);
  await page.getByRole("button", { name: "Save correction" }).click();
  await expectToast(page, "Correction saved.");
  await expect(page.locator("#main").getByRole("alert")).toHaveCount(0);

  await page.reload();
  await expect(page.getByLabel("Category 1").locator("option:checked")).toHaveText("Premises", firstCompile);
  await expect(page.getByLabel("Category 2").locator("option:checked")).toHaveText("Staff costs");
  await expect(page.getByLabel("Amount 1")).toHaveValue("100.00");
  await expect(page.getByLabel("Amount 2")).toHaveValue("20.00");
  await expect(page.getByText("Left to assign: £0.00")).toBeVisible();
  await expect(page.getByText("Suggested from your last invoice from this supplier")).toHaveCount(0);
  await expectNoHorizontalOverflow(page);
});
