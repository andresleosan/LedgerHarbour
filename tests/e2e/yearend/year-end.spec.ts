import type { Page } from "@playwright/test";

import { expect, test } from "../fixtures";
import { browserApiRequest } from "../helpers/browser-api";
import { createApprovedBusiness } from "../helpers/business";

// The dev server compiles the pages and routes on first use.
const firstCompile = { timeout: 180_000 };

async function signIn(page: Page, email: string) {
  await page.goto("/login");
  await page.getByLabel("Work email").fill(email);
  await page.getByRole("button", { name: "Continue with email" }).click();
  await expect(page.getByRole("status")).toContainText("Signed in as");
}

test("the owner answers the stock question, sees the checklist and cannot approve around an open one", async ({ browser, page }) => {
  const suffix = Date.now().toString(36);
  await page.setViewportSize({ width: 390, height: 844 });
  await signIn(page, `yearend-${suffix}@example.com`);
  const businessId = await createApprovedBusiness(browser, page, `Year End Books ${suffix}`);
  const year = new Date().getFullYear();
  const created = await browserApiRequest(page, `/api/businesses/${businessId}/financial-years`, { method: "POST", data: { startDate: `${year}-01-01`, endDate: `${year}-12-31` } });
  expect(created.status, created.body).toBeLessThan(300);

  await page.goto(`/business/${businessId}/year-end?locale=en`);
  await expect(page.getByRole("heading", { level: 1, name: "Year end" })).toBeVisible(firstCompile);
  const stock = page.getByRole("listitem").filter({ hasText: "Stock counted" });
  await expect(stock).toContainText("Open");

  await page.getByLabel("Stock on the last day, at cost (GBP)").fill("600.00");
  await page.getByRole("button", { name: "Save the count" }).click();
  await expect(stock).toContainText("Done");
  await expect(page.getByText("Closing stock £600.00")).toBeVisible();

  // Other questions are still open, so approval is refused and the year stays unlocked.
  await page.getByRole("button", { name: "Approve and lock the year" }).click();
  await expect(page.getByRole("alert")).toBeVisible();
  await expect(page.getByText("Not approved yet.")).toBeVisible();

  for (const viewport of [{ width: 390, height: 844 }, { width: 1280, height: 800 }]) {
    await page.setViewportSize(viewport);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth), `no horizontal overflow at ${viewport.width}px`).toBe(true);
  }
});
