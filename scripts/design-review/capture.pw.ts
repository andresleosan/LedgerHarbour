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

import { buildSyntheticTemplate } from "../../tests/fixtures/workbook/synthetic-template";

const SHOTS = process.env.LH_DR_SHOTS ?? "/root/LedgerHarbour-design-shots/2026-12-07";
const MEASUREMENTS = process.env.LH_DR_JSON ?? join(process.cwd(), "docs/design-review/2026-12-07/measurements.json");
const XLSX_TYPE = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
const NAV_TIMEOUT = 180_000;

const IPHONE_UA = "Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/126.0.6478.153 Mobile/15E148 Safari/604.1";
const ANDROID_UA = "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Mobile Safari/537.36";

const VIEWPORTS = [
  { name: "desktop-1280", width: 1280, height: 800, mobile: false, userAgent: undefined },
  { name: "iphone-390", width: 390, height: 844, mobile: true, userAgent: IPHONE_UA },
  { name: "android-412", width: 412, height: 915, mobile: true, userAgent: ANDROID_UA },
] as const;
type Viewport = (typeof VIEWPORTS)[number];

type Actor = "anon" | "owner" | "fresh" | "invitee" | "admin";

interface Ids { A: string; empty: string; pending: string; invoiceId: string; salesInvoiceId: string; invitePath: string }

interface PageDef { group: string; name: string; actor: Actor; path: (ids: Ids, which: "A" | "empty") => string | null; emptyToo?: boolean; detail?: boolean }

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
  { group: GROUPS.B, name: "dashboard-pending-business", actor: "owner", path: (ids) => `/business/${ids.pending}?${L}` },

  { group: GROUPS.C, name: "movements", actor: "owner", ...biz("/movements") },
  { group: GROUPS.C, name: "movements-import", actor: "owner", ...biz("/movements/import") },
  { group: GROUPS.C, name: "bank", actor: "owner", ...biz("/bank") },
  { group: GROUPS.C, name: "upload", actor: "owner", ...biz("/upload") },
  { group: GROUPS.C, name: "documents", actor: "owner", ...biz("/documents") },
  { group: GROUPS.C, name: "invoices", actor: "owner", ...biz("/invoices") },
  { group: GROUPS.C, name: "invoice-detail", actor: "owner", path: (ids, which) => (which === "A" && ids.invoiceId ? `/business/${ids.A}/invoices/${ids.invoiceId}?${L}` : null), detail: true },
  { group: GROUPS.C, name: "contacts", actor: "owner", ...biz("/contacts") },

  { group: GROUPS.D, name: "sales", actor: "owner", ...biz("/sales") },
  { group: GROUPS.D, name: "sales-invoice-detail", actor: "owner", path: (ids, which) => (which === "A" && ids.salesInvoiceId ? `/business/${ids.A}/sales/invoices/${ids.salesInvoiceId}?${L}` : null), detail: true },
  { group: GROUPS.D, name: "gst", actor: "owner", ...biz("/gst") },
  { group: GROUPS.D, name: "payroll", actor: "owner", ...biz("/payroll") },

  { group: GROUPS.E, name: "year", actor: "owner", ...biz("/year") },
  { group: GROUPS.E, name: "year-end", actor: "owner", ...biz("/year-end") },
  { group: GROUPS.E, name: "reports", actor: "owner", ...biz("/reports") },
  { group: GROUPS.E, name: "filings", actor: "owner", ...biz("/filings") },
  { group: GROUPS.E, name: "ledger", actor: "owner", ...biz("/ledger") },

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

// ---------------------------------------------------------------- seed

const seedLog: Array<{ step: string; status: string }> = [];
const note = (step: string, status: string) => { seedLog.push({ step, status }); console.log(`[seed] ${step}: ${status}`); };

async function apiCall(page: Page, step: string, url: string, method: string, data?: unknown, multipart?: Record<string, { name: string; mimeType: string; buffer: Buffer }>): Promise<{ ok: boolean; json: any }> {
  try {
    const cookies = await page.context().cookies(new URL(url, page.url()).toString().replace("http:", "https:"));
    const headers: Record<string, string> = { Cookie: cookies.map((c) => `${c.name}=${c.value}`).join("; ") };
    if (data !== undefined) headers["Content-Type"] = "application/json";
    const response = await page.request.fetch(new URL(url, page.url()).toString(), { method, headers, data: data === undefined ? undefined : JSON.stringify(data), multipart, timeout: NAV_TIMEOUT });
    const text = await response.text();
    let json: any = null;
    try { json = JSON.parse(text); } catch { json = text; }
    note(step, `${response.status()}${response.ok() ? "" : ` ${text.slice(0, 160)}`}`);
    return { ok: response.ok(), json };
  } catch (error) {
    note(step, `threw ${String(error).slice(0, 160)}`);
    return { ok: false, json: null };
  }
}

async function signIn(page: Page, email: string) {
  await page.goto("/login", { timeout: NAV_TIMEOUT });
  await page.getByLabel("Work email").fill(email);
  await page.getByRole("button", { name: "Continue with email" }).click();
  await page.getByRole("status").filter({ hasText: "Signed in as" }).waitFor({ timeout: NAV_TIMEOUT });
}

async function createBusiness(page: Page, name: string): Promise<string> {
  await page.goto("/onboarding/create-business", { timeout: NAV_TIMEOUT });
  await page.getByLabel("Business name").fill(name);
  await page.getByRole("button", { name: "Submit request" }).click();
  const status = page.getByRole("status").filter({ hasText: name });
  await status.waitFor({ timeout: NAV_TIMEOUT });
  const id = (await status.textContent())?.match(/business-[\w-]+/)?.[0];
  if (!id) throw new Error(`no business id for ${name}`);
  return id;
}

async function approve(admin: Page, businessId: string) {
  await apiCall(admin, `approve ${businessId}`, `/api/platform/businesses/${businessId}/approve`, "POST", { serviceExpiresAt: new Date(Date.now() + 90 * 86400000).toISOString(), reason: "Design review seed" });
}

const PDF = (name: string) => ({ name, mimeType: "application/pdf", buffer: Buffer.from(`%PDF-1.7\n% ${name}\n1 0 obj\n<<>>\nendobj\nstartxref\n0\n%%EOF\n`) });

async function seed(browser: Browser, states: Record<Actor, string>, suffix: string): Promise<Ids> {
  const ids: Ids = { A: "", empty: "", pending: "", invoiceId: "", salesInvoiceId: "", invitePath: "" };
  const year = 2026;

  const adminCtx = await browser.newContext({ storageState: undefined });
  const admin = await adminCtx.newPage();
  await signIn(admin, "platform-admin@example.com");
  states.admin = JSON.stringify(await adminCtx.storageState());

  const ownerCtx = await browser.newContext();
  const owner = await ownerCtx.newPage();
  await signIn(owner, `design-owner-${suffix}@example.com`);
  ids.A = await createBusiness(owner, `Harbour Bakes ${suffix}`);
  ids.empty = await createBusiness(owner, `Quiet Corner Books ${suffix}`);
  ids.pending = await createBusiness(owner, `Pending Pastries ${suffix}`);
  await approve(admin, ids.A);
  await approve(admin, ids.empty);
  states.owner = JSON.stringify(await ownerCtx.storageState());

  const base = `/api/businesses/${ids.A}`;
  await owner.goto(`/business/${ids.A}/movements?${L}`, { timeout: NAV_TIMEOUT });
  await apiCall(owner, "template", `${base}/template`, "POST", undefined, { file: { name: "accounts.xlsx", mimeType: XLSX_TYPE, buffer: await buildSyntheticTemplate() } });
  const fy = await apiCall(owner, "financial year", `${base}/financial-years`, "POST", { startDate: `${year}-01-01`, endDate: `${year}-12-31` });
  await apiCall(owner, "profile", `${base}/profile`, "PUT", { answers: [
    { key: "legal_form", value: "sole_trader", effectiveFrom: `${year}-01-01` },
    { key: "gst_registered", value: "true", effectiveFrom: `${year}-01-01` },
    { key: "gst_scheme", value: "invoice", effectiveFrom: `${year}-01-01` },
    { key: "gst_frequency", value: "quarterly", effectiveFrom: `${year}-01-01` },
    { key: "employer", value: "true", effectiveFrom: `${year}-01-01` },
  ], identifiers: { gstNumber: "GST 000123", tin: "JY123456C", employerReference: "EMP-4471" } });
  const bank = await apiCall(owner, "bank account", `${base}/money-accounts`, "POST", { name: "Barclays", kind: "bank", sheetName: "Current Account" });
  const cash = await apiCall(owner, "cash account", `${base}/money-accounts`, "POST", { name: "Till cash", kind: "cash", sheetName: "Cash Float" });
  const headings = (await apiCall(owner, "headings", `${base}/headings`, "GET")).json as Array<{ id: string; displayName: string }> | null;
  const heading = (name: string) => headings?.find((h) => h.displayName === name)?.id;
  const bankId = bank.json?.id as string | undefined;
  if (bankId && headings) {
    const rows: Array<[string, string, string, string]> = [
      ["01-14", "Rent January", "Premises", "-650.00"], ["02-14", "Rent February", "Premises", "-650.00"], ["03-14", "Rent March", "Premises", "-650.00"],
      ["01-20", "Flour and butter, Jersey Mills", "Stock bought", "-212.40"], ["02-21", "Flour and butter, Jersey Mills", "Stock bought", "-198.15"],
      ["03-02", "Card takings week 9", "Sales", "1480.00"], ["04-02", "Card takings week 13", "Sales", "1625.50"], ["05-03", "Wedding cake deposit", "Sales", "300.00"],
      ["06-10", "Mobile phone", "Phone", "-34.99"], ["07-04", "Card takings week 27", "Sales", "1710.25"], ["08-09", "Oven repair", "Premises", "-320.00"],
      ["09-12", "Card takings week 37", "Sales", "1590.00"], ["10-05", "Packaging order", "Stock bought", "-146.80"], ["11-03", "Card takings week 44", "Sales", "1822.10"],
    ];
    for (const [md, narrative, h, amount] of rows) {
      await apiCall(owner, `movement ${narrative}`, `${base}/movements`, "POST", { accountId: bankId, date: `${year}-${md}`, narrative, headingId: heading(h), amount });
    }
    const csv = ["Date,Description,Amount", "02/11/2026,TESCO STORES 4421,-23.45", "03/11/2026,JERSEY ELECTRICITY DD,-118.20", "04/11/2026,CARD SALES SETTLEMENT,640.80", "05/11/2026,AMAZON MKTPLACE,-41.99", "06/11/2026,J SMITH CAKE ORDER,85.00", "09/11/2026,BANK CHARGES,-9.50"].join("\r\n");
    await apiCall(owner, "statement import", `${base}/statement-imports`, "POST", { accountId: bankId, csv, period: { start: `${year}-11-01`, end: `${year}-11-30`, openingPence: 250000, closingPence: 310000, fileName: "november.csv" } });
  }

  const inv1 = await apiCall(owner, "sales invoice 1", `${base}/sales/invoices`, "POST", { customerName: "Seaview Hotel Ltd", issueDate: `${year}-09-10`, dueDate: `${year}-10-10`, reference: "Wedding cakes", lines: [{ description: "Wedding cake, 3 tier", quantity: "1", netPence: 85000, gstTreatment: "standard" }, { description: "Delivery", quantity: "1", netPence: 4000, gstTreatment: "standard" }] });
  ids.salesInvoiceId = inv1.json?.id ?? "";
  await apiCall(owner, "sales invoice 2", `${base}/sales/invoices`, "POST", { customerName: "La Maison du Pain", issueDate: `${year}-11-18`, lines: [{ description: "Sourdough, weekly standing order", quantity: "4", netPence: 24000, gstTreatment: "standard" }] });
  await apiCall(owner, "sales invoice 3", `${base}/sales/invoices`, "POST", { customerName: "Parish of St Helier", issueDate: `${year}-11-28`, lines: [{ description: "Charity bake sale supplies", quantity: "1", netPence: 18000, gstTreatment: "zero_rated" }] });
  await apiCall(owner, "takings", `${base}/sales/takings`, "POST", { date: `${year}-12-05`, cashAccountId: cash.json?.id, headingId: heading("Sales"), rows: [{ method: "card", kind: "sales", grossPence: 54200, gstTreatment: "standard" }, { method: "cash", kind: "sales", grossPence: 18650, gstTreatment: "standard" }, { method: "card", kind: "tip", grossPence: 2300 }] });

  // Uploaded supplier invoices land in the review queue (fake OCR).
  for (const name of ["flour-supplier-invoice.pdf", "van-repair-garage.pdf"]) {
    try {
      await owner.goto(`/business/${ids.A}/upload?${L}`, { timeout: NAV_TIMEOUT });
      await owner.locator('input[type="file"][multiple]').setInputFiles(PDF(name));
      await owner.getByRole("listitem").filter({ hasText: name }).getByRole("status").filter({ hasText: /Ready for review|failed|could not/i }).waitFor({ timeout: NAV_TIMEOUT });
      note(`upload ${name}`, "ok");
    } catch (error) { note(`upload ${name}`, `threw ${String(error).slice(0, 120)}`); }
  }
  try {
    await owner.goto(`/business/${ids.A}/invoices?status=needs_review&${L}`, { timeout: NAV_TIMEOUT });
    const href = await owner.getByRole("link", { name: "Open review" }).first().getAttribute("href", { timeout: 30_000 });
    ids.invoiceId = href?.match(/invoices\/([^?]+)\?/)?.[1] ?? "";
    note("invoice id", ids.invoiceId || "none");
  } catch (error) { note("invoice id", `threw ${String(error).slice(0, 120)}`); }

  // Payroll: one employee, one posted run and one draft.
  const employee = await apiCall(owner, "employee", `${base}/payroll/employees`, "POST", { fullName: "Alex Example", tin: "JY123456C", socialSecurityNumber: "SS7654321", payBasis: "salary", monthlySalary: "2400.00", itisRatePercent: "22", itisNoticeDate: `${year}-01-15`, startDate: `${year}-01-01` });
  const employeeId = employee.json?.id as string | undefined;
  if (employeeId) {
    const run1 = await apiCall(owner, "pay run 2026-10", `${base}/payroll/runs`, "POST", { period: `${year}-10`, runDate: `${year}-10-28`, lines: [{ employeeId }] });
    if (run1.json?.id) await apiCall(owner, "post pay run", `${base}/payroll/runs/${run1.json.id}/post`, "POST", {});
    await apiCall(owner, "pay run 2026-11", `${base}/payroll/runs`, "POST", { period: `${year}-11`, runDate: `${year}-11-27`, lines: [{ employeeId }] });
  }

  // Filings: prepare the self-employment sheet through the page, as an owner would.
  try {
    await owner.goto(`/business/${ids.A}/filings?${L}`, { timeout: NAV_TIMEOUT });
    await owner.getByTestId(`filing-row-self_employment-${year}`).getByRole("button", { name: "Prepare" }).click({ timeout: 60_000 });
    await owner.getByTestId("filing-pack").waitFor({ timeout: 60_000 });
    note("filing pack", "prepared");
  } catch (error) { note("filing pack", `skipped ${String(error).slice(0, 100)}`); }

  // Project requests and one invitation.
  await apiCall(owner, "project 1", `${base}/projects`, "POST", { name: "Kitchen extension" });
  await apiCall(owner, "project 2", `${base}/projects`, "POST", { name: "Market stall 2027" });
  const inviteEmail = `design-invitee-${suffix}@example.com`;
  const invite = await apiCall(owner, "invitation", `${base}/invitations`, "POST", { email: inviteEmail, role: "accountant" });
  ids.invitePath = (invite.json?.path as string | undefined) ?? (invite.json?.link ? new URL(invite.json.link).pathname + new URL(invite.json.link).search : "");
  note("invite path", ids.invitePath ? "ok" : "none");
  void fy;

  const inviteeCtx = await browser.newContext();
  await signIn(await inviteeCtx.newPage(), inviteEmail);
  states.invitee = JSON.stringify(await inviteeCtx.storageState());
  const freshCtx = await browser.newContext();
  await signIn(await freshCtx.newPage(), `design-fresh-${suffix}@example.com`);
  states.fresh = JSON.stringify(await freshCtx.storageState());
  await Promise.all([adminCtx.close(), ownerCtx.close(), inviteeCtx.close(), freshCtx.close()]);
  return ids;
}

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

async function capturePage(ctx: BrowserContext, def: PageDef, viewport: Viewport, ids: Ids, which: "A" | "empty", meta: Record<string, unknown>) {
  const path = def.path(ids, which);
  const label = `${def.name}${which === "empty" ? "-empty" : ""}`;
  const key = `${def.group}/${label}/${viewport.name}`;
  if (path === null) { results[key] = { skipped: "no id for this page in this business" }; return; }
  const page = await ctx.newPage();
  const consoleErrors: string[] = []; const failedRequests: string[] = []; const pageErrors: string[] = [];
  page.on("console", (m) => { if (m.type() === "error") consoleErrors.push(m.text().slice(0, 240)); });
  page.on("pageerror", (e) => pageErrors.push(String(e).slice(0, 240)));
  page.on("response", (r) => { if (r.status() >= 400 && !r.url().includes("/_next/")) failedRequests.push(`${r.status()} ${r.request().method()} ${new URL(r.url()).pathname}`); });
  try {
    const response = await page.goto(path, { timeout: NAV_TIMEOUT, waitUntil: "domcontentloaded" });
    await page.waitForLoadState("networkidle", { timeout: 20_000 }).catch(() => undefined);
    await page.waitForTimeout(700);
    // The Next.js dev indicator is a dev-only round button that sits on top of the mobile bottom navigation.
    await page.addStyleTag({ content: "nextjs-portal { display: none !important; }" });
    const dir = join(SHOTS, def.group); mkdirSync(dir, { recursive: true });
    const shots: string[] = [];
    const full = join(dir, `${label}-${viewport.name}.png`);
    await page.screenshot({ path: full, fullPage: true }); shots.push(full);
    if (viewport.mobile) { const fold = join(dir, `${label}-${viewport.name}-fold.png`); await page.screenshot({ path: fold }); shots.push(fold); }
    const m = await measure(page, viewport);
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

test("design review: seed one business, capture every page at three viewports", async ({ browser }) => {
  const suffix = Date.now().toString(36).slice(-5);
  const states = {} as Record<Actor, string>;
  states.anon = JSON.stringify({ cookies: [], origins: [] });
  const meta: Record<string, unknown> = { date: "2026-12-07", seedSuffix: suffix, webkit: "not run: Playwright WebKit installed but the host lacks gtk4, gstreamer and other system libraries; installing system packages is out of scope", viewports: VIEWPORTS.map((v) => ({ name: v.name, width: v.width, height: v.height, userAgent: v.userAgent ?? "Desktop Chrome" })), seedLog };
  const ids = await seed(browser, states, suffix);
  meta.ids = ids;
  flush(meta);

  for (const viewport of VIEWPORTS.filter((v) => !ONLY || ONLY.includes(v.name))) {
    const contexts = {} as Record<Actor, BrowserContext>;
    for (const actor of Object.keys(states) as Actor[]) {
      contexts[actor] = await browser.newContext({
        storageState: JSON.parse(states[actor]), viewport: { width: viewport.width, height: viewport.height },
        userAgent: viewport.userAgent, isMobile: viewport.mobile, hasTouch: viewport.mobile, deviceScaleFactor: 1,
      });
    }
    for (const def of PAGES) {
      await capturePage(contexts[def.actor], def, viewport, ids, "A", meta);
      if (def.emptyToo) await capturePage(contexts[def.actor], def, viewport, ids, "empty", meta);
    }
    await Promise.all(Object.values(contexts).map((c) => c.close()));
  }
  flush(meta);
});
