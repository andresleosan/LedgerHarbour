import type { BrowserContext, Page } from "@playwright/test";

import { expect, test, type DiagnosticBrowser } from "../fixtures";
import { seed, type Actor, type Ids } from "../helpers/design-seed";
import { runUiGates } from "../helpers/ui-gates";

export interface GateViewport { name: string; width: number; height: number; mobile: boolean; userAgent?: string }

export const VIEWPORTS = {
  "390": { name: "iphone-390", width: 390, height: 844, mobile: true, userAgent: "Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/126.0.6478.153 Mobile/15E148 Safari/604.1" },
  "1280": { name: "desktop-1280", width: 1280, height: 800, mobile: false },
} satisfies Record<string, GateViewport>;

const firstCompile = { timeout: 120_000 };
const PAGES = ["year", "year-end", "reports", "filings", "ledger"] as const;
type PageName = (typeof PAGES)[number];

async function hideDevIndicatorEverywhere(context: BrowserContext) {
  await context.addInitScript(() => {
    document.addEventListener("DOMContentLoaded", () => {
      const style = document.createElement("style");
      style.textContent = "nextjs-portal { display: none !important; }";
      document.head.appendChild(style);
    });
  });
}

/** Waits until the page has stopped loading: no skeleton and nothing marked busy. */
async function settled(page: Page) {
  await expect(page.locator("h1")).toHaveCount(1, firstCompile);
  await expect(page.locator(".lh-loading")).toHaveCount(0, firstCompile);
  await expect(page.locator('[aria-busy="true"]')).toHaveCount(0, firstCompile);
}

/** The width-specific checks of the plan (10.2): nothing a person needs is pushed off the right edge. */
async function insideViewport(page: Page, width: number, locator: ReturnType<Page["locator"]>, what: string) {
  const box = await locator.boundingBox();
  expect(box, `${what} is on the page`).not.toBeNull();
  expect(box!.x + box!.width, `${what} ends inside the ${width}px viewport`).toBeLessThanOrEqual(width + 0.5);
}

async function pageChecks(page: Page, name: PageName, width: number, es: boolean, populated: boolean) {
  const text = await page.locator("#main").innerText();
  if (name === "year-end") {
    const checks = await page.locator('li[id^="check-"]').allInnerTexts();
    for (const line of checks) expect(line, "a check shows words, not its key").not.toMatch(/\b[a-z]+(_[a-z]+)+\b/);
    if (populated) expect(checks.length, "the thirteen checks are listed").toBe(13);
  }
  if (name === "ledger") {
    expect(text, "no bank:<id> on the ledger").not.toContain("bank:");
    if (width < 900 && populated) {
      const end = page.locator(".lh-table tbody tr td:nth-child(4)").first();
      if (await end.count()) await insideViewport(page, width, end, "the first 'At the end' value");
    }
  }
  if (name === "filings") {
    const periods = await page.locator(".lh-table tbody tr td:nth-child(2)").allInnerTexts();
    for (const period of periods) expect(period, "a filing period is written out").not.toMatch(/\d{4}-(Q\d|\d{2})\b/);
    if (width < 900) {
      const action = page.locator(".lh-table tbody tr:visible").first().getByRole("button").first();
      if (await action.count()) await insideViewport(page, width, action, "the first filing action");
    }
  }
  if (name === "reports" && width < 900 && populated) {
    const figure = page.getByRole("button", { name: es ? /^Ver los apuntes/ : /^Show the entries for/ }).first();
    if (await figure.count()) await insideViewport(page, width, figure, "the first report figure");
  }
}

export function registerYearReportsGate(viewport: GateViewport) {
  const { width, height, mobile } = viewport;
  const states = {} as Record<Actor, string>;
  let ids: Ids;

  test.beforeAll(async ({ browser }) => {
    test.setTimeout(900_000);
    ids = await seed(browser, states, `yr${viewport.width}${Date.now().toString(36).slice(-4)}`);
  });

  async function open(browser: DiagnosticBrowser) {
    const context = await browser.newContext({
      storageState: JSON.parse(states.owner),
      viewport: { width, height }, userAgent: viewport.userAgent, isMobile: mobile, hasTouch: mobile, deviceScaleFactor: 1,
    });
    await hideDevIndicatorEverywhere(context);
    return { context, page: await context.newPage() };
  }

  const cases: Array<{ who: "A" | "empty"; locale: "en" | "es" }> = [{ who: "A", locale: "en" }, { who: "empty", locale: "en" }, { who: "A", locale: "es" }];
  for (const { who, locale } of cases) {
    for (const name of PAGES) {
      test(`${viewport.name} ${name} on the ${who === "A" ? "populated" : "empty"} business in ${locale}`, async ({ browserWithDiagnostics: browser }) => {
        test.setTimeout(300_000);
        const { context, page } = await open(browser);
        await page.goto(`/business/${ids[who]}/${name}?locale=${locale}`, { timeout: 180_000 });
        await settled(page);
        await runUiGates(page, width, { locale, wholePage: true });
        await pageChecks(page, name, width, locale === "es", who === "A");
        await context.close();
      });
    }
  }
}
