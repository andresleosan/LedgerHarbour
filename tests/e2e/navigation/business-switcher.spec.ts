import { expect, test } from "../fixtures";
import { createApprovedBusiness, withPlatformAdmin } from "../helpers/business";
import { browserApiRequest } from "../helpers/browser-api";
import { signIn } from "../helpers/session";

async function openSwitcher(page: import("@playwright/test").Page) {
  const details = page.locator(".shell-switch:visible");
  if (!(await details.evaluate((element) => (element as HTMLDetailsElement).open))) await details.locator("summary").click();
}

test("authenticates, switches authorized businesses, preserves locale, and keeps inactive businesses non-selectable", async ({ page, browserWithDiagnostics: browser }) => {
  await signIn(page, "portfolio-shell@example.com");
  const firstName = `Portfolio Books ${Date.now()}`;
  const secondName = `Portfolio Studio ${Date.now()}`;
  // The request form takes 120 characters: the stamp goes first so the name stays unique.
  const inactiveName = `Portfolio Closed ${Date.now()} ${"LongBusinessName".repeat(12)}`.slice(0, 120);
  const platformAdminEmail = "platform-admin-switcher@example.com";
  const firstId = await createApprovedBusiness(browser, page, firstName, platformAdminEmail);
  const secondId = await createApprovedBusiness(browser, page, secondName, platformAdminEmail);
  const inactiveId = await createApprovedBusiness(browser, page, inactiveName, platformAdminEmail);

  const lifecycleResponse = await withPlatformAdmin(browser, (admin) => browserApiRequest(admin, `/api/platform/businesses/${inactiveId}/suspend`, {
    method: "POST",
    data: { reason: "E2E inactive business coverage" },
  }), platformAdminEmail);
  expect(lifecycleResponse.status).toBe(200);

  await page.goto("/portfolio");
  await expect(page.getByRole("heading", { name: "My businesses", exact: true })).toBeVisible();
  await expect(page.getByRole("article", { name: new RegExp(firstName) })).toBeVisible();
  await expect(page.getByRole("article", { name: new RegExp(secondName) })).toBeVisible();
  const inactiveCard = page.getByRole("article", { name: new RegExp(inactiveName) });
  await expect(inactiveCard).toContainText("Inactive");
  await expect(inactiveCard.getByRole("link")).toHaveCount(0);
  // No business is open on the portfolio, so no business page is offered and none is picked for the user.
  await expect(page.locator('.shell-sidebar-nav [data-nav-key="upload"]')).toHaveCount(0);

  await page.getByRole("article", { name: new RegExp(firstName) }).getByRole("link").click();
  await expect(page).toHaveURL(`/business/${firstId}?locale=en`);
  await expect(page.getByRole("heading", { name: firstName })).toBeVisible();

  await openSwitcher(page);
  await page.locator(".shell-aside").getByRole("link", { name: secondName }).click();
  await expect(page).toHaveURL(`/business/${secondId}?locale=en`);
  await expect(page.getByRole("heading", { name: secondName })).toBeVisible();

  await openSwitcher(page);
  const switcher = page.locator(".shell-aside .business-switcher");
  await expect(switcher.getByText(inactiveName)).toBeVisible();
  await expect(switcher.getByText(inactiveName).locator("xpath=ancestor::li[1]").getByRole("link")).toHaveCount(0);
  const nav = page.locator(".shell-sidebar-nav");
  await expect(nav.locator('[data-nav-key="upload"]')).toHaveAttribute("href", `/business/${secondId}/upload?locale=en`);
  await expect(nav.locator('[data-nav-key="purchases"]')).toHaveAttribute("href", `/business/${secondId}/invoices?locale=en`);
  await expect(nav.locator('[data-nav-key="settings"]')).toHaveAttribute("href", `/business/${secondId}/profile?locale=en`);
  const metadataContrast = await page.locator(".shell-aside .business-option-meta").first().evaluate((element) => {
    const channels = getComputedStyle(element).color.match(/\d+(?:\.\d+)?/g)?.slice(0, 3).map(Number) ?? [0, 0, 0];
    const luminance = (rgb: number[]) => rgb.map((channel) => channel / 255).map((channel) => channel <= .03928 ? channel / 12.92 : ((channel + .055) / 1.055) ** 2.4).reduce((sum, channel, index) => sum + channel * [0.2126, 0.7152, 0.0722][index], 0);
    const foreground = luminance(channels);
    const background = 1;
    return (Math.max(foreground, background) + .05) / (Math.min(foreground, background) + .05);
  });
  expect(metadataContrast).toBeGreaterThanOrEqual(4.5);

  await page.locator(".shell-account-menu summary").click();
  await page.locator(".language-switcher:visible").getByRole("link", { name: "Español" }).click();
  await expect(page).toHaveURL(`/business/${secondId}?locale=es`);
  await expect(page.getByRole("heading", { name: secondName })).toBeVisible();
  await expect(page.locator(".shell-sidebar-nav").locator('[data-nav-key="upload"]')).toHaveAttribute("href", `/business/${secondId}/upload?locale=es`);
  await page.locator(".shell-sidebar-nav").getByRole("link", { name: "Subir" }).click();
  await expect(page).toHaveURL(`/business/${secondId}/upload?locale=es`);
  await expect(page.locator("#main h1")).toBeVisible();
  await page.locator(".shell-account-menu summary").click();
  await expect(page.locator(".language-switcher:visible")).toHaveCount(1);
  await expect(page.locator(".toolbar")).toHaveCount(0);
  await expect(page.locator(".language-switcher:visible").getByRole("link", { name: "Español" })).toHaveAttribute("href", /locale=es/);

  await page.route(`**/api/businesses/${secondId}/documents`, async (route) => {
    await route.fulfill({ json: { id: "fix-round-1-document", originalFileName: "invoice.pdf", status: "uploaded" } });
  });
  await page.route(`**/api/businesses/${secondId}/readings?*`, async (route) => {
    await route.fulfill({ json: { readings: [{ documentId: "fix-round-1-document", state: "ready", readerOnline: false, invoiceId: "fix-round-1-invoice", failure: null, canRetry: false, basicReader: false, expiresAt: null, ahead: null, autoApproved: false }], missing: [], pollAfterMs: null } });
  });
  await page.route("**/api/invoices/fix-round-1-invoice/review", async (route) => {
    await route.fulfill({ json: { invoice: { id: "fix-round-1-invoice", supplier: null, total: null, currencyReference: null, reviewState: "needs_review", voidedAt: null } } });
  });
  await page.route("**/api/documents/fix-round-1-document/process", async (route) => {
    await route.fulfill({ json: {} });
  });
  await page.goto(`/business/${secondId}/upload?locale=es&source=review`);
  await page.locator('input[type="file"][multiple]').setInputFiles({ name: "invoice.pdf", mimeType: "application/pdf", buffer: Buffer.from("%PDF-1.7") });
  await expect(page.getByTestId("paper-row").getByRole("link", { name: /Revisar esta factura$/ })).toHaveAttribute("href", `/business/${secondId}/invoices/fix-round-1-invoice?locale=es&source=review`);
  await page.goto(`/business/${secondId}/invoices?locale=es&source=review`);
  // The tabs of the section show the keyboard focus ring.
  const tabs = page.getByRole("navigation", { name: "Compras" });
  await expect(tabs.getByRole("link")).toHaveCount(3);
  await tabs.getByRole("link").first().focus();
  await page.keyboard.press("Tab");
  await page.keyboard.press("Shift+Tab");
  await expect(tabs.getByRole("link").first()).toBeFocused();
  await expect(tabs.getByRole("link").first()).toHaveCSS("outline-style", "solid");

  await page.goto(`/business/${secondId}/upload?locale=es`);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.locator(".shell-business-button").click();
  await expect(page.getByRole("dialog", { name: "Cambiar de negocio" }).locator(".business-option-name").filter({ hasText: inactiveName })).toHaveCSS("overflow-wrap", "anywhere");
  await page.keyboard.press("Escape");
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto(`/business/${secondId}/upload?locale=es`);
  await page.keyboard.press("Tab");
  await expect(page.getByRole("link", { name: "Saltar al contenido" })).toBeFocused();
  await page.getByRole("button", { name: "Más", exact: true }).click();
  await expect(page.locator(".language-switcher:visible")).toHaveCSS("transition-duration", "1e-05s");
  await expect(page.locator("html")).toHaveJSProperty(
    "scrollWidth",
    await page.evaluate(() => document.documentElement.clientWidth),
  );
});
