import type { Page } from "@playwright/test";

import { expect, test } from "../fixtures";
import { createApprovedBusiness } from "../helpers/business";
import { signIn } from "../helpers/session";

const firstCompile = { timeout: 90_000 };

async function expectNoHorizontalOverflow(page: Page) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
}

test("workspace navigation is a sidebar on desktop and a bottom tab bar with a More sheet on the phone", async ({ page, browserWithDiagnostics: browser }) => {
  const suffix = Date.now().toString();
  await signIn(page, `shell-${suffix}@example.com`);
  const businessId = await createApprovedBusiness(browser, page, `Shell Books ${suffix}`);
  const workspace = page.getByRole("navigation", { name: "Workspace" });

  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto(`/business/${businessId}?locale=en`);
  await expect(page.getByRole("heading", { level: 1, name: `Shell Books ${suffix}` })).toBeVisible(firstCompile);
  const sidebar = await workspace.boundingBox();
  const main = await page.locator("#main").boundingBox();
  expect(sidebar && main && sidebar.x + sidebar.width <= main.x).toBe(true);
  await expect(workspace.getByRole("link", { name: "Home" })).toHaveAttribute("aria-current", "page");
  await expect(workspace.getByRole("link", { name: "Upload" })).toHaveAttribute("href", `/business/${businessId}/upload?locale=en`);
  await expectNoHorizontalOverflow(page);

  await page.goto(`/business/${businessId}/settings/workbook?locale=en`);
  const settings = page.getByRole("navigation", { name: "Settings" });
  await expect(settings.getByRole("link")).toHaveCount(6, firstCompile);
  await expect(settings.getByRole("link", { name: "Advanced" })).toHaveAttribute("aria-current", "page");
  await expect(workspace.getByRole("link", { name: "Settings" })).toHaveAttribute("aria-current", "page");
  await settings.getByRole("link", { name: "Advanced" }).click();
  await expect(page).toHaveURL(`/business/${businessId}/settings/advanced?locale=en`, firstCompile);
  await page.locator("#main").getByRole("link", { name: /Book categories/ }).click();
  await expect(page).toHaveURL(`/business/${businessId}/settings/chart?locale=en`, firstCompile);
  await settings.getByRole("link", { name: "Invoice categories" }).click();
  await expect(page).toHaveURL(`/business/${businessId}/settings/categories?locale=en`, firstCompile);

  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`/business/${businessId}/movements?locale=en`);
  await expect(page.getByRole("heading", { level: 1, name: "Movements" })).toBeVisible(firstCompile);
  const bar = await workspace.boundingBox();
  expect(bar && Math.round(bar.y + bar.height)).toBe(844);
  await expect(workspace.getByRole("link")).toHaveCount(4);
  for (const name of [/^Home/, /^To review/, /^Upload/, /^Purchases/]) await expect(workspace.getByRole("link", { name })).toBeInViewport();
  await expect(workspace.getByRole("button", { name: "More" })).toHaveAttribute("data-current", "true");
  await expectNoHorizontalOverflow(page);

  await workspace.getByRole("button", { name: "More" }).click();
  const sheet = page.getByRole("dialog", { name: "Menu" });
  await expect(sheet).toBeVisible();
  await expect(sheet.getByRole("link", { name: "Bank" })).toHaveAttribute("aria-current", "page");
  await sheet.getByRole("link", { name: "Reports" }).click();
  await expect(page).toHaveURL(new RegExp(`/business/${businessId}/reports\\?locale=en`), firstCompile);
  await expect(sheet).toBeHidden();
  await expectNoHorizontalOverflow(page);
});
