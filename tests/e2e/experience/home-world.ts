import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";

import type { Browser, Page } from "@playwright/test";

import type { DiagnosticBrowser } from "../fixtures";
import { buildSyntheticTemplate } from "../../fixtures/workbook/synthetic-template";
import { apiCall, approve, createBusiness, L, NAV_TIMEOUT, type Actor, type Ids } from "../helpers/design-seed";
import { signIn } from "../helpers/session";

/** The populated business, a fresh approved one and a pending one, seeded once per spec file. */
export interface HomeWorld { ids: Ids; states: Record<Actor, string> }

/** A loaded machine can take minutes to compile a route for the first time; the seed gives each page 180 s, so compile them first. */
async function warmUp(browser: Browser, suffix: string): Promise<void> {
  const context = await browser.newContext();
  const page = await context.newPage();
  await signIn(page, `warm-${suffix}@example.com`);
  for (const path of ["movements", "upload", "invoices", "filings", "payroll", "inbox", "monthly", "activity", "explain/gst.box.6", "calendar", "profile", "sales", "gst", "year-end"]) {
    await page.goto(`/business/warm/${path}?locale=en`, { timeout: 900_000 }).catch(() => undefined);
  }
  await page.goto("/business/warm?locale=en", { timeout: 900_000 }).catch(() => undefined);
  await page.goto("/onboarding/create-business", { timeout: 900_000 }).catch(() => undefined);
  await context.close();
}

/**
 * The dev server keeps its data in memory for as long as it lives, and Playwright restarts the worker after a failed
 * test, so the seed is written to a file and reused until the run script deletes it with the server.
 */
export async function seedHome(browser: Browser, suffix: string): Promise<HomeWorld> {
  const cache = `/tmp/lh-b/world-${suffix.replace(/\d+$/, "").replace(/[^a-z]/gi, "")}.json`;
  if (existsSync(cache)) return JSON.parse(readFileSync(cache, "utf8")) as HomeWorld;
  const world = await seedFresh(browser, suffix);
  mkdirSync("/tmp/lh-b", { recursive: true });
  writeFileSync(cache, JSON.stringify(world));
  return world;
}

const XLSX = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

/** The smallest world the home pages need: a populated business, a fresh approved one and a pending one. */
async function seedFresh(browser: Browser, suffix: string): Promise<HomeWorld> {
  await warmUp(browser, suffix);
  const states = { anon: "", owner: "", fresh: "", invitee: "", admin: "" } as Record<Actor, string>;
  const year = 2026;
  const adminContext = await browser.newContext();
  const admin = await adminContext.newPage();
  await signIn(admin, "platform-admin@example.com");
  states.admin = JSON.stringify(await adminContext.storageState());
  const ownerContext = await browser.newContext();
  const owner = await ownerContext.newPage();
  await signIn(owner, `home-owner-${suffix}@example.com`);
  const ids: Ids = { A: "", empty: "", pending: "", invoiceId: "", salesInvoiceId: "", invitePath: "" };
  ids.A = await createBusiness(owner, `Harbour Bakes ${suffix}`);
  ids.empty = await createBusiness(owner, `Quiet Corner Books ${suffix}`);
  ids.pending = await createBusiness(owner, `Pending Pastries ${suffix}`);
  await approve(admin, ids.A);
  await approve(admin, ids.empty);
  states.owner = JSON.stringify(await ownerContext.storageState());

  const base = `/api/businesses/${ids.A}`;
  await owner.goto(`/business/${ids.A}/movements?${L}`, { timeout: NAV_TIMEOUT });
  await apiCall(owner, "template", `${base}/template`, "POST", undefined, { file: { name: "accounts.xlsx", mimeType: XLSX, buffer: await buildSyntheticTemplate() } });
  await apiCall(owner, "financial year", `${base}/financial-years`, "POST", { startDate: `${year}-01-01`, endDate: `${year}-12-31` });
  await apiCall(owner, "profile", `${base}/profile`, "PUT", { answers: [
    { key: "legal_form", value: "sole_trader", effectiveFrom: `${year}-01-01` },
    { key: "gst_registered", value: "true", effectiveFrom: `${year}-01-01` },
    { key: "gst_scheme", value: "invoice", effectiveFrom: `${year}-01-01` },
    { key: "gst_frequency", value: "quarterly", effectiveFrom: `${year}-01-01` },
    { key: "employer", value: "true", effectiveFrom: `${year}-01-01` },
  ], identifiers: { gstNumber: "GST 000123", tin: "JY123456C", employerReference: "EMP-4471" } });
  const bank = await apiCall(owner, "bank account", `${base}/money-accounts`, "POST", { name: "Barclays", kind: "bank", sheetName: "Current Account" });
  const headings = (await apiCall(owner, "headings", `${base}/headings`, "GET")).json as Array<{ id: string; displayName: string }> | null;
  const heading = (name: string) => headings?.find((candidate) => candidate.displayName === name)?.id;
  const bankId = bank.json?.id as string | undefined;
  if (bankId && headings) {
    for (const [md, narrative, h, amount] of [["01-14", "Rent January", "Premises", "-650.00"], ["03-02", "Card takings week 9", "Sales", "1480.00"], ["06-10", "Mobile phone", "Phone", "-34.99"]]) {
      await apiCall(owner, `movement ${narrative}`, `${base}/movements`, "POST", { accountId: bankId, date: `${year}-${md}`, narrative, headingId: heading(h), amount });
    }
    const csv = ["Date,Description,Amount", "02/11/2026,TESCO STORES 4421,-23.45", "03/11/2026,JERSEY ELECTRICITY DD,-118.20", "04/11/2026,CARD SALES SETTLEMENT,640.80", "05/11/2026,AMAZON MKTPLACE,-41.99"].join("\r\n");
    await apiCall(owner, "statement import", `${base}/statement-imports`, "POST", { accountId: bankId, csv, period: { start: `${year}-11-01`, end: `${year}-11-30`, openingPence: 250000, closingPence: 310000, fileName: "november.csv" } });
  }
  const name = "flour-supplier-invoice.pdf";
  await owner.goto(`/business/${ids.A}/upload?${L}`, { timeout: NAV_TIMEOUT });
  await owner.locator('input[type="file"][multiple]').setInputFiles({ name, mimeType: "application/pdf", buffer: Buffer.from(`%PDF-1.7\n% ${name}\n1 0 obj\n<<>>\nendobj\nstartxref\n0\n%%EOF\n`) });
  await owner.getByRole("listitem").filter({ hasText: name }).getByRole("status").filter({ hasText: /Ready for review|failed|could not/i }).waitFor({ timeout: NAV_TIMEOUT }).catch(() => undefined);
  await Promise.all([adminContext.close(), ownerContext.close()]);
  return { ids, states };
}

export const VIEWPORT = {
  "390": { width: 390, height: 844, mobile: true, userAgent: "Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/126.0.6478.153 Mobile/15E148 Safari/604.1" },
  "412": { width: 412, height: 915, mobile: true, userAgent: "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Mobile Safari/537.36" },
  "1280": { width: 1280, height: 800, mobile: false, userAgent: undefined as string | undefined },
} as const;

export async function openOwner(browser: DiagnosticBrowser, world: HomeWorld, width: keyof typeof VIEWPORT): Promise<{ page: Page; close: () => Promise<void> }> {
  const viewport = VIEWPORT[width];
  const context = await browser.newContext({
    storageState: JSON.parse(world.states.owner),
    viewport: { width: viewport.width, height: viewport.height },
    userAgent: viewport.userAgent, isMobile: viewport.mobile, hasTouch: viewport.mobile, deviceScaleFactor: 1,
  });
  await context.addInitScript(() => {
    document.addEventListener("DOMContentLoaded", () => {
      const style = document.createElement("style");
      style.textContent = "nextjs-portal { display: none !important; }";
      document.head.appendChild(style);
    });
  });
  const page = await context.newPage();
  page.on("console", (message) => { if (message.type() === "error") console.log(`[console.error] ${page.url()} ${message.text().slice(0, 3000)}`); });
  return { page, close: () => context.close() };
}

/** Opens every disclosure inside the main area, so a gate measures what a person could reach. */
export async function openAllDisclosures(page: Page): Promise<void> {
  await page.evaluate(() => document.querySelectorAll("#main details").forEach((details) => { (details as HTMLDetailsElement).open = true; }));
}

export const homePages = (id: string) => [
  { name: "dashboard", path: `/business/${id}` },
  { name: "inbox", path: `/business/${id}/inbox` },
  { name: "monthly", path: `/business/${id}/monthly` },
  { name: "activity", path: `/business/${id}/activity` },
  { name: "explain", path: `/business/${id}/explain/gst.box.6` },
  { name: "calendar", path: `/business/${id}/calendar` },
  { name: "profile", path: `/business/${id}/profile` },
] as const;
