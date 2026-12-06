import type { Page } from "@playwright/test";

import { expect, test } from "../fixtures";
import { createApprovedBusiness } from "../helpers/business";

// The dev server compiles the page and the routes on first use.
const firstCompile = { timeout: 90_000 };

async function signIn(page: Page, email: string) {
  await page.goto("/login");
  await page.getByLabel("Work email").fill(email);
  await page.getByRole("button", { name: "Continue with email" }).click();
  await expect(page.getByRole("status")).toContainText("Signed in as");
}

test("an owner opens the reports, switches report and language, and the page does not overflow", async ({ page, browserWithDiagnostics: browser }) => {
  const suffix = `${Date.now()}`;
  await signIn(page, `reports-${suffix}@example.com`);
  const businessId = await createApprovedBusiness(browser, page, `Reports Books ${suffix}`);

  await page.goto(`/business/${businessId}/reports?locale=en`);
  await expect(page.getByRole("heading", { level: 1, name: "Reports" })).toBeVisible(firstCompile);
  await page.getByRole("button", { name: "What you own and owe" }).click();
  await expect(page.getByRole("heading", { level: 2, name: "Balance sheet" })).toBeVisible(firstCompile);
  await expect(page.getByText("The balance sheet balances.")).toBeVisible();
  await expect(page.getByRole("link", { name: "Download CSV" })).toHaveAttribute("href", /format=csv/);

  await page.goto(`/business/${businessId}/reports?locale=es`);
  await expect(page.getByRole("heading", { level: 1, name: "Informes" })).toBeVisible(firstCompile);
  await page.getByRole("button", { name: "Entradas y salidas de dinero" }).click();

  for (const viewport of [{ width: 390, height: 844 }, { width: 1280, height: 800 }]) {
    await page.setViewportSize(viewport);
    const fits = await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth);
    expect(fits, `no horizontal overflow at ${viewport.width}px`).toBe(true);
  }
});
