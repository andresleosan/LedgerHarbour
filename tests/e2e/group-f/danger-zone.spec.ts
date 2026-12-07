import { expect, test } from "../fixtures";
import { browserApiRequest } from "../helpers/browser-api";
import { withPlatformAdmin } from "../helpers/business";
import { seedF, type FSeed } from "./seed";

test.describe.configure({ mode: "serial" });
let seed: FSeed;

test.beforeAll(async ({ browser }) => {
  test.setTimeout(600_000);
  seed = await seedF(browser, `d${Date.now().toString(36).slice(-5)}`);
});

test("the danger zone makes no lifecycle request, offers no way to pause, and shows the real status", async ({ browserWithDiagnostics: browser }) => {
  test.setTimeout(400_000);
  const context = await browser.newContext({ storageState: JSON.parse(seed.states.owner), viewport: { width: 1280, height: 800 } });
  const page = await context.newPage();
  const lifecycle: string[] = [];
  page.on("request", (request) => { if (request.url().includes("/lifecycle")) lifecycle.push(request.url()); });
  for (const viewport of [{ width: 390, height: 844 }, { width: 1280, height: 800 }]) {
    await page.setViewportSize(viewport);
    await page.goto(`/business/${seed.businessId}/settings/danger-zone?locale=en`, { timeout: 180_000 });
    await expect(page.getByText("Only the LedgerHarbour team can pause or reactivate a business")).toBeVisible({ timeout: 120_000 });
    await expect(page.getByRole("textbox")).toHaveCount(0);
    await expect(page.getByRole("button", { name: /Deactivate|Reactivate/ })).toHaveCount(0);
    await expect(page.locator("#main").getByText("Active", { exact: true })).toBeVisible();
  }
  expect(lifecycle).toEqual([]);

  // A platform administrator pauses the business; the page then says so.
  const suspended = await withPlatformAdmin(browser, (admin) => browserApiRequest(admin, `/api/platform/businesses/${seed.businessId}/suspend`, { method: "POST", data: { reason: "E2E danger zone status" } }));
  expect(suspended.status).toBe(200);
  await page.goto(`/business/${seed.businessId}/settings/danger-zone?locale=en`, { timeout: 180_000 });
  await expect(page.locator("#main").getByText("Paused", { exact: true })).toBeVisible({ timeout: 120_000 });
  await context.close();
});
