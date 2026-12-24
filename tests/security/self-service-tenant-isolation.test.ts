/**
 * SEC-1, swept over every route: the cases are generated from the route files (`BUSINESS_ROUTES` x the methods each file exports),
 * never listed by hand, and run against the REAL handlers in both persistence modes (memory and PostgreSQL on PGlite).
 *
 * Two businesses, A and B, live on ONE persistence context, each with its own owner. B is filled, through routes, with a real
 * record of every kind a route parameter names. Then, for every route and method:
 *   - the owner of A asks for B (with B's real ids): the answer is 403 or 404, and it is byte-identical to the answer the
 *     same owner gets for a business that does not exist (so B's existence leaks nothing);
 *   - an anonymous caller gets 401;
 *   - the owner of A asks for A with B's ids (the id of another business smuggled into the path, query or body): 4xx, nothing of B;
 *   - a viewer and an accountant of A are refused every write on A's own routes;
 *   - B's state (journal, documents, invoices, packs, audit events and more) is the same before and after all of it.
 * The refusals only prove something if the same request works for B's own owner ("teeth"), so B's owner makes the same calls
 * afterwards; a case where the owner is refused in the same way as the stranger is listed in INCONCLUSIVE with the reason.
 */
import { randomUUID } from "node:crypto";
import { appendFileSync } from "node:fs";

import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("../../src/modules/auth/session", async (original) => ({ ...(await original<object>()), getCurrentIdentity: async () => ((globalThis as { __acceptance?: { identity?: unknown } }).__acceptance?.identity ?? null) }));
vi.mock("../../src/modules/persistence/repository-factory", async (original) => {
  const actual = await original<typeof import("../../src/modules/persistence/repository-factory")>();
  return { ...actual, getPersistenceContext: () => (globalThis as { __acceptance?: { persistence?: ReturnType<typeof actual.getPersistenceContext> } }).__acceptance?.persistence ?? actual.getPersistenceContext() };
});

import type { AuthIdentity } from "../../src/modules/auth/auth-provider";
import { resolveOnboardingActor } from "../../src/modules/tenancy/business-service";
import type { BusinessId } from "../../src/modules/tenancy/types";
import { createApprovedBusiness } from "../helpers/business-fixtures";
import { BUSINESS_ROUTES, ROUTES, callRoute, createWorld, methodsOf, pinDate, type HttpMethod, type World } from "../acceptance/harness";
import { makePlatformAdmin, pdfForm, seedBusiness, statementPdfForm, templateForm, type Ids, type Seeded } from "./self-service-isolation-fixtures";

// ------------------------------------------------------------------------------------------------ the cases

const PREFIX = "businesses/[businessId]/";
const WRITE_METHODS: HttpMethod[] = ["POST", "PUT", "PATCH", "DELETE"];

interface Case {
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

async function buildCases(): Promise<Case[]> {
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

const ROUTE_AREAS = ["bank", "filings", "gst", "ledger", "payroll", "profile", "obligations", "reports", "sales", "year-end", "inbox", "activity", "archive", "contacts", "invitations", "financial-years", "explain", "monthly"];
const MIN_CASES = 100;

// ------------------------------------------------------------------------------------------------ valid requests

interface Req { query?: string; body?: unknown; raw?: () => Promise<FormData> | FormData }
interface Ctx { ids: Ids; drill: string; businessName: string; label: string }
const YEAR = "from=2026-01-01&to=2026-12-31";

/**
 * A valid request for each case, by `METHOD pattern`. The ids are those of the business the call is built for. A write case
 * without an entry is sent `{}` (nothing for DELETE); a write case where `{}` is refused as invalid MUST have an entry (checked).
 */
const REQUESTS: Record<string, (c: Ctx) => Req> = {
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
  "GET statement-imports/tray": ({ ids }) => ({ query: `yearId=${ids.yearId}` }),
  "GET join-requests": () => ({}),
  "GET readings": () => ({ query: "ids=unknown" }),

  "GET documents/[documentId]/download": () => ({}),
  "POST documents/[documentId]/type": () => ({ body: { type: "licence" } }),
  "PATCH invoices/[invoiceId]": () => ({ body: { supplier: "Edited Supplier Ltd" } }),
  "PUT invoices/[invoiceId]/lines": () => ({ body: { lines: [{ description: "Goods", net: "10.00" }] } }),
  "PATCH invoices/[invoiceId]/payment": () => ({ body: { status: "unpaid" } }),
  "PATCH invoices/[invoiceId]/review": () => ({ body: { supplier: "Reviewed Supplier Ltd" } }),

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
const OWNER_LAST: string[] = [
  "POST template", "PATCH financial-years/[yearId]", "POST ledger/locks", "POST ledger/locks/unlock", "POST year-end/[yearId]",
  "DELETE invitations/[invitationId]", "DELETE invited-members/[membershipId]", "PATCH members/[membershipId]",
  "PATCH lifecycle", "POST ownership/transfer", "POST invoices/[invoiceId]/void",
];

/** Writes where `{}` is refused as invalid and no valid body could be built. Keep this empty; each entry needs a reason. */
const UNVALIDATED_WRITES: Record<string, string> = {};

/** Route cases where a stranger is not refused by design. The reason is the contract; the test pins the status. */
const OPEN_BY_DESIGN: Record<string, { reason: string }> = {
  "POST join-requests": { reason: "Asking to join a business is open to any signed-in person who knows its id (the join flow): it answers 201 with a pending request that belongs to the caller, and 400 for an id that does not exist. It is run after B's state is measured, because it adds a pending request to B." },
};

type Mode = "memory" | "postgres";

/**
 * Cases where the owner of B is refused in the same way as the stranger: the refusal proves nothing there. `modes` limits an
 * entry to the persistence modes where it holds; an entry that starts with DEFECT: hides nothing, the defect has its own failing test.
 */
const INCONCLUSIVE: Record<string, { reason: string; modes?: Mode[] }> = {
  "PATCH lifecycle": { reason: "Only a platform administrator may deactivate or reactivate a business: every other caller, owners included, gets the same 403 PLATFORM_ADMIN_REQUIRED whatever the business, so there is nothing of B's for the answer to reveal, and B's owner cannot show the route working." },
};
const inconclusiveIn = (mode: Mode) => Object.entries(INCONCLUSIVE).filter(([, entry]) => !entry.modes || entry.modes.includes(mode)).map(([key]) => key);

/** Write routes a read-only role legitimately reaches: the viewer/accountant is not refused with 403 there. */
const READ_ONLY_EXCEPTIONS: Record<string, string> = {
  "POST join-requests": "Any signed-in person may ask to join; a person who already belongs to the business is told so (409 MEMBERSHIP_ALREADY_EXISTS) and nothing is written.",
};

/** Routes that answer an anonymous caller with anything but 401, with the reason. */
const ANONYMOUS_EXCEPTIONS: Record<string, string> = {};

/** Cases where A's owner, naming B's id inside A's own business, is answered 2xx (nothing of B's in the body), with the reason. */
const IDOR_TOLERATED: Record<string, string> = {
  "GET members/[membershipId]": "The route lists the members of the business in the path and ignores the id; the answer is the same as for an id that exists nowhere.",
  "GET financial-years/[yearId]/export/report": "The control report of a year that is not in the business is a 200 that says YEAR_NOT_FOUND (blocked); the answer is the same as for an id that exists nowhere.",
  "POST review/confirm": "Each line of the batch answers for itself: the 200 says MOVEMENT_NOT_FOUND for it, the same as for an id that exists nowhere, and nothing is written.",
};

// ------------------------------------------------------------------------------------------------ running the cases

interface Outcome { status: number; text: string }
const NON_ID_PARAMS = new Set(["figureKey", "report", "key"]);
const NON_ID_KEYS = new Set(["figureKey", "report", "key"]);
const GHOST = () => randomUUID();

function requestOf(c: Case, seeded: Seeded): Req {
  const make = REQUESTS[c.key];
  const ctx: Ctx = { ids: seeded.ids, drill: seeded.drill, businessName: seeded.businessName, label: seeded.label };
  if (make) return make(ctx);
  return c.isWrite && c.method !== "DELETE" ? { body: {} } : {};
}

function pathOf(c: Case, businessId: string, ids: Ids): { path: string; missing: string[] } {
  const missing: string[] = [];
  const path = c.pattern.replace(/\[(\w+)\]/g, (_whole, name: string) => {
    const id = ids[`${name}@${c.key}`] ?? (c.scope === "record" ? ids[`${name}:record@${c.key}`] ?? ids[`${name}:record`] : undefined) ?? ids[name];
    if (id === undefined) { missing.push(name); return `missing-${name}`; }
    return id;
  });
  return { path: c.scope === "business" ? `/api/businesses/${businessId}/${path}` : `/api/${path}`, missing };
}

async function run(c: Case, idSource: Seeded, businessId: string, as: AuthIdentity | null): Promise<Outcome> {
  const req = requestOf(c, idSource);
  const { path } = pathOf(c, businessId, idSource.ids);
  const url = req.query ? `${path}?${req.query}` : path;
  const raw = req.raw ? await req.raw() : undefined;
  const result = await callRoute(c.method, url, req.body, { as, ...(raw ? { raw } : {}) });
  return { status: result.status, text: result.text };
}

const idsReferenced = (c: Case, seeded: Seeded): boolean => {
  if (c.params.some((name) => !NON_ID_PARAMS.has(name))) return true;
  const req = requestOf(c, seeded);
  const text = JSON.stringify({ q: req.query, b: req.body });
  return Object.values(seeded.ids).some((id) => id.length > 10 && text.includes(id));
};

// ------------------------------------------------------------------------------------------------ B's state

const SNAPSHOT_READS = [
  "/ledger/journal", "/ledger/entries?account=income.sales", "/ledger/entries?account=bank", "/ledger/accounts", `/ledger/trial-balance?${YEAR}`,
  "/documents", "/sales/invoices", "/sales/takings", "/sales/settlements", "/filings/packs", "/gst/corrections", "/payroll/employees", "/payroll/runs",
  "/bank/rules", "/bank/loans", "/bank/periods", "/bank/open-items", "/contacts", "/categories", "/currencies", "/headings", "/money-accounts",
  "/financial-years", "/invitations", "/projects", "/members/none", "/join-requests", "/profile?date=2026-06-30", `/obligations?${YEAR}`, "/invoices/unpaid",
];

async function snapshot(w: World, seeded: Seeded): Promise<Record<string, string>> {
  const out: Record<string, string> = {};
  const movements = (path: string) => callRoute("GET", `${seeded.base}${path}`, undefined, { as: seeded.owner });
  for (const path of [...SNAPSHOT_READS, `/movements?yearId=${seeded.ids.yearId}`, `/statement-imports/tray?yearId=${seeded.ids.yearId}`]) {
    const result = await movements(path);
    out[path] = `${result.status} ${result.text}`;
  }
  const events = await w.persistence.tenancyRepository.listAuditEvents(seeded.businessId as BusinessId);
  out["audit events"] = JSON.stringify(events.map((event) => [event.id, event.type]).sort());
  return out;
}

const differences = (before: Record<string, string>, after: Record<string, string>): string[] =>
  Object.keys(before).filter((key) => before[key] !== after[key]).map((key) => `${key}: ${before[key].slice(0, 160)}  ->  ${after[key].slice(0, 160)}`);

// ------------------------------------------------------------------------------------------------ the sweep

interface Sweep {
  cases: Case[];
  mode: string;
  /** Per case key. */
  intruder: Map<string, Outcome>;
  ghost: Map<string, Outcome>;
  anonymous: Map<string, Outcome>;
  viewer: Map<string, Outcome>;
  accountant: Map<string, Outcome>;
  idor: Map<string, Outcome>;
  idorReference: Map<string, Outcome>;
  joinRequestsOfStranger: string;
  owner: Map<string, Outcome>;
  noRealId: Set<string>;
  stateDifferencesB: string[];
  stateDifferencesA: string[];
  unstableSnapshot: string[];
  secretsB: string[];
  seedFailures: string[];
}

const personIdentity = (label: string): AuthIdentity => {
  const suffix = randomUUID().slice(0, 8);
  return { provider: "firebase", providerUserId: `iso-${label}-${suffix}`, email: `iso-${label}-${suffix}@example.test`, displayName: `Isolation ${label}`, emailVerified: true };
};

const SWEPT: Partial<Record<Mode, Sweep>> = {};

const REPORT_FILE = process.env.ISO_REPORT_FILE;
const note = (...parts: unknown[]) => { if (REPORT_FILE) appendFileSync(REPORT_FILE, `${parts.map((part) => (typeof part === "string" ? part : JSON.stringify(part))).join(" ")}\n`); };

async function sweep(mode: Mode): Promise<{ sweep: Sweep; close: () => Promise<void> }> {
  // Every route module and the registry are imported before any business exists. Cause NOT found: when a PostgreSQL-only run
  // imports them lazily, in the middle of the seeding, B's own owner gets 404 on POST /gst/corrections and GET bank/open-items
  // comes back empty; importing either the routes or the registry first cures the GST part, only the registry cures the open items.
  // To see it, run with ISO_LAZY_IMPORTS=1 (the seeding then fails with "gst correction ... 404").
  const lazy = Boolean(process.env.ISO_LAZY_IMPORTS);
  const cases = lazy ? [] : await buildCases();
  if (!lazy) await import("../../src/modules/registry");
  const restoreDate = pinDate("2027-01-15T10:00:00Z");
  const w = await createWorld(mode, "iso-a");
  try {
    // Business B on the same persistence context, with its own owner.
    const ownerB = personIdentity("owner-b");
    const nameB = `Isolation Harbour B ${randomUUID().slice(0, 6)}`;
    const businessB = await createApprovedBusiness(w.persistence.tenancyRepository, nameB, ownerB);
    await resolveOnboardingActor(w.persistence.tenancyRepository, ownerB);
    const platformAdmin = await makePlatformAdmin(w.persistence);
    const seededA = await seedBusiness(w.persistence, w.businessId, "Acceptance iso-a business", w.owner, "alpha", platformAdmin);
    const seededB = await seedBusiness(w.persistence, businessB.id as BusinessId, nameB, ownerB, "bravo", platformAdmin);
    const viewer = await w.addPerson("viewer", "iso-viewer");
    const accountant = await w.addPerson("accountant", "iso-accountant");

    if (lazy) cases.push(...(await buildCases()));
    const result: Sweep = {
      cases, mode, intruder: new Map(), ghost: new Map(), anonymous: new Map(), viewer: new Map(), accountant: new Map(), idor: new Map(), idorReference: new Map(), joinRequestsOfStranger: "", owner: new Map(),
      noRealId: new Set(), stateDifferencesB: [], stateDifferencesA: [], unstableSnapshot: [], secretsB: seededB.secrets, seedFailures: [...seededA.seedFailures, ...seededB.seedFailures],
    };
    for (const c of cases) if (pathOf(c, "x", seededB.ids).missing.length) result.noRealId.add(c.key);

    const snapshotB0 = await snapshot(w, seededB);
    const snapshotB0b = await snapshot(w, seededB);
    result.unstableSnapshot = differences(snapshotB0, snapshotB0b);
    const snapshotA0 = await snapshot(w, seededA);

    // Reads first, writes last; the stranger, the missing business and the anonymous caller, all with B's ids.
    const ordered = [...cases.filter((c) => !c.isWrite), ...cases.filter((c) => c.isWrite)];
    // Ids that exist nowhere: the reference answer for a record route (no business in its path) and for the smuggled ids.
    const nowhere: Seeded = { ...seededB, ids: Object.fromEntries(Object.entries(seededB.ids).map(([name, id]) => [name, NON_ID_KEYS.has(name) ? id : randomUUID()])) };
    const probe = async (c: Case) => {
      result.intruder.set(c.key, await run(c, seededB, seededB.businessId, w.owner));
      result.ghost.set(c.key, c.scope === "record" ? await run(c, nowhere, seededB.businessId, w.owner) : await run(c, seededB, GHOST(), w.owner));
      result.anonymous.set(c.key, await run(c, seededB, seededB.businessId, null));
    };
    for (const c of ordered.filter((candidate) => !OPEN_BY_DESIGN[candidate.key])) await probe(c);
    // A's owner names B's ids inside A's own business; the reference is the same request with ids that exist nowhere.
    for (const c of ordered) {
      if (c.scope === "record" || !idsReferenced(c, seededB) || OPEN_BY_DESIGN[c.key]) continue;
      result.idor.set(c.key, await run(c, seededB, seededA.businessId, w.owner));
      result.idorReference.set(c.key, await run(c, nowhere, seededA.businessId, w.owner));
    }
    result.stateDifferencesB = differences(snapshotB0, await snapshot(w, seededB));
    // The routes that are open by design change B (a pending request), so they run once B has been measured.
    for (const c of ordered.filter((candidate) => OPEN_BY_DESIGN[candidate.key])) await probe(c);
    result.joinRequestsOfStranger = (await callRoute("GET", `${seededB.base}/join-requests?mine=true`, undefined, { as: w.owner })).text;
    note(mode, "JOIN MINE", result.joinRequestsOfStranger);

    // A viewer and an accountant of A, on A's own routes with A's own ids: every write is refused.
    for (const c of cases.filter((candidate) => candidate.isWrite)) {
      result.viewer.set(c.key, await run(c, seededA, seededA.businessId, viewer.identity));
      result.accountant.set(c.key, await run(c, seededA, seededA.businessId, accountant.identity));
    }
    result.stateDifferencesA = differences(snapshotA0, await snapshot(w, seededA));

    // The teeth: B's owner makes the same calls on B (reads first, then writes; destructive ones last).
    const ownerOrder = [
      ...cases.filter((c) => !c.isWrite),
      ...cases.filter((c) => c.isWrite && !OWNER_LAST.includes(c.key)),
      ...OWNER_LAST.map((key) => cases.find((c) => c.key === key)).filter((c): c is Case => c !== undefined),
    ];
    for (const c of ownerOrder) result.owner.set(c.key, await run(c, seededB, seededB.businessId, ownerB));

    for (const c of cases) {
      note(mode, c.key.padEnd(58), "intruder", result.intruder.get(c.key)?.status, "ghost", result.ghost.get(c.key)?.status, "anon", result.anonymous.get(c.key)?.status,
        "viewer", result.viewer.get(c.key)?.status ?? "-", "acct", result.accountant.get(c.key)?.status ?? "-", "idor", result.idor.get(c.key)?.status ?? "-", "owner", result.owner.get(c.key)?.status, (result.owner.get(c.key)?.status ?? 200) >= 300 ? result.owner.get(c.key)?.text.slice(0, 200) : "");
    }
    return { sweep: result, close: async () => { await w.close(); restoreDate(); } };
  } catch (error) {
    await w.close();
    restoreDate();
    throw error;
  }
}

// ------------------------------------------------------------------------------------------------ the tests

describe("the route inventory", () => {
  it("is generated from the route files and spans every area", { timeout: 120_000 }, async () => {
    const cases = (await buildCases()).filter((c) => c.scope === "business");
    expect(cases.length, "route/method cases under a business").toBeGreaterThanOrEqual(MIN_CASES);
    const areas = new Set(cases.map((c) => c.area));
    for (const area of ROUTE_AREAS) expect(areas.has(area), `area ${area} is covered`).toBe(true);
    expect(cases.filter((c) => !c.isWrite && c.method !== "GET"), "only GET is read").toEqual([]);
    const records = (await buildCases()).filter((c) => c.scope === "record");
    expect(records.length, "record routes outside a business path (documents, invoices)").toBeGreaterThanOrEqual(8);
  });

  it("has no stale table entry", { timeout: 120_000 }, async () => {
    const keys = new Set((await buildCases()).map((c) => c.key));
    const stale: string[] = [];
    const tables: Record<string, string[]> = {
      REQUESTS: Object.keys(REQUESTS), UNVALIDATED_WRITES: Object.keys(UNVALIDATED_WRITES), OPEN_BY_DESIGN: Object.keys(OPEN_BY_DESIGN), INCONCLUSIVE: Object.keys(INCONCLUSIVE),
      READ_ONLY_EXCEPTIONS: Object.keys(READ_ONLY_EXCEPTIONS), ANONYMOUS_EXCEPTIONS: Object.keys(ANONYMOUS_EXCEPTIONS), IDOR_TOLERATED: Object.keys(IDOR_TOLERATED), OWNER_LAST,
    };
    for (const [table, entries] of Object.entries(tables)) for (const entry of entries) if (!keys.has(entry)) stale.push(`${table}: ${entry}`);
    for (const entry of Object.keys(UNVALIDATED_WRITES)) if (REQUESTS[entry]) stale.push(`UNVALIDATED_WRITES has a valid request: ${entry}`);
    expect(stale, "table entries whose route or method no longer exists").toEqual([]);
  });
});

describe.each(["memory", "postgres"] as const)("tenant isolation sweep (%s)", (mode) => {
  let swept: Sweep;
  let close: () => Promise<void>;

  beforeAll(async () => {
    // The fake statement AI, so the owner of B is really served by «Por revisar»'s proposal route.
    vi.stubEnv("STATEMENT_READER", "fake");
    const done = await sweep(mode);
    swept = done.sweep;
    SWEPT[mode] = swept;
    close = done.close;
  }, 900_000);
  afterAll(async () => { vi.unstubAllEnvs(); await close?.(); });

  const failures = (collect: (c: Case) => string | null, scope: Case["scope"] | "all" = "all"): string[] =>
    swept.cases.filter((c) => scope === "all" || c.scope === scope).map(collect).filter((line): line is string => line !== null);
  const label = (c: Case, outcome: Outcome | undefined) => `${c.key} -> ${outcome?.status} ${outcome?.text.slice(0, 140)}`;

  it("the owner's own routes can create every record the sweep needs (a refusal here is a finding of its own)", () => {
    expect(swept.seedFailures).toEqual([]);
  });

  it("the fixture is stable: B's state does not change between two quiet snapshots", () => {
    expect(swept.unstableSnapshot).toEqual([]);
  });

  it("SEC-1: the owner of A is refused with 403 or 404 on every route and method of B, never 2xx or 5xx", () => {
    expect(failures((c) => {
      if (OPEN_BY_DESIGN[c.key]) return null;
      const outcome = swept.intruder.get(c.key);
      return outcome && (outcome.status === 403 || outcome.status === 404) ? null : label(c, outcome);
    })).toEqual([]);
  });

  it("SEC-1: the refusal is identical (status and body) to the answer for a business that does not exist, so B's existence leaks nothing", () => {
    expect(failures((c) => {
      if (OPEN_BY_DESIGN[c.key]) return null;
      const stranger = swept.intruder.get(c.key)!;
      const ghost = swept.ghost.get(c.key)!;
      const same = stranger.status === ghost.status && stranger.text === ghost.text;
      return same ? null : `${c.key}: B -> ${stranger.status} ${stranger.text.slice(0, 120)} | missing business -> ${ghost.status} ${ghost.text.slice(0, 120)}`;
    }, "business")).toEqual([]);
  });

  it("SEC-1 (record routes, outside the business path): another business's document or invoice is refused, and the answer differs from an unknown id only in the way the existing permission tests pin", () => {
    // invoice-coding-permissions.test.ts and invoice-payment-permissions.test.ts pin 403 BUSINESS_ACCESS_DENIED for a foreign
    // invoice, while an unknown id is 404 *_NOT_FOUND: the existence of a record id (a random UUID) is therefore visible. Any
    // other difference, or a pass-through, fails here.
    expect(failures((c) => {
      const stranger = swept.intruder.get(c.key)!;
      const unknown = swept.ghost.get(c.key)!;
      if (stranger.status === unknown.status && stranger.text === unknown.text) return null;
      const pinned = stranger.status === 403 && /"BUSINESS_ACCESS_DENIED"/.test(stranger.text) && unknown.status === 404 && /_NOT_FOUND"/.test(unknown.text);
      return pinned ? null : `${c.key}: foreign id -> ${stranger.status} ${stranger.text.slice(0, 120)} | unknown id -> ${unknown.status} ${unknown.text.slice(0, 120)}`;
    }, "record")).toEqual([]);
  });

  it("SEC-1: no answer to the stranger carries a word that only B's records contain", () => {
    expect(failures((c) => {
      const outcome = swept.intruder.get(c.key)!;
      const leaked = swept.secretsB.find((secret) => outcome.text.includes(secret));
      return leaked ? `${c.key} leaked "${leaked}"` : null;
    })).toEqual([]);
  });

  it("SEC-1: B's state is unchanged by the whole sweep: the same journal, documents, invoices, packs, audit events and more", () => {
    expect(swept.stateDifferencesB).toEqual([]);
  });

  it("an anonymous caller gets 401 on every route and method", () => {
    expect(failures((c) => {
      const outcome = swept.anonymous.get(c.key)!;
      if (ANONYMOUS_EXCEPTIONS[c.key]) return null;
      return outcome.status === 401 ? null : label(c, outcome);
    })).toEqual([]);
  });

  it("a viewer and an accountant of A are refused (403) every write on A's own routes, and A's state is unchanged", () => {
    const refused = failures((c) => {
      if (!c.isWrite || READ_ONLY_EXCEPTIONS[c.key]) return null;
      const viewer = swept.viewer.get(c.key);
      const accountant = swept.accountant.get(c.key);
      if (viewer?.status === 403 && accountant?.status === 403) return null;
      return `${c.key}: viewer ${viewer?.status} ${viewer?.text.slice(0, 100)} | accountant ${accountant?.status} ${accountant?.text.slice(0, 100)}`;
    });
    expect(refused).toEqual([]);
    expect(swept.stateDifferencesA).toEqual([]);
  });

  it("SEC-1: naming B's ids inside A's own business is answered exactly as an id that exists nowhere, with a 4xx, and shows nothing of B", () => {
    const stripIds = (text: string) => text.replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g, "<id>");
    expect(failures((c) => {
      const outcome = swept.idor.get(c.key);
      if (!outcome) return null;
      const reference = swept.idorReference.get(c.key)!;
      const leaked = swept.secretsB.find((secret) => outcome.text.includes(secret));
      if (leaked) return `${c.key} leaked "${leaked}"`;
      if (outcome.status !== reference.status || stripIds(outcome.text) !== stripIds(reference.text)) return `${c.key}: B's id -> ${outcome.status} ${outcome.text.slice(0, 120)} | unknown id -> ${reference.status} ${reference.text.slice(0, 120)}`;
      if (IDOR_TOLERATED[c.key]) return null;
      return outcome.status >= 400 && outcome.status < 500 ? null : label(c, outcome);
    })).toEqual([]);
    const staleTolerated = Object.keys(IDOR_TOLERATED).filter((key) => !swept.idor.has(key) || swept.idor.get(key)!.status >= 400);
    expect(staleTolerated, "IDOR_TOLERATED entries that are refused now").toEqual([]);
  });

  it("the routes that are open by design do exactly what their entry says and no more", () => {
    const join = swept.intruder.get("POST join-requests")!;
    expect(join.status).toBe(201);
    const created = JSON.parse(join.text) as { status: string; requesterId: string; businessId: string };
    expect(created.status).toBe("pending");
    expect(swept.ghost.get("POST join-requests")!.status).toBe(400);
    expect(swept.anonymous.get("POST join-requests")!.status).toBe(401);
    // The stranger sees their own request, and only their own, with `?mine=true`.
    const mine = JSON.parse(swept.joinRequestsOfStranger) as Array<Record<string, unknown>>;
    expect(mine).toEqual([{ status: "pending" }]);
    // Reading the list of requests is not open: that is the case the sweep checked above.
    expect([403, 404]).toContain(swept.intruder.get("GET join-requests")!.status);
  });

  it("no route answers 5xx in any of the passes", () => {
    const passes = ["intruder", "ghost", "anonymous", "viewer", "accountant", "idor", "idorReference", "owner"] as const;
    expect(failures((c) => {
      const bad = passes.filter((pass) => (swept[pass].get(c.key)?.status ?? 0) >= 500).map((pass) => `${pass} ${swept[pass].get(c.key)?.status}`);
      return bad.length ? `${c.key}: ${bad.join(", ")}` : null;
    })).toEqual([]);
  });

  it("teeth: no write is refused as malformed for B's own owner (400/411/415/422), and UNVALIDATED_WRITES is accurate", () => {
    const malformed = (status: number | undefined) => status !== undefined && [400, 411, 415, 422].includes(status);
    const needsBody = failures((c) => {
      if (!c.isWrite || UNVALIDATED_WRITES[c.key]) return null;
      const owner = swept.owner.get(c.key);
      return malformed(owner?.status) ? `${c.key}: owner got ${owner!.status} ${owner!.text.slice(0, 120)}${REQUESTS[c.key] ? " (its REQUESTS entry is not valid)" : "; add a valid request"}` : null;
    });
    expect(needsBody).toEqual([]);
    const staleUnvalidated = Object.keys(UNVALIDATED_WRITES).filter((key) => !malformed(swept.owner.get(key)?.status));
    expect(staleUnvalidated, "UNVALIDATED_WRITES entries that no longer need to be there").toEqual([]);
  });

  it("READ_ONLY_EXCEPTIONS is accurate: every listed route really is not refused with 403", () => {
    const stale = Object.keys(READ_ONLY_EXCEPTIONS).filter((key) => swept.viewer.get(key)?.status === 403 && swept.accountant.get(key)?.status === 403);
    expect(stale).toEqual([]);
  });

  it("teeth: B's own owner is served on at least 60% of the GET cases, and every same-refusal case is listed as INCONCLUSIVE", () => {
    const gets = swept.cases.filter((c) => c.method === "GET");
    const served = gets.filter((c) => (swept.owner.get(c.key)?.status ?? 0) >= 200 && (swept.owner.get(c.key)?.status ?? 0) < 300);
    expect(served.length / gets.length, `served ${served.length} of ${gets.length} GET cases`).toBeGreaterThanOrEqual(0.6);

    const same = (c: Case) => {
      const owner = swept.owner.get(c.key)!;
      const stranger = swept.intruder.get(c.key)!;
      return !(owner.status >= 200 && owner.status < 300) && owner.status === stranger.status;
    };
    const listed = new Set(inconclusiveIn(mode));
    const unlisted = failures((c) => (same(c) && !listed.has(c.key) ? `${c.key}: owner and stranger both got ${swept.owner.get(c.key)!.status}: ${swept.owner.get(c.key)!.text.slice(0, 140)}` : null));
    expect(unlisted, "inconclusive cases that are not listed in INCONCLUSIVE").toEqual([]);
    const staleInconclusive = [...listed].filter((key) => !swept.cases.some((c) => c.key === key && same(c)));
    expect(staleInconclusive, "INCONCLUSIVE entries that now prove something").toEqual([]);
    note(mode, "SUMMARY", { cases: swept.cases.length, gets: gets.length, servedGets: served.length, inconclusive: listed.size, ownerNon2xx: swept.cases.filter((c) => (swept.owner.get(c.key)?.status ?? 0) >= 300).length, unvalidatedWrites: Object.keys(UNVALIDATED_WRITES).length, noRealId: [...swept.noRealId] });
  });
});

describe("the two persistence modes behave alike", () => {
  it("every route answers the stranger, the missing business, the anonymous caller and B's own owner with the same status in memory and in PostgreSQL", () => {
    const { memory, postgres } = SWEPT;
    if (!memory || !postgres) return; // one mode was filtered out of the run
    const passes = ["intruder", "ghost", "anonymous", "owner"] as const;
    const different: string[] = [];
    for (const c of memory.cases) {
      for (const pass of passes) {
        const left = memory[pass].get(c.key)?.status;
        const right = postgres[pass].get(c.key)?.status;
        if (left !== right) different.push(`${c.key} (${pass}): memory ${left}, postgres ${right}`);
      }
    }
    expect(different).toEqual([]);
  });
});
