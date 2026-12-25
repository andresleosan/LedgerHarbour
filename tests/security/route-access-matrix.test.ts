/**
 * Who may use every route of the application. `ACCESS` is the table: each `METHOD route` of `src/app/api` stands in exactly one
 * line of it, and the first test fails when a route is added, removed or renamed without saying here who may use it. The other
 * tests make the calls, with the real handlers and real records, and compare the answers with the table.
 *
 * To add a route: put its key under the rule that it enforces. If it needs a body or a query to get past its validation, add a
 * valid request to `REQUESTS` (route-cases.ts). What a stranger learns from each answer, and that the owner is really served,
 * is the tenant-isolation sweep's part (self-service-tenant-isolation.test.ts), in both persistence modes.
 */
import { randomUUID } from "node:crypto";

import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("../../src/modules/auth/session", async (original) => ({ ...(await original<object>()), getCurrentIdentity: async () => ((globalThis as { __acceptance?: { identity?: unknown } }).__acceptance?.identity ?? null) }));
vi.mock("../../src/modules/persistence/repository-factory", async (original) => {
  const actual = await original<typeof import("../../src/modules/persistence/repository-factory")>();
  return { ...actual, getPersistenceContext: () => (globalThis as { __acceptance?: { persistence?: ReturnType<typeof actual.getPersistenceContext> } }).__acceptance?.persistence ?? actual.getPersistenceContext() };
});

import type { AuthIdentity } from "../../src/modules/auth/auth-provider";
import type { BusinessId } from "../../src/modules/tenancy/types";
import { ROUTES, callRoute, createWorld, methodsOf, pinDate, type HttpMethod, type World } from "../acceptance/harness";
import { OWNER_LAST, buildCases, run, type Case, type Outcome } from "./route-cases";
import { makePlatformAdmin, seedBusiness, type Seeded } from "./self-service-isolation-fixtures";

// ------------------------------------------------------------------------------------------------ the table

type Rule =
  | "read" // every active member
  | "edit" // whoever keeps the books: owner, general administrator, administrator
  | "people" // owner and general administrator
  | "owner" // only the owner
  | "journal" // the raw journal: the owner and the accountant
  | "nobody" // refused to every role of the business; only the platform does this, by its own routes
  | "signed-in" // any person with a session, member or not
  | "platform" // an administrator of the platform
  | "reader" // the local reader, with its token; no session opens it
  | "tests-only"; // does not exist outside a test run

/** Keys under a business are written without `businesses/[businessId]/`, which `[…]/` stands for. */
const ACCESS: Record<Rule, string> = {
  read: `
    GET […]/activity
    GET […]/bank/allocations
    GET […]/bank/coverage
    GET […]/bank/loans
    GET […]/bank/loans/repayment-lines
    GET […]/bank/open-items
    GET […]/bank/owner-money
    GET […]/bank/periods
    GET […]/bank/periods/[periodId]
    GET […]/bank/rules
    GET […]/bank/rules/[ruleId]
    GET […]/bank/suggestions
    GET […]/categories
    GET […]/contacts
    GET […]/contacts/[contactId]
    GET […]/currencies
    GET […]/documents
    GET […]/explain/[figureKey]
    GET […]/filings
    GET […]/filings/distributions
    GET […]/filings/handoff
    GET […]/filings/inputs
    GET […]/filings/packs
    GET […]/filings/packs/[packId]
    GET […]/financial-years
    GET […]/financial-years/[yearId]/annex
    GET […]/financial-years/[yearId]/export
    GET […]/financial-years/[yearId]/export/report
    GET […]/financial-years/[yearId]/summary
    GET […]/gst/corrections
    GET […]/gst/returns
    GET […]/gst/scheme-check
    GET […]/headings
    GET […]/inbox
    GET […]/invoices/pending
    GET […]/invoices/unpaid
    GET […]/ledger/accounts
    GET […]/ledger/entries
    GET […]/ledger/trial-balance
    GET […]/money-accounts
    GET […]/monthly
    GET […]/movements
    GET […]/obligations
    GET […]/payroll/runs
    GET […]/pending-count
    GET […]/profile
    GET […]/reader-auto-accept
    GET […]/reader-privacy
    GET […]/reader-status
    GET […]/readings
    GET […]/reports/[report]
    GET […]/reports/entries
    GET […]/review
    GET […]/sales/invoices
    GET […]/sales/invoices/[invoiceId]
    GET […]/sales/invoices/[invoiceId]/pdf
    GET […]/sales/settlements
    GET […]/sales/takings
    GET […]/statement-imports/tray
    GET […]/template
    GET […]/transfers/suggestion
    GET […]/year-end/[yearId]
    GET documents/[documentId]/download
    GET documents/[documentId]/reading
    GET invoices/[invoiceId]
    GET invoices/[invoiceId]/lines
    GET invoices/[invoiceId]/review`,
  edit: `
    POST […]/bank/allocations
    POST […]/bank/cash-counts
    POST […]/bank/coverage
    POST […]/bank/loans
    POST […]/bank/loans/repayments
    PATCH […]/bank/movements/[movementId]/kind
    PATCH […]/bank/periods/[periodId]
    POST […]/bank/rules
    PATCH […]/bank/rules/[ruleId]
    POST […]/bank/suggestions
    POST […]/categories
    PATCH […]/categories
    PATCH […]/contacts/[contactId]
    POST […]/contacts/merge
    POST […]/currencies
    PATCH […]/currencies
    POST […]/documents
    POST […]/documents/check
    POST […]/filings/distributions
    PUT […]/filings/inputs
    POST […]/filings/packs
    POST […]/filings/packs/[packId]/filed
    POST […]/filings/packs/[packId]/paid
    POST […]/financial-years
    PATCH […]/financial-years/[yearId]
    POST […]/gst/corrections
    PATCH […]/gst/corrections/[adjustmentId]
    POST […]/headings
    PATCH […]/headings/[headingId]
    POST […]/headings/standard
    POST […]/ledger/accounts
    PATCH […]/ledger/accounts/[key]
    POST […]/ledger/adjustments
    PUT […]/ledger/headings/[headingId]
    POST […]/ledger/locks
    POST […]/money-accounts
    PATCH […]/money-accounts/[accountId]
    POST […]/movements
    PATCH […]/movements/[movementId]
    DELETE […]/movements/[movementId]
    PATCH […]/obligations
    POST […]/obligations/reminders
    GET […]/payroll/employees
    POST […]/payroll/employees
    PATCH […]/payroll/employees/[employeeId]
    GET […]/payroll/employer-return
    POST […]/payroll/imports
    POST […]/payroll/runs
    GET […]/payroll/runs/[runId]/payslips/[employeeId]
    POST […]/payroll/runs/[runId]/post
    POST […]/payroll/runs/[runId]/void
    PUT […]/profile
    PUT […]/reader-auto-accept
    PUT […]/reader-privacy
    POST […]/review/[movementId]
    POST […]/review/[movementId]/proposal
    POST […]/review/[movementId]/undo
    POST […]/review/ask
    POST […]/review/confirm
    PATCH […]/review/rules/[ruleId]
    GET […]/sales/invoices/quote
    POST […]/sales/invoices
    POST […]/sales/invoices/[invoiceId]/credit-notes
    POST […]/sales/invoices/[invoiceId]/relief
    POST […]/sales/invoices/[invoiceId]/void
    POST […]/sales/invoices/[invoiceId]/write-off
    POST […]/sales/settlements
    POST […]/sales/settlements/[settlementId]/void
    POST […]/sales/settlements/import
    POST […]/sales/takings
    POST […]/sales/takings/[takingId]/void
    POST […]/sales/unpaid-confirmation
    POST […]/statement-imports
    POST […]/statement-imports/preview
    PATCH […]/statement-imports/tray/[movementId]
    DELETE […]/statement-imports/tray/[movementId]
    POST […]/statement-readings
    GET […]/statement-readings/[readingId]
    DELETE […]/statement-readings/[readingId]
    POST […]/statement-readings/[readingId]/confirm
    POST […]/statement-readings/[readingId]/corrections
    POST […]/template
    POST […]/transfers
    PATCH […]/transfers/[transferGroupId]
    DELETE […]/transfers/[transferGroupId]
    POST […]/year-end/[yearId]
    DELETE documents/[documentId]
    POST documents/[documentId]/as-invoice
    POST documents/[documentId]/manual-invoice
    POST documents/[documentId]/process
    DELETE documents/[documentId]/reading
    POST documents/[documentId]/type
    PATCH invoices/[invoiceId]
    POST invoices/[invoiceId]/category
    POST invoices/[invoiceId]/correct
    POST invoices/[invoiceId]/discard
    PUT invoices/[invoiceId]/lines
    PATCH invoices/[invoiceId]/payment
    PATCH invoices/[invoiceId]/review
    POST invoices/[invoiceId]/undo-approval
    POST invoices/[invoiceId]/void`,
  people: `
    GET […]/join-requests
    PATCH […]/join-requests
    GET […]/members/[membershipId]
    PATCH […]/members/[membershipId]
    GET […]/projects
    POST […]/projects
    GET […]/projects/[projectId]/members
    POST […]/projects/[projectId]/members`,
  owner: `
    GET […]/archive
    POST […]/filings/packs/[packId]/approve
    GET […]/filings/packs/[packId]/download
    GET […]/invitations
    POST […]/invitations
    DELETE […]/invitations/[invitationId]
    DELETE […]/invited-members/[membershipId]
    POST […]/ledger/locks/unlock
    POST […]/ownership/transfer
    POST […]/payroll/employees/[employeeId]/identifiers`,
  journal: `
    GET […]/ledger/journal`,
  nobody: `
    PATCH […]/lifecycle`,
  "signed-in": `
    POST businesses
    GET businesses/search
    POST […]/join-requests
    GET invitations/accept
    POST invitations/accept`,
  platform: `
    GET platform/administrators
    POST platform/administrators
    DELETE platform/administrators/[membershipId]
    POST platform/administrators/[membershipId]/approve
    POST platform/administrators/[membershipId]/suspend
    GET platform/audit-events
    GET platform/businesses
    POST platform/businesses/[businessId]/approve
    POST platform/businesses/[businessId]/reactivate
    POST platform/businesses/[businessId]/reject
    POST platform/businesses/[businessId]/suspend
    GET platform/projects
    POST platform/projects/[projectId]/approve
    POST platform/projects/[projectId]/reactivate
    POST platform/projects/[projectId]/reject
    POST platform/projects/[projectId]/suspend
    GET platform/summary`,
  reader: `
    POST worker/v1/claim
    POST worker/v1/jobs/[jobId]/heartbeat
    GET worker/v1/jobs/[jobId]/input
    POST worker/v1/jobs/[jobId]/result
    GET worker/v1/ping`,
  "tests-only": `
    POST test/ocr/[jobId]`,
};

const BUSINESS = "businesses/[businessId]/";
const listed = Object.entries(ACCESS).flatMap(([rule, block]) => block.trim().split("\n").map((line) => ({ key: line.trim().replace("[…]/", BUSINESS), rule: rule as Rule })));
const RULE_OF = new Map(listed.map(({ key, rule }) => [key, rule]));

const ROLES = ["owner_admin", "general_admin", "administrator", "accountant", "viewer"] as const;
type Role = (typeof ROLES)[number];
const ALLOWED: Partial<Record<Rule, readonly Role[]>> = {
  read: ROLES,
  edit: ["owner_admin", "general_admin", "administrator"],
  people: ["owner_admin", "general_admin"],
  owner: ["owner_admin"],
  journal: ["owner_admin", "accountant"],
  nobody: [],
  "signed-in": ROLES,
};

// ------------------------------------------------------------------------------------------------ the calls

const keyOf = (c: Case) => `${c.method} ${c.scope === "business" ? BUSINESS : ""}${c.pattern}`;
const codeOf = (outcome: Outcome): string => { try { return (JSON.parse(outcome.text) as { error?: { code?: string } })?.error?.code ?? ""; } catch { return ""; } };
const NOT_YOURS = new Set(["BUSINESS_ACCESS_DENIED", "ACCESS_DENIED", "INSUFFICIENT_CAPABILITY", "INACTIVE_BUSINESS", "BUSINESS_INACTIVE", "PLATFORM_ACCESS_DENIED", "PLATFORM_ADMIN_REQUIRED"]);
/** Turned away for who they are. A 404 or a 409 about a record that an earlier call used up is not that. */
const refused = (outcome: Outcome) => outcome.status === 401 || outcome.status === 403 || NOT_YOURS.has(codeOf(outcome));
const said = (outcome: Outcome) => `${outcome.status} ${outcome.text.slice(0, 120)}`;

interface Opened { w: World; seeded: Seeded; platformAdmin: AuthIdentity }

async function open(label: string): Promise<Opened> {
  const w = await createWorld("memory", label);
  const platformAdmin = await makePlatformAdmin(w.persistence);
  const name = (await w.persistence.tenancyRepository.findBusiness(w.businessId))!.name;
  return { w, platformAdmin, seeded: await seedBusiness(w.persistence, w.businessId, name, w.owner, "alpha", platformAdmin) };
}

let cases: Case[] = [];
let restoreDate = () => {};
/** Reads first, then writes, and what cannot be undone at the end. */
const ordered = () => {
  const last = (c: Case) => OWNER_LAST.includes(c.key);
  return [...cases.filter((c) => !c.isWrite), ...cases.filter((c) => c.isWrite && !last(c)), ...cases.filter(last)];
};

/** Makes every call as one person and gives back the lines that `wrong` complains about. */
async function pass(opened: Opened, as: AuthIdentity | null, wrong: (c: Case, outcome: Outcome) => boolean | Promise<boolean>, businessId = opened.w.businessId as string): Promise<string[]> {
  const lines: string[] = [];
  for (const c of ordered()) {
    const outcome = await run(c, opened.seeded, businessId, as);
    if (await wrong(c, outcome)) lines.push(`${keyOf(c)} (${RULE_OF.get(keyOf(c))}) -> ${said(outcome)}`);
  }
  return lines;
}

beforeAll(async () => {
  vi.stubEnv("STATEMENT_READER", "fake");
  cases = await buildCases();
  await import("../../src/modules/registry");
  restoreDate = pinDate("2027-01-15T10:00:00Z");
}, 120_000);
afterAll(() => { restoreDate(); vi.unstubAllEnvs(); });

// ------------------------------------------------------------------------------------------------ the tests

describe("the access table", () => {
  it("says who may use every route and method, once each, and nothing that is not there", { timeout: 120_000 }, async () => {
    const real: string[] = [];
    for (const route of ROUTES) for (const method of await methodsOf(route)) real.push(`${method} ${route.pattern}`);
    const keys = listed.map(({ key }) => key);
    expect(real.filter((key) => !RULE_OF.has(key)), "routes with no line in ACCESS: say who may use them").toEqual([]);
    expect(keys.filter((key) => !real.includes(key)), "lines of ACCESS whose route or method is gone").toEqual([]);
    expect(keys.filter((key, index) => keys.indexOf(key) !== index), "routes listed twice").toEqual([]);
  });

  it("covers with calls every route that belongs to a business", () => {
    const outside: Rule[] = ["platform", "reader", "tests-only"];
    const called = new Set(cases.map(keyOf));
    expect(listed.filter(({ key, rule }) => !outside.includes(rule) && !called.has(key)).map(({ key }) => key)).toEqual(["POST businesses", "GET businesses/search", "GET invitations/accept", "POST invitations/accept"]);
  });
});

describe("the people of a business", () => {
  it.each(ROLES)("%s gets what the table gives, and no more", { timeout: 180_000 }, async (role) => {
    const opened = await open(`matrix-${role}`);
    const person = role === "owner_admin" ? opened.w.owner : (await opened.w.addPerson(role)).identity;
    const wrong = await pass(opened, person, (c, outcome) => {
      const allowed = ALLOWED[RULE_OF.get(keyOf(c))!]!.includes(role);
      return allowed ? refused(outcome) || outcome.status >= 500 : outcome.status !== 403;
    });
    await opened.w.close();
    expect(wrong).toEqual([]);
  });
});

describe("what the answers carry", () => {
  it("no internal field for anyone, and no address of the others for who only reads", { timeout: 180_000 }, async () => {
    const opened = await open("matrix-content");
    const INTERNAL = /"(privateObjectKey|objectKey|tokenHash|providerUserId|providerId|normalizedEmail|password\w*|stack)"|private\//;
    const lines: string[] = [];
    for (const role of ["owner_admin", "administrator", "accountant", "viewer"] as const) {
      const person = role === "owner_admin" ? opened.w.owner : (await opened.w.addPerson(role, `reads-${role}`)).identity;
      for (const c of cases.filter((candidate) => !candidate.isWrite)) {
        const { status, text } = await run(c, opened.seeded, opened.w.businessId, person);
        if (status >= 300) continue;
        const internal = INTERNAL.exec(text);
        if (internal) lines.push(`${role}: ${keyOf(c)} carries ${internal[0]}`);
        if (role !== "owner_admin") for (const [address] of text.matchAll(/[\w.-]+@example\.test/g)) if (address !== person.email) lines.push(`${role}: ${keyOf(c)} carries the address of somebody else`);
      }
    }
    await opened.w.close();
    expect(lines).toEqual([]);
  });
});

describe("everyone else", () => {
  let opened: Opened;
  beforeAll(async () => { opened = await open("matrix-others"); }, 120_000);
  afterAll(async () => { await opened.w.close(); });
  const shut = (c: Case, outcome: Outcome) => RULE_OF.get(keyOf(c)) !== "signed-in" && outcome.status !== 403 && outcome.status !== 404;

  it("nobody signed in: 401 everywhere", async () => {
    expect(await pass(opened, null, (_c, outcome) => outcome.status !== 401)).toEqual([]);
  });

  it("the owner of another business is refused everywhere", async () => {
    expect(await pass(opened, (await opened.w.addPerson(null, "stranger")).identity, shut)).toEqual([]);
  });

  it("a person taken out of the business is refused from that moment, with the same session", async () => {
    const { identity, userId } = await opened.w.addPerson("administrator", "removed");
    const inbox = `${opened.seeded.base}/inbox`;
    expect((await callRoute("GET", inbox, undefined, { as: identity })).status).toBe(200);
    const tenancy = opened.w.persistence.tenancyRepository;
    const held = (await tenancy.findMembership(userId, opened.w.businessId))!;
    await tenancy.deleteMembership(held.membershipId, { isActive: held.isActive, role: held.role, status: held.status });
    expect(await pass(opened, identity, shut)).toEqual([]);
  });

  it.each(["suspended", "pending", "revoked"] as const)("an administrator whose membership is %s is refused everywhere", async (status) => {
    const { identity, userId } = await opened.w.addPerson(null, status);
    await opened.w.persistence.tenancyRepository.createMembership({ membershipId: randomUUID(), userId, businessId: opened.w.businessId, role: "administrator", isActive: false, status });
    expect(await pass(opened, identity, shut)).toEqual([]);
  });

  it("an administrator of the platform does not see inside a business", async () => {
    expect(await pass(opened, opened.platformAdmin, shut)).toEqual([]);
  });

  it("the date a service runs out is information, as docs/production-activation.md says: only the platform closes a business", async () => {
    const tenancy = opened.w.persistence.tenancyRepository;
    // Through a pause and back: a business in service does not take a new date.
    await tenancy.updateBusinessLifecycle(opened.w.businessId, { status: "suspended" }, "active");
    await tenancy.updateBusinessLifecycle(opened.w.businessId, { status: "active", serviceExpiresAt: "2026-12-01T00:00:00.000Z" }, "suspended");
    expect((await callRoute("GET", `${opened.seeded.base}/inbox`, undefined, { as: opened.w.owner })).status).toBe(200);
  });

  it("a paused business is shut for all of its people, and tells a stranger no more than a business that is not there", async () => {
    const stranger = (await opened.w.addPerson(null, "passer-by")).identity;
    const paused = await callRoute("POST", `/api/platform/businesses/${opened.w.businessId}/suspend`, { reason: "Unpaid" }, { as: opened.platformAdmin });
    expect(paused.status).toBe(200);
    const closed = (_c: Case, outcome: Outcome) => outcome.status < 400 || outcome.status >= 500 || !(refused(outcome) || outcome.status === 404);
    expect(await pass(opened, opened.w.owner, closed), "its owner").toEqual([]);
    expect(await pass(opened, (await opened.w.addPerson("viewer", "late-viewer")).identity, closed), "a viewer").toEqual([]);
    const ghost = randomUUID();
    expect(await pass(opened, stranger, async (c, outcome) => {
      if (c.scope === "record" || RULE_OF.get(keyOf(c)) === "signed-in") return false;
      const missing = await run(c, opened.seeded, ghost, stranger);
      return outcome.status !== missing.status || outcome.text !== missing.text;
    }), "a stranger").toEqual([]);
  });
});

describe("the routes outside a business", () => {
  let opened: Opened;
  beforeAll(async () => { opened = await open("matrix-outside"); }, 120_000);
  afterAll(async () => { vi.unstubAllEnvs(); await opened.w.close(); });

  const of = (rule: Rule) => listed.filter((entry) => entry.rule === rule).map(({ key }) => {
    const [method, pattern] = key.split(" ");
    const id = randomUUID();
    return { key, method: method as HttpMethod, path: `/api/${pattern.replace(/\[\w+\]/g, id)}`, isWrite: method !== "GET" };
  });
  /** What a platform route asks for besides the reason; an unknown field is refused, so each gets only its own. */
  const EXTRA: Record<string, object> = {
    "POST platform/administrators": { email: "someone@example.test" },
    "POST platform/administrators/[membershipId]/suspend": { action: "suspend" },
    "POST platform/businesses/[businessId]/approve": { serviceExpiresAt: "2030-01-01T00:00:00.000Z" },
  };
  const call = async (route: { key: string; method: HttpMethod; path: string; isWrite: boolean }, as: AuthIdentity | null, headers?: Record<string, string>): Promise<Outcome> =>
    callRoute(route.method, route.path, route.isWrite ? { reason: "Because", ...EXTRA[route.key] } : undefined, { as, headers });

  it("platform routes: 401 with no session, 403 for the owner of a business, open to the platform", async () => {
    const wrong: string[] = [];
    for (const route of of("platform")) {
      const anonymous = await call(route, null);
      const owner = await call(route, opened.w.owner);
      const platform = await call(route, opened.platformAdmin);
      if (anonymous.status !== 401) wrong.push(`${route.key}: no session -> ${said(anonymous)}`);
      if (owner.status !== 403) wrong.push(`${route.key}: an owner -> ${said(owner)}`);
      if (refused(platform) || platform.status >= 500 || platform.status === 400) wrong.push(`${route.key}: the platform -> ${said(platform)}`);
    }
    expect(wrong).toEqual([]);
  });

  it("an administrator of the platform who is removed loses it at once", async () => {
    const other = await makePlatformAdmin(opened.w.persistence);
    expect((await callRoute("GET", "/api/platform/summary", undefined, { as: other })).status).toBe(200);
    const member = (await opened.w.persistence.platformRepository.listMembers()).find((candidate) => candidate.normalizedEmail === other.email)!;
    expect((await callRoute("DELETE", `/api/platform/administrators/${member.id}`, { reason: "Left" }, { as: opened.platformAdmin })).status).toBe(200);
    const wrong: string[] = [];
    for (const route of of("platform")) {
      const outcome = await call(route, other);
      if (outcome.status !== 403) wrong.push(`${route.key} -> ${said(outcome)}`);
    }
    expect(wrong).toEqual([]);
  });

  it("the reader's routes do not exist without its settings, and no session opens them with them", async () => {
    const token = "t".repeat(43);
    for (const as of [null, opened.w.owner, opened.platformAdmin]) for (const route of of("reader")) expect((await call(route, as, { authorization: `Bearer ${token}`, host: "reader.example" })).status, route.key).toBe(404);
    vi.stubEnv("WORKER_TOKEN_SHA256", "a".repeat(64));
    vi.stubEnv("WORKER_HOST", "reader.example");
    for (const as of [null, opened.w.owner, opened.platformAdmin]) for (const route of of("reader")) {
      expect((await call(route, as, { host: "reader.example" })).status, route.key).toBe(401);
      expect((await call(route, as, { authorization: `Bearer ${token}`, host: "reader.example" })).status, route.key).toBe(401);
      expect((await call(route, as, { authorization: `Bearer ${token}`, host: "ledgerharbour.example" })).status, route.key).toBe(404);
    }
  });

  it("the test route is not there with the sign-in of production", async () => {
    vi.stubEnv("AUTH_MODE", "firebase");
    for (const as of [null, opened.w.owner, opened.platformAdmin]) for (const route of of("tests-only")) expect((await call(route, as)).status, route.key).toBe(404);
  });

  it("what any signed-in person may ask needs a session, and gives nothing of a business", async () => {
    const stranger = (await opened.w.addPerson(null, "newcomer")).identity;
    const name = (await opened.w.persistence.tenancyRepository.findBusiness(opened.w.businessId as BusinessId))!.name;
    const search = `/api/businesses/search?q=${encodeURIComponent(name)}`;
    for (const [method, path, body] of [["POST", "/api/businesses", { name: "New one" }], ["GET", search, undefined], ["GET", `/api/invitations/accept?token=${"x".repeat(43)}`, undefined], ["POST", "/api/invitations/accept", { token: "x".repeat(43) }]] as const) {
      expect((await callRoute(method, path, body, { as: null })).status, `${method} ${path}`).toBe(401);
    }
    const found = (await callRoute<Array<Record<string, unknown>>>("GET", search, undefined, { as: stranger })).body;
    expect(found.length).toBeGreaterThan(0);
    // Asking to join needs these, and nothing else goes out.
    for (const business of found) expect(Object.keys(business).sort()).toEqual(["id", "isActive", "name"]);
    expect((await callRoute("GET", `/api/invitations/accept?token=${"x".repeat(43)}`, undefined, { as: stranger })).body).toEqual({ valid: false, code: "INVITATION_NOT_FOUND" });
  });
});
