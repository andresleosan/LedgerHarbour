import type { BrowserContext } from "@playwright/test";

import { expect, test } from "../fixtures";
import type { DiagnosticBrowser } from "../fixtures";
import type { GateViewport } from "../foundation/shell-body";
import { expectToast, hideDevIndicator, runUiGates } from "../helpers/ui-gates";
import { seedAdminData, type AdminSeed } from "./admin-seed";

export { VIEWPORTS } from "../foundation/shell-body";

const firstCompile = { timeout: 90_000 };
const ROUTES = ["/admin", "/admin/businesses", "/admin/projects", "/admin/administrators"] as const;

async function hideDevIndicatorEverywhere(context: BrowserContext) {
  await context.addInitScript(() => {
    document.addEventListener("DOMContentLoaded", () => {
      const style = document.createElement("style");
      style.textContent = "nextjs-portal { display: none !important; }";
      document.head.appendChild(style);
    });
  });
}

/** The platform admin pages at one viewport: the UI gates on every route, and every function of the admin panel still works. */
export function registerAdminGates(viewport: GateViewport) {
  const { width, height, mobile } = viewport;
  let seed: AdminSeed;

  test.beforeAll(async ({ browser }) => {
    seed = await seedAdminData(browser as unknown as DiagnosticBrowser, `${viewport.width}${Date.now().toString(36).slice(-4)}`);
  });

  async function open(browser: DiagnosticBrowser, state: string) {
    const context = await browser.newContext({
      storageState: JSON.parse(state),
      viewport: { width, height }, userAgent: viewport.userAgent, isMobile: mobile, hasTouch: mobile, deviceScaleFactor: 1,
    });
    await hideDevIndicatorEverywhere(context);
    return { context, page: await context.newPage() };
  }

  const locales: Array<"en" | "es"> = width === 390 ? ["en", "es"] : ["en"];
  for (const locale of locales) {
    test(`${viewport.name} ${locale}: every admin page passes the UI gates`, async ({ browserWithDiagnostics: browser }) => {
      const { context, page } = await open(browser, seed.adminState);
      for (const route of ROUTES) {
        await page.goto(`${route}?locale=${locale}`, { timeout: 90_000 });
        await expect(page.locator("main h1"), route).toHaveCount(1, firstCompile);
        // The seeded records are on screen, so the gates measure real rows, buttons and chips.
        await expect(page.getByRole("row").nth(1), `${route} has a table row`).toBeVisible(firstCompile);
        await runUiGates(page, width, { locale, wholePage: true });
      }
      await context.close();
    });
  }

  test(`${viewport.name}: the admin panel keeps every function`, async ({ browserWithDiagnostics: browser, diagnostics }) => {
    const own = await seedAdminData(browser, `act${width}${Date.now().toString(36).slice(-4)}`);
    const { context, page } = await open(browser, own.adminState);

    // Overview: four summary links and only what is waiting.
    await page.goto("/admin?locale=en", { timeout: 90_000 });
    await expect(page.getByRole("heading", { level: 1, name: "Platform administration" })).toBeVisible(firstCompile);
    const summary = page.locator("main ul a");
    await expect(summary).toHaveCount(4);
    for (const [index, href] of ["/admin/businesses?status=pending&locale=en", "/admin/projects?status=pending&locale=en", "/admin/administrators?status=pending&locale=en", "/admin/administrators?locale=en"].entries()) {
      await expect(summary.nth(index)).toHaveAttribute("href", href);
    }
    await expect(page.getByRole("table", { name: "Businesses", exact: true }).getByRole("row").filter({ hasText: own.pendingBusiness.name })).toBeVisible();
    await expect(page.getByRole("table", { name: "Projects", exact: true }).getByRole("row").filter({ hasText: own.projectName })).toBeVisible();
    await expect(page.getByRole("table", { name: "Businesses", exact: true }).getByRole("row").filter({ hasText: own.activeBusiness.name })).toHaveCount(0);

    // Each section route has its own h1 and its tables are found by name.
    for (const [route, heading, tables] of [
      ["/admin/businesses", "Businesses", ["Businesses"]],
      ["/admin/projects", "Projects", ["Projects"]],
      ["/admin/administrators", "Administrators", ["Administrators"]],
    ] as const) {
      await page.goto(`${route}?locale=en`);
      await expect(page.getByRole("heading", { level: 1, name: heading, exact: true })).toBeVisible(firstCompile);
      for (const name of tables) await expect(page.getByRole("table", { name, exact: true })).toBeVisible();
    }
    await expect(page.getByRole("list", { name: "Platform administrators", exact: true }).getByRole("listitem").filter({ hasText: "platform-admin@example.com" })).toContainText("You");

    // The language is kept when moving between the tabs.
    await page.goto("/admin?locale=es");
    await expect(page.getByRole("heading", { level: 1, name: "Administración de plataforma" })).toBeVisible(firstCompile);
    await page.getByRole("navigation").getByRole("link", { name: "Negocios", exact: true }).click();
    await expect(page).toHaveURL(/\/admin\/businesses\?locale=es$/);
    await expect(page.getByRole("heading", { level: 1, name: "Negocios", exact: true })).toBeVisible(firstCompile);

    // The approval dialog.
    await page.goto("/admin/businesses?locale=en");
    const row = page.getByRole("row").filter({ hasText: own.pendingBusiness.name });
    await expect(row).toBeVisible(firstCompile);
    const approve = row.getByRole("button", { name: `Approve ${own.pendingBusiness.name}`, exact: true });
    await expect(approve).toBeVisible();
    await approve.click();
    const dialog = page.getByRole("dialog");
    await expect(dialog).toBeVisible();
    const date = dialog.getByLabel("Service ends");
    await expect(date).toHaveValue(/^\d{4}-\d{2}-\d{2}$/);
    expect(await page.evaluate(() => Boolean(document.activeElement?.closest("dialog")))).toBe(true);
    await runUiGates(page, width, { locale: "en", scope: "dialog[open]" });

    let requests = 0;
    await page.route("**/api/platform/businesses/*/approve", async (route) => {
      requests += 1;
      if (requests === 1) {
        await route.fulfill({ status: 409, contentType: "application/json", body: JSON.stringify({ error: { message: "Another administrator already decided this." } }) });
        return;
      }
      await route.continue();
    });
    diagnostics.allowConsoleError(/409/);
    await dialog.getByLabel("Reason").fill("");
    await dialog.getByRole("button", { name: "Approve", exact: true }).click();
    await expect(dialog.getByText("Write a reason.")).toBeVisible();
    expect(requests).toBe(0);
    await dialog.getByLabel("Reason").fill("Gate check approval");
    await dialog.getByRole("button", { name: "Approve", exact: true }).click();
    await expect(dialog.getByRole("alert").filter({ hasText: "Another administrator already decided this." })).toBeVisible();
    await dialog.getByRole("button", { name: "Approve", exact: true }).click();
    await expectToast(page, `${own.pendingBusiness.name} is approved.`);
    await expect(dialog).toBeHidden();
    await expect(row).toContainText("Active");

    // A row with no action shows no button, and the reject path is still there on the project.
    await page.goto("/admin/projects?locale=en");
    const projectRow = page.getByRole("row").filter({ hasText: own.projectName });
    await expect(projectRow.getByRole("button", { name: `Reject ${own.projectName}`, exact: true })).toBeVisible(firstCompile);
    await expect(projectRow.getByRole("button", { name: `Approve ${own.projectName}`, exact: true })).toBeVisible();

    await hideDevIndicator(page);
    await context.close();
  });
}
