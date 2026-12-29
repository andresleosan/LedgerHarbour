import type { BrowserContext, Page } from "@playwright/test";

import { expect, test, type DiagnosticBrowser } from "../fixtures";
import { buildSyntheticTemplate } from "../../fixtures/workbook/synthetic-template";
import { apiCall, approve, createBusiness, NAV_TIMEOUT } from "../helpers/design-seed";
import { signIn } from "../helpers/session";
import { browserApiRequest } from "../helpers/browser-api";
import { runUiGates } from "../helpers/ui-gates";
import { expectedLines, type CloseCheck } from "../helpers/year-end-checks";
import { ceiling, upTo } from "../helpers/ceilings";

interface Ids { A: string; empty: string }
const XLSX_TYPE = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

/**
 * The foundation's design-seed `seed` also uploads supplier PDFs, which crashes the page on a loaded host and is not
 * needed here. This is its populated business without the uploads, payroll and projects, plus the second business with no setup.
 */
export async function seedYearReports(browser: DiagnosticBrowser, suffix: string): Promise<{ ids: Ids; ownerState: string }> {
  const year = 2026;
  const adminContext = await browser.newContext();
  const admin = await adminContext.newPage();
  await signIn(admin, "platform-admin@example.com");
  const ownerContext = await browser.newContext();
  const owner = await ownerContext.newPage();
  await signIn(owner, `yr-owner-${suffix}@example.com`);
  const ids: Ids = { A: await createBusiness(owner, `Harbour Bakes ${suffix}`), empty: await createBusiness(owner, `Quiet Corner Books ${suffix}`) };
  await approve(admin, ids.A);
  await approve(admin, ids.empty);
  const base = `/api/businesses/${ids.A}`;
  await owner.goto(`/business/${ids.A}/movements?locale=en`, { timeout: NAV_TIMEOUT });
  await apiCall(owner, "template", `${base}/template`, "POST", undefined, { file: { name: "accounts.xlsx", mimeType: XLSX_TYPE, buffer: await buildSyntheticTemplate() } });
  await apiCall(owner, "financial year", `${base}/financial-years`, "POST", { startDate: `${year}-01-01`, endDate: `${year}-12-31` });
  await apiCall(owner, "profile", `${base}/profile`, "PUT", { answers: [
    { key: "legal_form", value: "sole_trader", effectiveFrom: `${year}-01-01` },
    { key: "gst_registered", value: "true", effectiveFrom: `${year}-01-01` },
    { key: "gst_scheme", value: "invoice", effectiveFrom: `${year}-01-01` },
    { key: "gst_frequency", value: "quarterly", effectiveFrom: `${year}-01-01` },
  ], identifiers: { gstNumber: "GST 000123", tin: "JY123456C" } });
  const bank = await apiCall(owner, "bank account", `${base}/money-accounts`, "POST", { name: "Barclays", kind: "bank", sheetName: "Current Account" });
  await apiCall(owner, "cash account", `${base}/money-accounts`, "POST", { name: "Till cash", kind: "cash", sheetName: "Cash Float" });
  const headings = (await apiCall(owner, "headings", `${base}/headings`, "GET")).json as Array<{ id: string; displayName: string }> | null;
  const heading = (name: string) => headings?.find((h) => h.displayName === name)?.id;
  const rows: Array<[string, string, string, string]> = [
    ["01-14", "Rent January", "Premises", "-650.00"], ["02-14", "Rent February", "Premises", "-650.00"], ["01-20", "Flour and butter, Jersey Mills", "Stock bought", "-212.40"],
    ["03-02", "Card takings week 9", "Sales", "1480.00"], ["04-02", "Card takings week 13", "Sales", "1625.50"], ["06-10", "Mobile phone", "Phone", "-34.99"],
  ];
  for (const [md, narrative, h, amount] of rows) {
    await apiCall(owner, `movement ${narrative}`, `${base}/movements`, "POST", { accountId: bank.json?.id, date: `${year}-${md}`, narrative, headingId: heading(h), amount });
  }
  const csv = ["Date,Description,Amount", "02/11/2026,TESCO STORES 4421,-23.45", "04/11/2026,CARD SALES SETTLEMENT,640.80"].join("\r\n");
  await apiCall(owner, "statement import", `${base}/statement-imports`, "POST", { accountId: bank.json?.id, csv });
  await apiCall(owner, "sales invoice", `${base}/sales/invoices`, "POST", { customerName: "Seaview Hotel Ltd", issueDate: `${year}-09-10`, dueDate: `${year}-10-10`, lines: [{ description: "Wedding cake", quantity: "1", netPence: 85000, gstTreatment: "standard" }] });
  await apiCall(owner, "filing pack", `${base}/filings/packs`, "POST", { kind: "self_employment", periodKey: String(year) });
  const ownerState = JSON.stringify(await ownerContext.storageState());
  await Promise.all([adminContext.close(), ownerContext.close()]);
  return { ids, ownerState };
}

export interface GateViewport { name: string; width: number; height: number; mobile: boolean; userAgent?: string }

export const VIEWPORTS = {
  "390": { name: "iphone-390", width: 390, height: 844, mobile: true, userAgent: "Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/126.0.6478.153 Mobile/15E148 Safari/604.1" },
  "1280": { name: "desktop-1280", width: 1280, height: 800, mobile: false },
} satisfies Record<string, GateViewport>;

const firstCompile = { timeout: 90_000 };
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

async function pageChecks(page: Page, name: PageName, width: number, es: boolean, populated: boolean, businessId: string) {
  const text = await page.locator("#main").innerText();
  if (name === "year-end") {
    const rows = page.locator('li[id^="check-"]');
    for (const line of await rows.allInnerTexts()) expect(line, "a check shows words, not its key").not.toMatch(/\b[a-z]+(_[a-z]+)+\b/);
    if (populated) {
      const read = async <T>(path: string) => JSON.parse((await browserApiRequest(page, `/api/businesses/${businessId}/${path}`)).body) as T;
      const [year] = await read<Array<{ id: string }>>("financial-years");
      const { checks } = await read<{ checks: CloseCheck[] }>(`year-end/${year.id}`);
      expect(new Set(checks.map((check) => check.key)).size, "there are thirteen checks").toBe(13);
      // Those settled together are one line, under the first of them.
      const listed = await rows.evaluateAll((items) => items.map((item) => item.id.replace("check-", "")));
      expect([...listed].sort(), "every check is on the page").toEqual(expectedLines(checks).all);
    }
  }
  if (name === "ledger") {
    expect(text, "no bank:<id> on the ledger").not.toContain("bank:");
    if (width < 900 && populated) {
      const end = page.locator(".lh-table tbody tr td:nth-child(4)").first();
      if (await end.count()) await insideViewport(page, width, end, "the first 'At the end' value");
    }
  }
  if (name === "filings") {
    const periods = await page.locator('[data-testid^="filing-row-"], [data-testid^="filing-group-"], [data-testid="tax-date-before"]').allInnerTexts();
    if (populated) expect(periods.length, "the filings are listed").toBeGreaterThan(0);
    for (const period of periods) expect(period, "a filing period is written out").not.toMatch(/\d{4}-(Q\d|\d{2})\b/);
    if (width < 900) {
      const action = page.locator('[data-testid^="filing-row-"]:visible, [data-testid="tax-date-before"]:visible').first().getByRole("button").first();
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
  let ownerState = "";
  let ids: Ids;

  test.beforeAll(async ({ browser }) => {
    test.setTimeout(upTo(ceiling.s180));
    ({ ids, ownerState } = await seedYearReports(browser, `yr${viewport.width}${Date.now().toString(36).slice(-4)}`));
    // The dev server compiles each page on first use, which can take minutes on a loaded host: do it once, here, outside the gates.
    const warm = await browser.newContext({ storageState: JSON.parse(ownerState) });
    const warmPage = await warm.newPage();
    for (const name of PAGES) {
      await warmPage.goto(`/business/${ids.A}/${name}?locale=en`, { timeout: 90_000 });
      await expect(warmPage.locator("h1")).toHaveCount(1, { timeout: 90_000 });
    }
    await warm.close();
  });

  async function open(browser: DiagnosticBrowser) {
    const context = await browser.newContext({
      storageState: JSON.parse(ownerState),
      viewport: { width, height }, userAgent: viewport.userAgent, isMobile: mobile, hasTouch: mobile, deviceScaleFactor: 1,
    });
    await hideDevIndicatorEverywhere(context);
    return { context, page: await context.newPage() };
  }

  const cases: Array<{ who: "A" | "empty"; locale: "en" | "es" }> = [{ who: "A", locale: "en" }, { who: "empty", locale: "en" }, { who: "A", locale: "es" }];
  for (const { who, locale } of cases) {
    for (const name of PAGES) {
      test(`${viewport.name} ${name} on the ${who === "A" ? "populated" : "empty"} business in ${locale}`, async ({ browserWithDiagnostics: browser }) => {
        const { context, page } = await open(browser);
        await page.goto(`/business/${ids[who]}/${name}?locale=${locale}`, { timeout: 90_000 });
        await settled(page);
        await runUiGates(page, width, { locale, wholePage: true });
        await pageChecks(page, name, width, locale === "es", who === "A", ids[who]);
        await context.close();
      });
    }
  }
}
