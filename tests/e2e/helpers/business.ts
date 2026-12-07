import { expect, type Page } from "@playwright/test";
import type { DiagnosticBrowser } from "../fixtures";
import { browserApiRequest } from "./browser-api";
import { signIn } from "./session";

export async function createApprovedBusiness(browser: DiagnosticBrowser, page: Page, name: string, platformAdminEmail = "platform-admin@example.com") {
  await page.goto("/onboarding/create-business");
  await page.getByLabel("Business name").fill(name);
  // The new id is read from the response of the create request: the screen no longer shows raw ids.
  const [created] = await Promise.all([
    // The first request of a run waits for the dev server to compile the route; 15 s is not enough on a loaded machine.
    page.waitForResponse((response) => new URL(response.url()).pathname === "/api/businesses" && response.request().method() === "POST", { timeout: 90_000 }),
    page.getByRole("button", { name: "Submit request" }).click(),
  ]);
  const businessId = ((await created.json()) as { id?: string }).id;
  expect(businessId).toBeTruthy();

  await withPlatformAdmin(browser, async (admin) => {
    const approval = await browserApiRequest(admin, `/api/platform/businesses/${businessId}/approve`, {
      method: "POST",
      data: { serviceExpiresAt: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString(), reason: "E2E business setup" },
    });
    expect(approval.status).toBe(200);
  }, platformAdminEmail);

  return businessId as string;
}

export async function withPlatformAdmin<T>(browser: DiagnosticBrowser, callback: (page: Page) => Promise<T>, email = "platform-admin@example.com") {
  const adminContext = await browser.newContext();
  const admin = await adminContext.newPage();
  try {
    await signIn(admin, email);
    return await callback(admin);
  } finally {
    await adminContext.close();
  }
}
