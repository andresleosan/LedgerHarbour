/**
 * Seeding for the design review and for the foundation gate: one synthetic business set up through the HTTP API
 * of a dev server that runs with in-memory persistence. Moved out of scripts/design-review/capture.pw.ts so the
 * e2e specs and the capture script share it. Nothing here touches app code.
 */
import type { Browser, Page } from "@playwright/test";

import { buildSyntheticTemplate } from "../../fixtures/workbook/synthetic-template";
import { signIn } from "./session";

export const NAV_TIMEOUT = 180_000;
export const L = "locale=en";
const XLSX_TYPE = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

export type Actor = "anon" | "owner" | "fresh" | "invitee" | "admin";
export interface Ids { A: string; empty: string; pending: string; invoiceId: string; salesInvoiceId: string; invitePath: string }

// ---------------------------------------------------------------- seed

export const seedLog: Array<{ step: string; status: string }> = [];
const note = (step: string, status: string) => { seedLog.push({ step, status }); console.log(`[seed] ${step}: ${status}`); };

export async function apiCall(page: Page, step: string, url: string, method: string, data?: unknown, multipart?: Record<string, { name: string; mimeType: string; buffer: Buffer }>): Promise<{ ok: boolean; json: any }> {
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

export async function createBusiness(page: Page, name: string): Promise<string> {
  await page.goto("/onboarding/create-business", { timeout: NAV_TIMEOUT });
  await page.getByLabel("Business name").fill(name);
  const [created] = await Promise.all([
    page.waitForResponse((response) => new URL(response.url()).pathname === "/api/businesses" && response.request().method() === "POST", { timeout: NAV_TIMEOUT }),
    page.getByRole("button", { name: "Submit request" }).click(),
  ]);
  const id = ((await created.json()) as { id?: string }).id;
  if (!id) throw new Error(`no business id for ${name}`);
  return id;
}

export async function approve(admin: Page, businessId: string) {
  await apiCall(admin, `approve ${businessId}`, `/api/platform/businesses/${businessId}/approve`, "POST", { serviceExpiresAt: new Date(Date.now() + 90 * 86400000).toISOString(), reason: "Design review seed" });
}

const PDF = (name: string) => ({ name, mimeType: "application/pdf", buffer: Buffer.from(`%PDF-1.7\n% ${name}\n1 0 obj\n<<>>\nendobj\nstartxref\n0\n%%EOF\n`) });

export async function seed(browser: Browser, states: Record<Actor, string>, suffix: string): Promise<Ids> {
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


export interface ShellSeed {
  ownerState: string;
  adminState: string;
  businessA: { id: string; name: string };
  businessB: { id: string; name: string };
}

/**
 * The smallest world the shell gate needs: an owner with two approved businesses, the first with GST registration
 * and an employer profile on (so GST and Staff pay appear in the navigation), and a platform administrator.
 * Returns the browser storage states of both people.
 */
export async function seedShell(browser: Browser, suffix: string): Promise<ShellSeed> {
  const adminContext = await browser.newContext();
  const admin = await adminContext.newPage();
  await signIn(admin, "platform-admin@example.com");
  const adminState = JSON.stringify(await adminContext.storageState());

  const ownerContext = await browser.newContext();
  const owner = await ownerContext.newPage();
  await signIn(owner, `shell-owner-${suffix}@example.com`);
  const businessA = { id: "", name: `Shell Bakes ${suffix}` };
  const businessB = { id: "", name: `Shell Corner Books ${suffix}` };
  businessA.id = await createBusiness(owner, businessA.name);
  businessB.id = await createBusiness(owner, businessB.name);
  await approve(admin, businessA.id);
  await approve(admin, businessB.id);
  const year = 2026;
  await owner.goto(`/business/${businessA.id}?${L}`, { timeout: NAV_TIMEOUT });
  await apiCall(owner, "profile", `/api/businesses/${businessA.id}/profile`, "PUT", { answers: [
    { key: "legal_form", value: "sole_trader", effectiveFrom: `${year}-01-01` },
    { key: "gst_registered", value: "true", effectiveFrom: `${year}-01-01` },
    { key: "gst_scheme", value: "invoice", effectiveFrom: `${year}-01-01` },
    { key: "gst_frequency", value: "quarterly", effectiveFrom: `${year}-01-01` },
    { key: "employer", value: "true", effectiveFrom: `${year}-01-01` },
  ], identifiers: { gstNumber: "GST 000123", tin: "JY123456C", employerReference: "EMP-4471" } });
  const ownerState = JSON.stringify(await ownerContext.storageState());
  await Promise.all([adminContext.close(), ownerContext.close()]);
  return { ownerState, adminState, businessA, businessB };
}
