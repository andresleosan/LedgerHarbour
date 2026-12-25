/**
 * The cases of the access tests: every route and method, taken from the route files, and a valid request for each one.
 * Used by the tenant-isolation sweep (self-service-tenant-isolation.test.ts) and by the access table (route-access-matrix.test.ts).
 * A test file that uses it installs the two vi.mock blocks of tests/acceptance/harness.ts.
 */
import { randomUUID } from "node:crypto";

import type { AuthIdentity } from "../../src/modules/auth/auth-provider";
import { BUSINESS_ROUTES, ROUTES, callRoute, methodsOf, type HttpMethod } from "../acceptance/harness";
import { pdfForm, statementPdfForm, templateForm, type Ids, type Seeded } from "./self-service-isolation-fixtures";

// ------------------------------------------------------------------------------------------------ the cases

const PREFIX = "businesses/[businessId]/";
export const WRITE_METHODS: HttpMethod[] = ["POST", "PUT", "PATCH", "DELETE"];

export interface Case {
  /** `METHOD pattern`, the pattern without the `businesses/[businessId]/` prefix. */
  key: string;
  method: HttpMethod;
  pattern: string;
  /** The URL area: the first segment after the business. */
  area: string;
  params: string[];
  isWrite: boolean;
  /** `business`: under /api/businesses/[businessId]. `record`: a record route that has no business in its path (documents, invoices). */
  scope: "business" | "record";
}

const paramsOf = (pattern: string) => [...pattern.matchAll(/\[(\w+)\]/g)].map((match) => match[1]);

export async function buildCases(): Promise<Case[]> {
  const cases: Case[] = [];
  for (const route of BUSINESS_ROUTES) {
    const pattern = route.pattern.slice(PREFIX.length);
    for (const method of await methodsOf(route)) {
      cases.push({ key: `${method} ${pattern}`, method, pattern, area: pattern.split("/")[0], params: paramsOf(pattern), isWrite: WRITE_METHODS.includes(method), scope: "business" });
    }
  }
  // The record routes: the businessId is not in the path, so the route finds the record's business itself and must authorise from there.
  for (const route of ROUTES.filter((candidate) => /^(documents|invoices)\/\[/.test(candidate.pattern))) {
    for (const method of await methodsOf(route)) {
      cases.push({ key: `${method} ${route.pattern}`, method, pattern: route.pattern, area: route.pattern.split("/")[0], params: paramsOf(route.pattern), isWrite: WRITE_METHODS.includes(method), scope: "record" });
    }
  }
  return cases;
}

// ------------------------------------------------------------------------------------------------ valid requests

export interface Req { query?: string; body?: unknown; raw?: () => Promise<FormData> | FormData }
export interface Ctx { ids: Ids; drill: string; businessName: string; label: string }
export const YEAR = "from=2026-01-01&to=2026-12-31";

/**
 * A valid request for each case, by `METHOD pattern`. The ids are those of the business the call is built for. A write case
 * without an entry is sent `{}` (nothing for DELETE); a write case where `{}` is refused as invalid MUST have an entry (checked).
 */
export const REQUESTS: Record<string, (c: Ctx) => Req> = {
  // reads that need a query
  "GET activity": () => ({}),
  "GET bank/allocations": ({ ids }) => ({ query: `movementId=${ids.movementId}` }),
  "GET bank/coverage": ({ ids }) => ({ query: `accountId=${ids.cashAccountId}&from=2026-01-01&to=2026-03-31` }),
  "GET bank/owner-money": () => ({ query: YEAR }),
  "GET bank/periods": ({ ids }) => ({ query: `accountId=${ids.accountId}` }),
  "GET bank/suggestions": ({ ids }) => ({ query: `movementId=${ids.movementId}` }),
  "GET filings": () => ({ query: YEAR }),
  "GET filings/handoff": ({ ids }) => ({ query: `yearId=${ids.yearId}` }),
  "GET filings/inputs": ({ ids }) => ({ query: `yearId=${ids.yearId}` }),
  "GET filings/packs/[packId]/download": () => ({ query: "format=csv" }),
  "GET financial-years/[yearId]/annex": () => ({ query: "format=json" }),
  "GET gst/returns": () => ({ query: "from=2026-01-01&to=2026-03-31" }),
  "GET gst/scheme-check": () => ({ query: "scheme=cash&date=2026-07-01" }),
  "GET ledger/entries": () => ({ query: "account=income.sales" }),
  "GET ledger/trial-balance": () => ({ query: YEAR }),
  "GET monthly": () => ({ query: "month=2026-03" }),
  "GET movements": ({ ids }) => ({ query: `yearId=${ids.yearId}` }),
  "GET obligations": () => ({ query: YEAR }),
  "GET payroll/employer-return": () => ({ query: "month=2026-02" }),
  "GET reports/entries": ({ drill }) => ({ query: `drill=${encodeURIComponent(drill)}` }),
  "GET reports/[report]": () => ({ query: YEAR }),
  "GET sales/invoices/quote": () => ({ query: "date=2026-03-20&net=10000" }),
  "GET statement-imports/tray": ({ ids }) => ({ query: `yearId=${ids.yearId}` }),
  "GET join-requests": () => ({}),
  "GET readings": () => ({ query: "ids=unknown" }),

  "GET documents/[documentId]/download": () => ({}),
  "POST documents/[documentId]/type": () => ({ body: { type: "licence" } }),
  "PATCH invoices/[invoiceId]": () => ({ body: { supplier: "Edited Supplier Ltd" } }),
  "PUT invoices/[invoiceId]/lines": () => ({ body: { lines: [{ description: "Goods", net: "10.00" }] } }),
  "PATCH invoices/[invoiceId]/payment": () => ({ body: { status: "unpaid" } }),
  "PATCH invoices/[invoiceId]/review": () => ({ body: { supplier: "Reviewed Supplier Ltd" } }),
  "POST invoices/[invoiceId]/correct": () => ({ body: { seen: "2026-01-01T00:00:00.000Z" } }),
  "POST invoices/[invoiceId]/undo-approval": () => ({ body: { approvedAt: "2026-01-01T00:00:00.000Z" } }),

  // writes
  "POST bank/allocations": ({ ids }) => ({ body: { movementId: ids["movementId@POST bank/allocations"], parts: [{ source: "sales_invoice", itemId: ids.invoiceId, amountPence: 10000 }] } }),
  "POST bank/cash-counts": ({ ids }) => ({ body: { accountId: ids.cashAccountId, date: "2026-03-31", countedPence: 0 } }),
  "POST bank/coverage": ({ ids }) => ({ body: { accountId: ids.cashAccountId, from: "2026-01-01", to: "2026-03-31" } }),
  "POST bank/loans": () => ({ body: { lender: "Second Lender Ltd", principalPence: 50000, drawnOn: "2026-02-01" } }),
  "POST bank/loans/repayments": ({ ids }) => ({ body: { movementId: ids["movementId@POST bank/loans/repayments"], loanId: ids.loanId, capitalPence: 9000, interestPence: 1000 } }),
  "PATCH bank/movements/[movementId]/kind": () => ({ body: { kind: "owner_out" } }),
  "PATCH bank/periods/[periodId]": () => ({ body: { action: "balances", openingPence: 0, closingPence: 0 } }),
  "POST bank/rules": ({ ids }) => ({ body: { descriptionContains: "Council", headingId: ids.headingId } }),
  "PATCH bank/rules/[ruleId]": () => ({ body: { isActive: false } }),
  "POST bank/suggestions": () => ({ body: { confirmations: [] } }),
  "POST categories": () => ({ body: { name: "Second category" } }),
  "PATCH categories": ({ ids }) => ({ body: { categoryId: ids.categoryId, name: "Renamed category" } }),
  "POST contacts/merge": ({ ids }) => ({ body: { fromId: ids["contactId@merge"], intoId: ids.contactId } }),
  "PATCH contacts/[contactId]": () => ({ body: { name: "Renamed Customer Ltd" } }),
  "POST currencies": () => ({ body: { name: "Second currency", symbol: "Y$", decimalCount: 2 } }),
  "PATCH currencies": ({ ids }) => ({ body: { currencyId: ids.currencyId, isActive: false } }),
  "POST documents/check": () => ({ body: { checksums: ["0".repeat(64)] } }),
  "POST documents": () => ({ raw: () => pdfForm(`doc-${randomUUID().slice(0, 8)}`) }),
  "POST statement-readings": () => ({ raw: () => statementPdfForm(`statement-${randomUUID().slice(0, 8)}`) }),
  "POST statement-readings/[readingId]/confirm": ({ ids }) => ({ body: { accountId: ids.accountId } }),
  "POST statement-readings/[readingId]/corrections": () => ({ body: { page: 1, line: 1, field: "description", value: "Corrected line" } }),
  "POST filings/distributions": () => ({ body: { date: "2026-06-01", shareholderName: "A Holder", amountPence: 100 } }),
  "PUT filings/inputs": ({ ids }) => ({ body: { yearId: ids.yearId, key: "trading_details", value: { natureOfBusiness: "Trading" } } }),
  "POST filings/packs": () => ({ body: { kind: "employer_return", periodKey: "2026-04" } }),
  "POST filings/packs/[packId]/filed": () => ({ body: { filedOn: "2026-12-01" } }),
  "POST filings/packs/[packId]/paid": () => ({ body: { paidOn: "2026-12-01" } }),
  "POST financial-years": () => ({ body: { startDate: "2027-01-01", endDate: "2027-12-31" } }),
  "PATCH financial-years/[yearId]": () => ({ body: { startDate: "2026-01-01" } }),
  "POST gst/corrections": () => ({ body: { originalFrom: "2026-01-01", originalTo: "2026-03-31", description: "Second claim", gstEffectPence: 100, box: 7, date: "2026-05-10" } }),
  "PATCH gst/corrections/[adjustmentId]": () => ({ body: { reportedOn: "2026-06-01" } }),
  "PATCH headings/[headingId]": () => ({ body: { displayName: "Renamed heading" } }),
  "POST headings": () => ({ body: { name: "Second heading", locale: "en" } }),
  "POST invoices/[invoiceId]/category": () => ({ body: { locale: "en" } }),
  "POST headings/standard": () => ({ body: { locale: "en" } }),
  "POST invitations": () => ({ body: { email: "another-invitee@example.test", role: "viewer" } }),
  "POST join-requests": () => ({ body: { requestedRole: "administrator" } }),
  "PATCH join-requests": ({ ids }) => ({ body: { joinRequestId: ids.joinRequestId, decision: "rejected" } }),
  "POST ledger/accounts": () => ({ body: { name: "Second account", parentKey: "expense.other" } }),
  "PATCH ledger/accounts/[key]": () => ({ body: { name: "Renamed account" } }),
  "POST ledger/adjustments": () => ({ body: { kind: "move", date: "2026-03-20", fromAccount: "income.sales", toAccount: "income.other", amountPence: 100, explanation: "Move a little" } }),
  "PUT ledger/headings/[headingId]": () => ({ body: { accountKey: "expense.premises" } }),
  "POST ledger/locks": () => ({ body: { from: "2026-01-01", to: "2026-01-31", kind: "month", reason: "Month done" } }),
  "POST ledger/locks/unlock": () => ({ body: { from: "2026-01-01", to: "2026-01-31", reason: "Found a mistake" } }),
  "PATCH lifecycle": ({ businessName }) => ({ body: { action: "deactivate", confirmationName: businessName } }),
  "PATCH members/[membershipId]": () => ({ body: { action: "remove_administrator" } }),
  "POST money-accounts": () => ({ body: { name: "Deposit account", kind: "bank", sheetName: "Deposit Account" } }),
  "PATCH money-accounts/[accountId]": () => ({ body: { name: "Renamed bank" } }),
  "POST movements": ({ ids }) => ({ body: { accountId: ids.accountId, date: "2026-03-20", narrative: "Another till line", headingId: ids.headingId, amount: "5.00" } }),
  "PATCH movements/[movementId]": () => ({ body: { narrative: "Edited narrative" } }),
  "PATCH obligations": () => ({ body: { kind: "employer_return", periodKey: "2026-02", status: "books_incomplete" } }),
  "POST ownership/transfer": ({ ids, businessName }) => ({ body: { targetMembershipId: ids["membershipId@POST ownership/transfer"], confirmationName: businessName, reauthenticatedAt: new Date().toISOString() } }),
  "POST payroll/employees": () => ({ body: { fullName: "Casey New", tin: "TIN-CASEY1", socialSecurityNumber: "SSN-CASEY1", payBasis: "salary", monthlySalary: "2500.00" } }),
  "PATCH payroll/employees/[employeeId]": () => ({ body: { fullName: "Blake Edited", tin: "TIN-BLAKE9", socialSecurityNumber: "SSN-BLAKE9", payBasis: "salary", monthlySalary: "3100.00" } }),
  "POST payroll/imports": ({ label }) => ({ body: { period: "2026-04", runDate: "2026-04-30", csv: `employee,gross,itis,primary,secondary,net\nAlex ${label},3000.00,600.00,150.00,150.00,2250.00\n` } }),
  "POST payroll/runs": ({ ids }) => ({ body: { period: "2026-05", runDate: "2026-05-31", lines: [{ employeeId: ids.employeeId }] } }),
  "PUT profile": () => ({ body: { answers: [{ key: "gst_registered", value: "false", effectiveFrom: "2026-01-01" }] } }),
  "PUT reader-auto-accept": () => ({ body: { mode: "off" } }),
  "PUT reader-privacy": () => ({ body: { mode: "local" } }),
  "POST projects": () => ({ body: { name: "Second project" } }),
  "POST projects/[projectId]/members": ({ ids }) => ({ body: { userId: ids.memberUserId, role: "member" } }),
  "POST sales/invoices": () => ({ body: { customerName: "Another Customer Ltd", issueDate: "2026-03-20", lines: [{ description: "Work", netPence: 10000 }] } }),
  "POST sales/invoices/[invoiceId]/credit-notes": () => ({ body: { date: "2026-03-21", creditPence: 100 } }),
  "POST sales/invoices/[invoiceId]/write-off": () => ({ body: { date: "2026-04-01" } }),
  "POST sales/invoices/[invoiceId]/relief": () => ({ body: { date: "2026-09-01" } }),
  "POST sales/settlements": () => ({ body: { date: "2026-03-22", provider: "Second Pay", grossPence: 1000 } }),
  "POST sales/settlements/import": () => ({ body: { provider: "Import Pay", csv: "date,gross\n2026-03-23,10.00" } }),
  "POST sales/takings": () => ({ body: { date: "2026-03-24", rows: [{ method: "card", grossPence: 1000 }] } }),
  "POST sales/unpaid-confirmation": () => ({ body: { from: "2026-01-01", to: "2026-12-31" } }),
  "POST statement-imports": ({ ids }) => ({ body: { accountId: ids.accountId, csv: "Date,Description,Amount\n2026-04-02,Extra takings,15.00\n" } }),
  "POST statement-imports/preview": ({ ids }) => ({ body: { accountId: ids.accountId, csv: "Date,Description,Amount\n2026-04-03,Preview line,15.00\n" } }),
  "PATCH statement-imports/tray/[movementId]": ({ ids }) => ({ body: { headingId: ids.headingId } }),
  "POST review/confirm": ({ ids }) => ({ body: { lines: [{ movementId: ids.movementId, choice: { kind: "category", headingId: ids.headingId } }] } }),
  "POST review/[movementId]": ({ ids }) => ({ body: { choice: { kind: "category", headingId: ids.headingId } } }),
  "POST review/[movementId]/proposal": () => ({ body: { text: "Paper for the office", locale: "en" } }),
  "PATCH review/rules/[ruleId]": ({ ids, label }) => ({ body: { movementId: ids["movementId@POST review/[movementId]/undo"], text: `Rent ${label}` } }),
  "POST template": () => ({ raw: () => templateForm() }),
  "POST transfers": ({ ids }) => ({ body: { fromAccountId: ids.accountId, toAccountId: ids.cashAccountId, date: "2026-03-25", amount: "5.00", headingId: ids["headingId@PUT ledger/headings/[headingId]"], narrative: "Another float" } }),
  "PATCH transfers/[transferGroupId]": () => ({ body: { narrative: "Edited float" } }),
  "POST year-end/[yearId]": () => ({ body: { action: "stock", closingPence: 1000 } }),
};

/** Writes that stay destructive for the owner, so they run last in the owner's pass (the order is the list's order). */
export const OWNER_LAST: string[] = [
  "POST template", "PATCH financial-years/[yearId]", "POST ledger/locks", "POST ledger/locks/unlock", "POST year-end/[yearId]",
  "DELETE invitations/[invitationId]", "DELETE invited-members/[membershipId]", "PATCH members/[membershipId]",
  "PATCH lifecycle", "POST ownership/transfer", "POST invoices/[invoiceId]/void", "DELETE documents/[documentId]",
];

// ------------------------------------------------------------------------------------------------ running the cases

export interface Outcome { status: number; text: string }
const NON_ID_PARAMS = new Set(["figureKey", "report", "key"]);
export const NON_ID_KEYS = new Set(["figureKey", "report", "key"]);
export const GHOST = () => randomUUID();

export function requestOf(c: Case, seeded: Seeded): Req {
  const make = REQUESTS[c.key];
  const ctx: Ctx = { ids: seeded.ids, drill: seeded.drill, businessName: seeded.businessName, label: seeded.label };
  if (make) return make(ctx);
  return c.isWrite && c.method !== "DELETE" ? { body: {} } : {};
}

export function pathOf(c: Case, businessId: string, ids: Ids): { path: string; missing: string[] } {
  const missing: string[] = [];
  const path = c.pattern.replace(/\[(\w+)\]/g, (_whole, name: string) => {
    const id = ids[`${name}@${c.key}`] ?? (c.scope === "record" ? ids[`${name}:record@${c.key}`] ?? ids[`${name}:record`] : undefined) ?? ids[name];
    if (id === undefined) { missing.push(name); return `missing-${name}`; }
    return id;
  });
  return { path: c.scope === "business" ? `/api/businesses/${businessId}/${path}` : `/api/${path}`, missing };
}

export async function run(c: Case, idSource: Seeded, businessId: string, as: AuthIdentity | null): Promise<Outcome> {
  const req = requestOf(c, idSource);
  const { path } = pathOf(c, businessId, idSource.ids);
  const url = req.query ? `${path}?${req.query}` : path;
  const raw = req.raw ? await req.raw() : undefined;
  const result = await callRoute(c.method, url, req.body, { as, ...(raw ? { raw } : {}) });
  return { status: result.status, text: result.text };
}

export const idsReferenced = (c: Case, seeded: Seeded): boolean => {
  if (c.params.some((name) => !NON_ID_PARAMS.has(name))) return true;
  const req = requestOf(c, seeded);
  const text = JSON.stringify({ q: req.query, b: req.body });
  return Object.values(seeded.ids).some((id) => id.length > 10 && text.includes(id));
};
