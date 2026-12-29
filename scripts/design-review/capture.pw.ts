/**
 * Design review capture (2026-12-07). Seeds a synthetic business through the HTTP API of a dev server that runs
 * with in-memory persistence, then opens every page at three viewports, saves screenshots outside the repo and
 * writes layout measurements to docs/design-review/2026-12-07/measurements.json.
 *
 * Nothing here changes app code. The script is written to keep going: a failed seed step or a page that will not
 * open is recorded, never fatal.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

import { test, type Browser, type BrowserContext, type Page } from "@playwright/test";

import { NAV_TIMEOUT, seed, seedLog, type Actor, type Ids } from "../../tests/e2e/helpers/design-seed";

const DATE = process.env.LH_DR_DATE ?? "2026-12-07";
const SHOTS = process.env.LH_DR_SHOTS ?? "/root/LedgerHarbour-design-shots/2026-12-07";
const MEASUREMENTS = process.env.LH_DR_JSON ?? join(process.cwd(), `docs/design-review/${DATE}/measurements.json`);

const IPHONE_UA = "Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/126.0.6478.153 Mobile/15E148 Safari/604.1";
const ANDROID_UA = "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Mobile Safari/537.36";

const VIEWPORTS = [
  { name: "desktop-1280", width: 1280, height: 800, mobile: false, userAgent: undefined },
  { name: "iphone-390", width: 390, height: 844, mobile: true, userAgent: IPHONE_UA },
  { name: "android-412", width: 412, height: 915, mobile: true, userAgent: ANDROID_UA },
] as const;
type Viewport = (typeof VIEWPORTS)[number];

interface PageDef { group: string; name: string; actor: Actor; path: (ids: Ids & { contactId?: string }, which: "A" | "empty") => string | null; emptyToo?: boolean; detail?: boolean }

const L = "locale=en";
const GROUPS = {
  A: "A-entry-admin", B: "B-home", C: "C-money-in-out", D: "D-sales-gst-payroll", E: "E-year-reports", F: "F-settings-members",
};
const biz = (suffix: string, emptyToo = true, detail = false) => ({ path: (ids: Ids, which: "A" | "empty") => `/business/${which === "A" ? ids.A : ids.empty}${suffix}${suffix.includes("?") ? "&" : "?"}${L}`, emptyToo, detail });

const PAGES: PageDef[] = [
  { group: GROUPS.A, name: "landing", actor: "anon", path: () => `/?${L}` },
  { group: GROUPS.A, name: "login", actor: "anon", path: () => `/login?${L}` },
  { group: GROUPS.A, name: "register", actor: "anon", path: () => `/register?${L}` },
  { group: GROUPS.A, name: "auth-continue", actor: "owner", path: () => `/auth/continue?${L}` },
  { group: GROUPS.A, name: "onboarding", actor: "fresh", path: () => `/onboarding?${L}` },
  { group: GROUPS.A, name: "onboarding-create-business", actor: "fresh", path: () => `/onboarding/create-business?${L}` },
  { group: GROUPS.A, name: "onboarding-join-business", actor: "fresh", path: () => `/onboarding/join-business?${L}` },
  { group: GROUPS.A, name: "portfolio", actor: "owner", path: () => `/portfolio?${L}` },
  { group: GROUPS.A, name: "invitations-accept", actor: "invitee", path: (ids) => (ids.invitePath ? `${ids.invitePath}${ids.invitePath.includes("?") ? "&" : "?"}${L}` : `/invitations/accept?${L}`) },
  { group: GROUPS.A, name: "admin", actor: "admin", path: () => `/admin?${L}` },
  { group: GROUPS.A, name: "admin-businesses", actor: "admin", path: () => `/admin/businesses?${L}` },
  { group: GROUPS.A, name: "admin-projects", actor: "admin", path: () => `/admin/projects?${L}` },
  { group: GROUPS.A, name: "admin-administrators", actor: "admin", path: () => `/admin/administrators?${L}` },

  { group: GROUPS.B, name: "dashboard", actor: "owner", ...biz("") },
  { group: GROUPS.B, name: "inbox", actor: "owner", ...biz("/inbox") },
  { group: GROUPS.B, name: "monthly", actor: "owner", ...biz("/monthly") },
  { group: GROUPS.B, name: "activity", actor: "owner", ...biz("/activity") },
  { group: GROUPS.B, name: "explain-gst-box-6", actor: "owner", ...biz("/explain/gst.box.6") },
  { group: GROUPS.B, name: "calendar", actor: "owner", ...biz("/calendar") },
  { group: GROUPS.B, name: "profile", actor: "owner", ...biz("/profile") },
  { group: GROUPS.B, name: "setup", actor: "owner", ...biz("/setup") },
  { group: GROUPS.B, name: "movements-review", actor: "owner", ...biz("/movements/review") },
  { group: GROUPS.B, name: "unknown-page", actor: "owner", ...biz("/no-such-page", false) },
  { group: GROUPS.B, name: "dashboard-pending-business", actor: "owner", path: (ids) => `/business/${ids.pending}?${L}` },

  { group: GROUPS.C, name: "movements", actor: "owner", ...biz("/movements") },
  { group: GROUPS.C, name: "movements-import", actor: "owner", ...biz("/movements/import") },
  { group: GROUPS.C, name: "bank", actor: "owner", ...biz("/bank") },
  { group: GROUPS.C, name: "upload", actor: "owner", ...biz("/upload") },
  { group: GROUPS.C, name: "documents", actor: "owner", ...biz("/documents") },
  { group: GROUPS.C, name: "invoices", actor: "owner", ...biz("/invoices") },
  { group: GROUPS.C, name: "invoice-detail", actor: "owner", path: (ids, which) => (which === "A" && ids.invoiceId ? `/business/${ids.A}/invoices/${ids.invoiceId}?${L}` : null), detail: true },
  { group: GROUPS.C, name: "contacts", actor: "owner", ...biz("/contacts") },
  { group: GROUPS.C, name: "contact-detail", actor: "owner", path: (ids, which) => (which === "A" && ids.contactId ? `/business/${ids.A}/contacts/${ids.contactId}?${L}` : null), detail: true },

  { group: GROUPS.D, name: "sales", actor: "owner", ...biz("/sales") },
  { group: GROUPS.D, name: "sales-invoice-detail", actor: "owner", path: (ids, which) => (which === "A" && ids.salesInvoiceId ? `/business/${ids.A}/sales/invoices/${ids.salesInvoiceId}?${L}` : null), detail: true },
  { group: GROUPS.D, name: "gst", actor: "owner", ...biz("/gst") },
  { group: GROUPS.D, name: "payroll", actor: "owner", ...biz("/payroll") },

  { group: GROUPS.E, name: "year", actor: "owner", ...biz("/year") },
  { group: GROUPS.E, name: "year-end", actor: "owner", ...biz("/year-end") },
  { group: GROUPS.E, name: "reports", actor: "owner", ...biz("/reports") },
  { group: GROUPS.E, name: "filings", actor: "owner", ...biz("/filings") },
  { group: GROUPS.E, name: "ledger", actor: "owner", ...biz("/ledger") },

  { group: GROUPS.F, name: "settings-list", actor: "owner", ...biz("/settings", false) },
  { group: GROUPS.F, name: "settings-reader", actor: "owner", ...biz("/settings/reader", false) },
  { group: GROUPS.F, name: "settings-advanced", actor: "owner", ...biz("/settings/advanced", false) },
  { group: GROUPS.F, name: "ui-kit", actor: "owner", path: () => `/ui-kit?${L}` },
  { group: GROUPS.F, name: "settings-accounts", actor: "owner", ...biz("/settings/accounts") },
  { group: GROUPS.F, name: "settings-categories", actor: "owner", ...biz("/settings/categories") },
  { group: GROUPS.F, name: "settings-chart", actor: "owner", ...biz("/settings/chart") },
  { group: GROUPS.F, name: "settings-currencies", actor: "owner", ...biz("/settings/currencies") },
  { group: GROUPS.F, name: "settings-danger-zone", actor: "owner", ...biz("/settings/danger-zone") },
  { group: GROUPS.F, name: "settings-members", actor: "owner", ...biz("/settings/members") },
  { group: GROUPS.F, name: "settings-workbook", actor: "owner", ...biz("/settings/workbook") },
  { group: GROUPS.F, name: "members", actor: "owner", ...biz("/members") },
  { group: GROUPS.F, name: "projects", actor: "owner", ...biz("/projects") },
];


// ---------------------------------------------------------------- measuring

interface Measure {
  finalUrl: string; status: number | null; title: string; h1: string | null; headings: number; state: "ok" | "redirected" | "not-found" | "error-shown" | "blank";
  alerts: string[]; mainTextSample: string;
  horizontalOverflow: { overflows: boolean; scrollWidth: number; innerWidth: number; offenders: Array<{ el: string; right: number }> };
  smallTouchTargets: { total: number; checked: number; samples: Array<{ el: string; text: string; w: number; h: number }> };
  smallInputFonts: { total: number; samples: Array<{ el: string; font: number }> };
  smallText: { nodes: number; minPx: number | null; samples: Array<{ text: string; px: number }> };
  fixedBottomNav: { present: boolean; height: number | null; items: number | null };
  hiddenBehindNav: { contentOverlapPx: number; coveredControls: Array<{ el: string; text: string }> };
  consoleErrors: string[]; failedRequests: string[]; pageErrors: string[];
  documentHeight: number; shots: string[]; axe: "not run: @axe-core/playwright is not installed and may not be added";
}

async function measure(page: Page, viewport: Viewport) {
  // A mobile page that overflows is shrunk to fit by Chromium, so window.innerWidth grows with it; the configured width is the reference.
  return page.evaluate((vp) => {
    const describe = (el: Element) => `${el.tagName.toLowerCase()}${el.id ? `#${el.id}` : ""}${typeof (el as HTMLElement).className === "string" && (el as HTMLElement).className ? `.${(el as HTMLElement).className.trim().split(/\s+/).slice(0, 2).join(".")}` : ""}`;
    const visible = (el: Element) => { const r = el.getBoundingClientRect(); const s = getComputedStyle(el); return r.width > 0 && r.height > 0 && s.visibility !== "hidden" && s.display !== "none"; };
    const textOf = (el: Element) => ((el as HTMLElement).innerText || el.getAttribute("aria-label") || el.getAttribute("title") || (el as HTMLInputElement).value || "").replace(/\s+/g, " ").trim().slice(0, 60);
    const main = document.querySelector("main") ?? document.body;

    const overflowing = [...document.querySelectorAll("body *")].filter((el) => { const r = el.getBoundingClientRect(); return visible(el) && r.right > vp.width + 1 && getComputedStyle(el).position !== "fixed"; });
    const offenders = overflowing.slice(0, 6).map((el) => ({ el: describe(el), right: Math.round(el.getBoundingClientRect().right) }));

    const interactive = [...document.querySelectorAll("a[href], button, select, textarea, input:not([type=hidden]), [role=button], [role=tab], [role=link], summary")].filter(visible);
    const small = interactive.filter((el) => {
      const r = el.getBoundingClientRect();
      if (r.width >= 44 && r.height >= 44) return false;
      // An inline link inside running text is exempt from the 44 px target rule.
      if (el.tagName === "A" && getComputedStyle(el).display === "inline" && el.closest("p, li, dd")) return false;
      // A bare checkbox/radio whose label is large enough is judged by its label.
      const label = (el as HTMLInputElement).labels?.[0];
      if (label) { const lr = label.getBoundingClientRect(); if (lr.width >= 44 && lr.height >= 44) return false; }
      return true;
    });
    const textInputs = [...document.querySelectorAll("input, select, textarea")].filter((el) => visible(el) && !["checkbox", "radio", "file", "hidden", "submit", "button", "range", "color"].includes((el as HTMLInputElement).type));
    const smallInputs = textInputs.filter((el) => parseFloat(getComputedStyle(el).fontSize) < 16);

    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    const smallTextSamples: Array<{ text: string; px: number }> = []; let smallNodes = 0; let minPx: number | null = null;
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      const text = (n.textContent ?? "").trim(); const parent = n.parentElement;
      if (!text || !parent || !visible(parent) || ["SCRIPT", "STYLE", "NOSCRIPT"].includes(parent.tagName)) continue;
      const px = parseFloat(getComputedStyle(parent).fontSize);
      if (px < 12) { smallNodes += 1; if (smallTextSamples.length < 6) smallTextSamples.push({ text: text.slice(0, 40), px: Math.round(px * 10) / 10 }); }
      if (minPx === null || px < minPx) minPx = px;
    }

    const nav = [...document.querySelectorAll("body *")].find((el) => { const s = getComputedStyle(el); const r = el.getBoundingClientRect(); return (s.position === "fixed" || s.position === "sticky") && r.width >= window.innerWidth * 0.8 && r.height > 24 && r.height < 200 && r.bottom >= window.innerHeight - 2 && r.top > window.innerHeight / 2; });
    window.scrollTo(0, document.documentElement.scrollHeight);
    let overlap = 0; const covered: Array<{ el: string; text: string }> = [];
    if (nav) {
      const top = nav.getBoundingClientRect().top;
      const lastBottom = Math.max(0, ...[...main.querySelectorAll("*")].filter(visible).filter((el) => !nav.contains(el)).map((el) => el.getBoundingClientRect().bottom));
      overlap = Math.max(0, Math.round(lastBottom - top));
      for (const el of interactive) {
        if (nav.contains(el)) continue;
        const r = el.getBoundingClientRect();
        if (r.bottom <= 0 || r.top >= window.innerHeight) continue;
        const hit = document.elementFromPoint(r.left + r.width / 2, Math.min(r.top + r.height / 2, window.innerHeight - 1));
        if (hit && nav.contains(hit) && r.bottom > top) covered.push({ el: describe(el), text: textOf(el) });
      }
    }
    window.scrollTo(0, 0);

    const alerts = [...document.querySelectorAll("[role=alert]")].map((el) => textOf(el)).filter(Boolean).slice(0, 5);
    const mainText = ((main as HTMLElement).innerText ?? "").replace(/\s+/g, " ").trim();
    const h1 = document.querySelector("h1");
    return {
      title: document.title, h1: h1 ? (h1 as HTMLElement).innerText.trim().slice(0, 100) : null, headings: document.querySelectorAll("h1,h2,h3").length,
      alerts, mainTextSample: mainText.slice(0, 220), blank: mainText.length < 20,
      notFound: /\b(404|not found|page could not be found)\b/i.test(mainText.slice(0, 400)),
      horizontalOverflow: { overflows: document.documentElement.scrollWidth > vp.width, scrollWidth: document.documentElement.scrollWidth, innerWidth: window.innerWidth, expectedWidth: vp.width, offenders },
      smallTouchTargets: { total: small.length, checked: interactive.length, samples: small.slice(0, 15).map((el) => { const r = el.getBoundingClientRect(); return { el: describe(el), text: textOf(el), w: Math.round(r.width), h: Math.round(r.height) }; }) },
      smallInputFonts: { total: smallInputs.length, samples: smallInputs.slice(0, 8).map((el) => ({ el: describe(el), font: parseFloat(getComputedStyle(el).fontSize) })) },
      smallText: { nodes: smallNodes, minPx, samples: smallTextSamples },
      fixedBottomNav: { present: Boolean(nav), height: nav ? Math.round(nav.getBoundingClientRect().height) : null, items: nav ? nav.querySelectorAll("a, button").length : null },
      hiddenBehindNav: { contentOverlapPx: overlap, coveredControls: covered.slice(0, 8) },
      documentHeight: document.documentElement.scrollHeight,
    };
  }, { name: viewport.name, width: viewport.width });
}

// LH_DR_VIEWPORTS=iphone-390 captures only those viewports and keeps the rest of an existing measurements file:
// the dev server grows past 8 GB over a full run, so a viewport per server is the safe way to run it.
const ONLY = process.env.LH_DR_VIEWPORTS?.split(",").filter(Boolean);
const results: Record<string, unknown> = ONLY && existsSync(MEASUREMENTS) ? (JSON.parse(readFileSync(MEASUREMENTS, "utf8")) as { pages: Record<string, unknown> }).pages : {};
function flush(meta: Record<string, unknown>) {
  mkdirSync(dirname(MEASUREMENTS), { recursive: true });
  writeFileSync(MEASUREMENTS, JSON.stringify({ meta, pages: results }, null, 2));
}

async function capturePage(ctx: BrowserContext, def: PageDef, viewport: Viewport, ids: Ids & { contactId?: string }, which: "A" | "empty", meta: Record<string, unknown>) {
  const path = def.path(ids, which);
  const label = `${def.name}${which === "empty" ? "-empty" : ""}`;
  const key = `${def.group}/${label}/${viewport.name}`;
  if (path === null) { results[key] = { skipped: "no id for this page in this business" }; return; }
  const page = await ctx.newPage();
  page.setDefaultTimeout(20_000);
  const consoleErrors: string[] = []; const failedRequests: string[] = []; const pageErrors: string[] = [];
  page.on("console", (m) => { if (m.type() === "error") consoleErrors.push(m.text().slice(0, 240)); });
  page.on("pageerror", (e) => pageErrors.push(String(e).slice(0, 240)));
  page.on("response", (r) => { if (r.status() >= 400 && !r.url().includes("/_next/")) failedRequests.push(`${r.status()} ${r.request().method()} ${new URL(r.url()).pathname}`); });
  try {
    const response = await page.goto(path, { timeout: NAV_TIMEOUT, waitUntil: "domcontentloaded" });
    await page.waitForLoadState("networkidle", { timeout: 20_000 }).catch(() => undefined);
    await page.waitForTimeout(700);
    // The Next.js dev indicator is a dev-only round button that sits on top of the mobile bottom navigation.
    // LH_DR_FONT: a machine whose system font has no bold hides every weight.
    const font = process.env.LH_DR_FONT ? `:root { --lh-font: "${process.env.LH_DR_FONT}", sans-serif !important; }` : "";
    await page.addStyleTag({ content: `nextjs-portal { display: none !important; } ${font}` });
    const dir = join(SHOTS, def.group); mkdirSync(dir, { recursive: true });
    const shots: string[] = [];
    const full = join(dir, `${label}-${viewport.name}.png`);
    await page.screenshot({ path: full, fullPage: true }); shots.push(full);
    if (viewport.mobile) { const fold = join(dir, `${label}-${viewport.name}-fold.png`); await page.screenshot({ path: fold }); shots.push(fold); }
    const m = await measure(page, viewport);
    // What the page keeps closed: each tab, then every disclosure open.
    const tabs = page.locator("main [role=tab][aria-selected=false]");
    const names = await tabs.allInnerTexts();
    for (const [index, name] of names.entries()) {
      await page.locator("main [role=tab]").filter({ hasText: name }).first().click({ timeout: 5000 }).catch(() => undefined);
      await page.waitForTimeout(600);
      const shot = join(dir, `${label}-${viewport.name}-tab${index + 1}.png`); await page.screenshot({ path: shot, fullPage: true }); shots.push(shot);
    }
    if (names.length === 0 && await page.locator("main details:not([open])").count() > 0) {
      await page.evaluate(() => document.querySelectorAll("main details").forEach((item) => item.setAttribute("open", "")));
      await page.waitForTimeout(500);
      const shot = join(dir, `${label}-${viewport.name}-open.png`); await page.screenshot({ path: shot, fullPage: true }); shots.push(shot);
    }
    const finalUrl = page.url();
    const expectedPath = new URL(path, finalUrl).pathname;
    const state = m.notFound ? "not-found" : m.blank ? "blank" : new URL(finalUrl).pathname !== expectedPath ? "redirected" : m.alerts.length ? "error-shown" : "ok";
    const { notFound: _nf, blank: _b, ...rest } = m;
    results[key] = { requested: path, finalUrl, status: response?.status() ?? null, state, ...rest, consoleErrors, failedRequests, pageErrors, shots, axe: "not run: @axe-core/playwright is not installed and may not be added" };
    console.log(`[capture] ${key} -> ${state} h1=${m.h1 ?? "-"} overflow=${m.horizontalOverflow.overflows} small=${m.smallTouchTargets.total}`);
  } catch (error) {
    results[key] = { requested: path, error: String(error).slice(0, 300), consoleErrors, failedRequests, pageErrors };
    console.log(`[capture] ${key} FAILED ${String(error).slice(0, 120)}`);
  } finally {
    await page.close();
    flush(meta);
  }
}

/** One of the two pending invoices is approved, so there is a supplier to open. */
async function approveOne(browser: Browser, state: string, ids: Ids): Promise<string> {
  const context = await browser.newContext({ storageState: JSON.parse(state) });
  const page = await context.newPage();
  try {
    await page.goto(`/business/${ids.A}/invoices?status=needs_review&${L}`, { timeout: NAV_TIMEOUT });
    const hrefs = await page.getByRole("link", { name: "Open review" }).evaluateAll((links) => links.map((link) => link.getAttribute("href") ?? ""));
    const other = hrefs.find((href) => !href.includes(ids.invoiceId));
    if (other) {
      await page.goto(other, { timeout: NAV_TIMEOUT });
      await page.getByRole("button", { name: /^Approve/ }).first().click();
      await page.waitForTimeout(3000);
    }
    await page.goto(`/business/${ids.A}/contacts?${L}`, { timeout: NAV_TIMEOUT });
    const href = await page.locator("[data-testid='supplier-row'] a").first().getAttribute("href", { timeout: 15_000 });
    return href?.match(/contacts\/([^?]+)/)?.[1] ?? "";
  } catch (error) {
    console.log(`[seed] approve one: ${String(error).slice(0, 200)}`);
    return "";
  } finally { await context.close(); }
}

test("design review: seed one business, capture every page at three viewports", async ({ browser }) => {
  const suffix = Date.now().toString(36).slice(-5);
  const states = {} as Record<Actor, string>;
  states.anon = JSON.stringify({ cookies: [], origins: [] });
  const meta: Record<string, unknown> = { date: DATE, seedSuffix: suffix, webkit: "not run: Playwright WebKit installed but the host lacks gtk4, gstreamer and other system libraries; installing system packages is out of scope", viewports: VIEWPORTS.map((v) => ({ name: v.name, width: v.width, height: v.height, userAgent: v.userAgent ?? "Desktop Chrome" })), seedLog };
  // LH_DR_REUSE_STATES=1 opens the business an earlier run seeded on the same server.
  const saved = process.env.LH_DR_REUSE_STATES && process.env.LH_DR_STATES ? JSON.parse(readFileSync(process.env.LH_DR_STATES, "utf8")) as { ids: Ids & { contactId?: string }; states: Record<string, unknown> } : null;
  if (saved) for (const [actor, state] of Object.entries(saved.states)) states[actor as Actor] = JSON.stringify(state);
  const ids: Ids & { contactId?: string } = saved?.ids ?? await seed(browser, states, suffix);
  if (!saved) ids.contactId = await approveOne(browser, states.owner, ids);
  meta.ids = ids;
  flush(meta);
  // For a reviewer that keeps using this server: who is signed in, and the ids of the seeded business.
  if (process.env.LH_DR_STATES) writeFileSync(process.env.LH_DR_STATES, JSON.stringify({ ids, states: Object.fromEntries(Object.entries(states).map(([actor, state]) => [actor, JSON.parse(state)])) }));

  for (const viewport of VIEWPORTS.filter((v) => !ONLY || ONLY.includes(v.name))) {
    const contexts = {} as Record<Actor, BrowserContext>;
    for (const actor of Object.keys(states) as Actor[]) {
      contexts[actor] = await browser.newContext({
        storageState: JSON.parse(states[actor]), viewport: { width: viewport.width, height: viewport.height },
        userAgent: viewport.userAgent, isMobile: viewport.mobile, hasTouch: viewport.mobile, deviceScaleFactor: 1,
      });
    }
    const names = process.env.LH_DR_PAGES?.split(",");
    for (const def of PAGES.filter((item) => !names || names.includes(item.name))) {
      await capturePage(contexts[def.actor], def, viewport, ids, "A", meta);
      if (def.emptyToo) await capturePage(contexts[def.actor], def, viewport, ids, "empty", meta);
    }
    await Promise.all(Object.values(contexts).map((c) => c.close()));
  }
  flush(meta);
});
