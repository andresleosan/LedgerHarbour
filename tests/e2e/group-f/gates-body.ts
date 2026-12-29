import type { Page } from "@playwright/test";

import { expect, test } from "../fixtures";
import { VIEWPORTS, type GateViewport } from "../foundation/shell-body";
import { runUiGates } from "../helpers/ui-gates";
import { seedF, type FSeed } from "./seed";

export { VIEWPORTS };
const firstCompile = { timeout: 90_000 };

const ROUTES: Array<[string, string, string]> = [
  ["accounts", "/settings/accounts", "Bank and year"],
  ["workbook", "/settings/workbook", "Your accountant's workbook"],
  ["categories", "/settings/categories", "Categories"],
  ["chart", "/settings/chart", "Where categories add up"],
  ["currencies", "/settings/currencies", "Currencies"],
  ["members", "/settings/members", "People"],
  ["advanced", "/settings/advanced", "Advanced"],
  ["reader", "/settings/reader", "Reading papers"],
  ["danger zone", "/settings/danger-zone", "Backup and closing"],
  ["join requests", "/members", "Join requests"],
  ["projects", "/projects", "Projects"],
];

async function hideDevIndicatorEverywhere(context: import("@playwright/test").BrowserContext) {
  await context.addInitScript(() => {
    document.addEventListener("DOMContentLoaded", () => {
      const style = document.createElement("style");
      style.textContent = "nextjs-portal { display: none !important; }";
      document.head.appendChild(style);
    });
  });
}

/** The page has finished its first load: the h1 is there and no skeleton is in sight (a closed fold reads its list when it is opened). */
async function settled(page: Page) {
  await expect(page.locator("#main h1")).toHaveCount(1, firstCompile);
  await expect(page.locator("#main .lh-loading:visible")).toHaveCount(0, firstCompile);
}

export function registerGroupFGates(viewport: GateViewport) {
  const { width, height, mobile } = viewport;
  let seed: FSeed;

  test.beforeAll(async ({ browser }) => {
    seed = await seedF(browser, `${width}${Date.now().toString(36).slice(-4)}`);
  });

  type Browser = import("../fixtures").DiagnosticBrowser;
  async function open(browser: Browser, who: keyof FSeed["states"] = "owner") {
    const context = await browser.newContext({
      storageState: JSON.parse(seed.states[who]),
      viewport: { width, height }, userAgent: viewport.userAgent, isMobile: mobile, hasTouch: mobile, deviceScaleFactor: 1,
    });
    await hideDevIndicatorEverywhere(context);
    return { context, page: await context.newPage() };
  }
  const url = (path: string, locale = "en") => `/business/${seed.businessId}${path}?locale=${locale}`;

  const locales = mobile && width === 390 ? (["en", "es"] as const) : (["en"] as const);
  for (const locale of locales) {
    test(`${viewport.name} ${locale}: the settings pages pass the gates as the owner`, async ({ browserWithDiagnostics: browser }) => {
      const owner = await open(browser);
      for (const [name, path] of ROUTES) {
        await owner.page.goto(url(path, locale), { timeout: 90_000 });
        await settled(owner.page);
        await runUiGates(owner.page, width, { locale, wholePage: true });
        expect(await owner.page.locator("#main").count(), name).toBe(1);
      }
      await owner.context.close();
    });
  }

  test(`${viewport.name}: opened states pass the gates`, async ({ browserWithDiagnostics: browser }) => {
    const owner = await open(browser);
    const page = owner.page;
    const gates = () => runUiGates(page, width, { wholePage: true });

    // accounts: the opening-balance form, then the More sheet
    await page.goto(url("/settings/accounts"), { timeout: 90_000 });
    await settled(page);
    await page.getByRole("button", { name: /More actions for Barclays/ }).click();
    await page.getByRole("dialog").getByRole("button", { name: "Opening balance" }).click();
    await expect(page.getByRole("group", { name: "The account was" })).toBeVisible();
    await gates();
    await page.getByRole("button", { name: "Cancel" }).first().click();
    await page.getByRole("button", { name: /More actions for Barclays/ }).click();
    await expect(page.getByRole("dialog")).toBeVisible();
    await gates();
    await page.keyboard.press("Escape");
    await page.getByRole("button", { name: "Add account" }).click();
    await expect(page.getByLabel("Account name")).toBeFocused();
    await gates();

    // categories: the More sheet of one, then the form to add another
    await page.goto(url("/settings/categories"), { timeout: 90_000 });
    await settled(page);
    await page.getByRole("button", { name: /^More actions for/ }).first().click();
    await expect(page.getByRole("dialog").getByRole("button", { name: "Stop using" })).toBeVisible();
    await gates();
    await page.keyboard.press("Escape");
    await page.getByRole("button", { name: "Add category" }).click();
    await expect(page.getByLabel("Category name")).toBeFocused();
    await gates();

    // the old labels are read when their fold is opened
    await page.locator("summary", { hasText: "Old invoice labels" }).click();
    await expect(page.getByText("Old software", { exact: true }).first()).toBeVisible();
    await settled(page);
    await gates();

    // members: the ownership dialog, then a created invitation
    await page.goto(url("/settings/members"), { timeout: 90_000 });
    await settled(page);
    await page.getByRole("button", { name: `More actions for ${seed.emails.manager}` }).click();
    await page.getByRole("dialog").getByRole("button", { name: "Transfer ownership" }).click();
    await expect(page.getByRole("dialog", { name: /^Hand .* over to/ })).toBeVisible();
    await gates();
    await page.getByRole("dialog").getByRole("button", { name: "Cancel" }).click();
    await page.getByRole("button", { name: "Invite someone" }).click();
    await page.getByLabel("Their email address").fill(`f-gate-${width}-${Date.now()}@example.com`);
    await page.getByRole("button", { name: "Send the invitation" }).click();
    await expect(page.getByTestId("invitation-link")).toBeVisible(firstCompile);
    await gates();

    // chart: one group open; workbook: the sheets it read
    await page.goto(url("/settings/chart"), { timeout: 90_000 });
    await settled(page);
    await page.locator("details.lh-disclosure > summary").last().click();
    await gates();
    await page.goto(url("/settings/workbook"), { timeout: 90_000 });
    await settled(page);
    await page.locator("summary", { hasText: /account sheets? read/ }).click();
    await expect(page.getByText(/room for \d+ lines/).first()).toBeVisible();
    await gates();
    await owner.context.close();
  });

  test(`${viewport.name}: an accountant sees the settings read-only`, async ({ browserWithDiagnostics: browser }) => {
    const accountant = await open(browser, "accountant");
    const page = accountant.page;
    const requests: string[] = [];
    page.on("request", (request) => requests.push(new URL(request.url()).pathname));
    const writes = /^(Rename|Stop using|Use again|Add account|Add category|Add currency|Upload workbook|Replace workbook|More actions|Link the|Start (this|next) year|Ask for)/;
    for (const path of ["/settings/accounts", "/settings/workbook", "/settings/categories", "/settings/currencies", "/settings/chart", "/projects"]) {
      await page.goto(url(path), { timeout: 90_000 });
      await settled(page);
      await expect(page.locator("#main .lh-notice-info"), path).toContainText("Accountant");
      await expect(page.getByRole("button", { name: writes }), path).toHaveCount(0);
      await runUiGates(page, width, { wholePage: true });
    }
    for (const path of ["/settings/members", "/members"]) {
      requests.length = 0;
      await page.goto(url(path), { timeout: 90_000 });
      await expect(page.locator("#main .lh-notice-info"), path).toContainText("Only the owner and managers", firstCompile);
      await runUiGates(page, width, { wholePage: true });
      expect(requests.filter((r) => r.endsWith("/members/list") || r.endsWith("/join-requests")), path).toEqual([]);
    }
    await accountant.context.close();
  });

  if (mobile) {
    test(`${viewport.name}: an account row keeps its More button beside the name`, async ({ browserWithDiagnostics: browser }) => {
      const owner = await open(browser);
      await owner.page.goto(url("/settings/accounts"), { timeout: 90_000 });
      await settled(owner.page);
      const row = owner.page.getByRole("listitem").filter({ hasText: "Barclays" }).first();
      const box = (await row.boundingBox())!;
      const more = (await row.getByRole("button", { name: /^More actions/ }).boundingBox())!;
      expect(more.height).toBeGreaterThanOrEqual(44);
      expect(more.x).toBeGreaterThan(box.x + box.width / 2);
      expect(box.height).toBeLessThan(170);
      await owner.context.close();
    });
  }
}
