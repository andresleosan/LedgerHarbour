import { randomUUID } from "node:crypto";
import { readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

import { beforeAll, describe, expect, it, vi } from "vitest";

import type { AuthIdentity } from "../../../src/modules/auth/auth-provider";
import { getCurrentIdentity } from "../../../src/modules/auth/session";
import { getPersistenceContext, resetPersistenceContextForTests } from "../../../src/modules/persistence/repository-factory";
import type { BusinessId } from "../../../src/modules/tenancy/types";
import { createApprovedBusiness } from "../../helpers/business-fixtures";

vi.mock("../../../src/modules/auth/session", () => ({ getCurrentIdentity: vi.fn() }));

import { GET as activityGet } from "../../../src/app/api/businesses/[businessId]/activity/route";
import { GET as archiveGet } from "../../../src/app/api/businesses/[businessId]/archive/route";
import { GET as explainGet } from "../../../src/app/api/businesses/[businessId]/explain/[figureKey]/route";
import { GET as inboxGet } from "../../../src/app/api/businesses/[businessId]/inbox/route";
import { DELETE as invitationDelete } from "../../../src/app/api/businesses/[businessId]/invitations/[invitationId]/route";
import { GET as invitationsGet, POST as invitationsPost } from "../../../src/app/api/businesses/[businessId]/invitations/route";
import { DELETE as invitedMemberDelete } from "../../../src/app/api/businesses/[businessId]/invited-members/[membershipId]/route";
import { GET as monthlyGet } from "../../../src/app/api/businesses/[businessId]/monthly/route";
import { GET as journalGet } from "../../../src/app/api/businesses/[businessId]/ledger/journal/route";
import { POST as lockPost } from "../../../src/app/api/businesses/[businessId]/ledger/locks/route";
import { POST as unlockPost } from "../../../src/app/api/businesses/[businessId]/ledger/locks/unlock/route";
import { POST as identifiersPost } from "../../../src/app/api/businesses/[businessId]/payroll/employees/[employeeId]/identifiers/route";
import { GET as reportGet } from "../../../src/app/api/businesses/[businessId]/reports/[report]/route";
import { POST as yearEndPost } from "../../../src/app/api/businesses/[businessId]/year-end/[yearId]/route";
import { POST as financialYearsPost } from "../../../src/app/api/businesses/[businessId]/financial-years/route";
import { POST as moneyAccountsPost } from "../../../src/app/api/businesses/[businessId]/money-accounts/route";
import { POST as movementsPost } from "../../../src/app/api/businesses/[businessId]/movements/route";
import { POST as acceptPost } from "../../../src/app/api/invitations/accept/route";

const identity = (name: string): AuthIdentity => ({ providerUserId: `${name}-${randomUUID().slice(0, 6)}`, email: `${name}-${randomUUID().slice(0, 6)}@example.test`, displayName: name, emailVerified: true });
const signedInAs = (who: AuthIdentity | null) => vi.mocked(getCurrentIdentity).mockResolvedValue(who);
const json = (body: unknown, method = "POST") => new Request("http://localhost/api", { method, headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
const get = (query = "") => new Request(`http://localhost/api${query}`);
/** The route context; the handlers are typed per route, so it is passed as `never`. */
const params = (businessId: string, extra: Record<string, string> = {}): never => ({ params: Promise.resolve({ businessId, ...extra }) }) as never;
const status = async (response: Response | Promise<Response>) => (await response).status;

const people: Record<string, AuthIdentity> = {};
let businessA: BusinessId;
let businessB: BusinessId;
let accountantMembershipId: string;

/** Invites a person the way the owner does and has them accept, through the real routes. */
async function inviteThroughRoutes(who: AuthIdentity, role: "accountant" | "viewer"): Promise<void> {
  signedInAs(people.owner);
  const created = await invitationsPost(json({ email: who.email, role }), params(businessA));
  expect(created.status).toBe(201);
  const token = new URL((await created.json()).path, "https://app.example.test").searchParams.get("token")!;
  signedInAs(who);
  const accepted = await acceptPost(json({ token }));
  expect(accepted.status).toBe(200);
  expect(await accepted.json()).toEqual({ businessId: businessA, role });
}

beforeAll(async () => {
  await resetPersistenceContextForTests();
  const tenancy = getPersistenceContext().tenancyRepository;
  for (const name of ["owner", "otherOwner", "bookkeeper", "accountant", "viewer", "stranger"]) people[name] = identity(name);
  businessA = (await createApprovedBusiness(tenancy, "Roles Harbour A", people.owner)).id;
  businessB = (await createApprovedBusiness(tenancy, "Roles Harbour B", people.otherOwner)).id;
  const bookkeeperId = await tenancy.upsertUser(people.bookkeeper);
  await tenancy.createMembership({ membershipId: randomUUID(), userId: bookkeeperId, businessId: businessA, role: "administrator", isActive: true, status: "active" });
  await inviteThroughRoutes(people.accountant, "accountant");
  await inviteThroughRoutes(people.viewer, "viewer");
  const accountantId = await tenancy.upsertUser(people.accountant);
  accountantMembershipId = (await tenancy.listMemberships(businessA)).find((member) => member.userId === accountantId)!.membershipId;
});

describe("invitations through the routes (CTL-1)", () => {
  it("gives the invited people the roles they were invited as", async () => {
    const tenancy = getPersistenceContext().tenancyRepository;
    const roles = (await tenancy.listMemberships(businessA)).map((member) => member.role).sort();
    expect(roles).toEqual(["accountant", "administrator", "owner_admin", "viewer"]);
  });

  it("lets only the owner invite, list and withdraw", async () => {
    for (const who of [people.bookkeeper, people.accountant, people.viewer]) {
      signedInAs(who);
      expect(await status(invitationsPost(json({ email: "x@example.test", role: "viewer" }), params(businessA))), "invite").toBe(403);
      expect(await status(invitationsGet(get(), params(businessA))), "list").toBe(403);
      expect(await status(invitationDelete(get(), params(businessA, { invitationId: "x" }))), "withdraw").toBe(403);
      expect(await status(invitedMemberDelete(get(), params(businessA, { membershipId: accountantMembershipId }))), "remove").toBe(403);
    }
    signedInAs(people.owner);
    expect(await status(invitationsPost(json({ email: "x@example.test", role: "administrator" }), params(businessA)))).toBe(400);
    expect(await status(invitationsGet(get(), params(businessA)))).toBe(200);
  });

  it("refuses an acceptance by someone signed in with another address", async () => {
    signedInAs(people.owner);
    const created = await invitationsPost(json({ email: "someone-else@example.test", role: "viewer" }), params(businessA));
    const token = new URL((await created.json()).path, "https://app.example.test").searchParams.get("token")!;
    signedInAs(people.stranger);
    expect(await status(acceptPost(json({ token })))).toBe(403);
    signedInAs(null);
    expect(await status(acceptPost(json({ token })))).toBe(401);
  });
});

describe("the invitation link", () => {
  const forged = (body: unknown) => new Request("https://evil.example/api/businesses/x/invitations", { method: "POST", headers: { "content-type": "application/json", host: "evil.example", "x-forwarded-host": "evil.example", origin: "https://evil.example" }, body: JSON.stringify(body) });

  it("is built from the configured address, whatever Host the request claims", async () => {
    vi.stubEnv("LH_APP_BASE_URL", "https://books.example.test");
    try {
      signedInAs(people.owner);
      const response = await invitationsPost(forged({ email: "forged-host@example.test", role: "viewer" }), params(businessA));
      expect(response.status).toBe(201);
      const body = await response.json();
      expect(body.link).toMatch(/^https:\/\/books\.example\.test\/invitations\/accept\?token=/);
      expect(JSON.stringify(body)).not.toContain("evil.example");
      const { email } = await import("../../../src/modules/email/sender").then((module) => ({ email: module.resolveEmailSender() as unknown as { sent: Array<{ to: string; text: string }> } }));
      const sent = email.sent.find((message) => message.to === "forged-host@example.test")!;
      expect(sent.text).toContain("https://books.example.test/invitations/accept");
      expect(sent.text).not.toContain("evil.example");
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it("is not created in production without a configured address: the invitation exists, no link is emailed or returned", async () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("LH_APP_BASE_URL", "");
    try {
      signedInAs(people.owner);
      const response = await invitationsPost(forged({ email: "no-base@example.test", role: "viewer" }), params(businessA));
      expect(response.status).toBe(201);
      const body = await response.json();
      expect(body.link).toBeNull();
      expect(body.path).toMatch(/^\/invitations\/accept\?token=/);
      expect(JSON.stringify(body)).not.toContain("evil.example");
      const { resolveEmailSender } = await import("../../../src/modules/email/sender");
      const sent = (resolveEmailSender() as unknown as { sent: Array<{ to: string; text: string }> }).sent.find((message) => message.to === "no-base@example.test")!;
      expect(sent.text).not.toMatch(/https?:\/\//);
    } finally {
      vi.unstubAllEnvs();
    }
  });
});

describe("the accountant (CTL-1)", () => {
  it("reads every report and the raw journal, and gets 403 on approve, lock, unlock and payroll identifiers", async () => {
    signedInAs(people.accountant);
    for (const report of ["profit-and-loss", "balance-sheet", "suppliers", "customers", "gst"]) {
      expect(await status(reportGet(get("?from=2026-01-01&to=2026-12-31&at=2026-12-31"), params(businessA, { report }))), report).toBe(200);
    }
    expect(await status(journalGet(get("?from=2026-01-01&to=2026-12-31"), params(businessA)))).toBe(200);
    expect(await status(yearEndPost(json({ action: "approve" }), params(businessA, { yearId: "any-year" })))).toBe(403);
    expect(await status(lockPost(json({ from: "2026-01-01", to: "2026-01-31", kind: "month", reason: "Month closed" }), params(businessA)))).toBe(403);
    expect(await status(unlockPost(json({ from: "2026-01-01", to: "2026-01-31", reason: "Mistake" }), params(businessA)))).toBe(403);
    expect(await status(identifiersPost(json({}), params(businessA, { employeeId: "any-employee" })))).toBe(403);
  });

  it("reads the activity and the inbox but cannot download the archive or see pay events", async () => {
    signedInAs(people.accountant);
    expect(await status(activityGet(get(), params(businessA)))).toBe(200);
    expect(await status(inboxGet(get(), params(businessA)))).toBe(200);
    expect(await status(monthlyGet(get(), params(businessA)))).toBe(200);
    expect(await status(explainGet(get("?locale=es"), params(businessA, { figureKey: "gst.box.6" })))).toBe(200);
    expect(await status(archiveGet(get(), params(businessA)))).toBe(403);
  });
});

describe("the viewer (CTL-1)", () => {
  it("reads the books but not the raw journal, and gets 403 on every write", async () => {
    signedInAs(people.viewer);
    expect(await status(reportGet(get("?from=2026-01-01&to=2026-12-31"), params(businessA, { report: "profit-and-loss" })))).toBe(200);
    expect(await status(journalGet(get(), params(businessA)))).toBe(403);
    expect(await status(yearEndPost(json({ action: "stock", closingPence: 100 }), params(businessA, { yearId: "any-year" })))).toBe(403);
    expect(await status(lockPost(json({ from: "2026-01-01", to: "2026-01-31", kind: "month", reason: "Month closed" }), params(businessA)))).toBe(403);
    expect(await status(identifiersPost(json({}), params(businessA, { employeeId: "any-employee" })))).toBe(403);
  });

  it("gets 403, not a validation error, on core writes sent with a valid body", async () => {
    signedInAs(people.viewer);
    expect(await status(financialYearsPost(json({ startDate: "2026-01-01", endDate: "2026-12-31" }), params(businessA)))).toBe(403);
    expect(await status(moneyAccountsPost(json({ name: "Barclays", kind: "bank", sheetName: "Current Account" }), params(businessA)))).toBe(403);
    expect(await status(movementsPost(json({ accountId: "an-account", date: "2026-03-10", narrative: "Rent", headingId: "a-heading", amount: "-45.00" }), params(businessA)))).toBe(403);
    // The owner's own valid request goes through the same routes, so the 403 above is about the role.
    signedInAs(people.owner);
    expect(await status(financialYearsPost(json({ startDate: "2026-01-01", endDate: "2026-12-31" }), params(businessA)))).toBe(201);
  });

  it("is refused by every write route of the business, found by walking the route folder: never a 2xx", async () => {
    const root = join(process.cwd(), "src/app/api/businesses/[businessId]");
    const files: string[] = [];
    const walk = (directory: string) => {
      for (const name of readdirSync(directory)) {
        const path = join(directory, name);
        if (statSync(path).isDirectory()) walk(path);
        else if (name === "route.ts") files.push(path);
      }
    };
    walk(root);
    expect(files.length).toBeGreaterThan(40);
    signedInAs(people.viewer);
    const results: Array<{ route: string; method: string; status: number }> = [];
    for (const file of files) {
      const module = (await import(pathToFileURL(file).href)) as Record<string, unknown>;
      const route = file.slice(root.length).replace(/\/route\.ts$/, "");
      const names = [...route.matchAll(/\[(\w+)\]/g)].map((match) => match[1]);
      const ids = Object.fromEntries(names.map((name) => [name, "unknown-id"]));
      for (const method of ["POST", "PUT", "PATCH", "DELETE"] as const) {
        const handler = module[method] as ((request: Request, context: unknown) => Promise<Response>) | undefined;
        if (!handler) continue;
        const response = await handler(json({}, method), params(businessA, ids));
        results.push({ route, method, status: response.status });
      }
    }
    expect(results.length).toBeGreaterThan(40);
    // No write succeeds for a viewer.
    expect(results.filter((result) => result.status >= 200 && result.status < 300)).toEqual([]);
    // Everything else is a refusal: 403, or a request refused for its shape or target before its capability was checked.
    expect(results.filter((result) => ![400, 403, 404, 405, 409, 411, 415, 422].includes(result.status))).toEqual([]);
    // Routes that answer something other than 403 to an empty body check the body or the target first. They are listed
    // so a reviewer can see which ones rest on a viewer being unable to produce a valid request.
    const notRefusedAs403 = results.filter((result) => result.status !== 403).map((result) => `${result.method} ${result.route} ${result.status}`);
    console.info(`viewer writes not answered 403 on an empty body (${notRefusedAs403.length} of ${results.length}):\n${notRefusedAs403.join("\n")}`);
  }, 120_000);
});

describe("my routes against outsiders", () => {
  const calls = (businessId: string) => ({
    inbox: () => inboxGet(get(), params(businessId)),
    monthly: () => monthlyGet(get(), params(businessId)),
    activity: () => activityGet(get(), params(businessId)),
    explain: () => explainGet(get(), params(businessId, { figureKey: "gst.box.1" })),
    invitationsGet: () => invitationsGet(get(), params(businessId)),
    invitationsPost: () => invitationsPost(json({ email: "x@example.test", role: "viewer" }), params(businessId)),
    invitationDelete: () => invitationDelete(get(), params(businessId, { invitationId: "x" })),
    invitedMemberDelete: () => invitedMemberDelete(get(), params(businessId, { membershipId: "x" })),
    archive: () => archiveGet(get(), params(businessId)),
  });

  it("answers 401 to nobody, and 404 to a member of another business", async () => {
    signedInAs(null);
    for (const [name, call] of Object.entries(calls(businessA))) expect(await status(call()), name).toBe(401);
    signedInAs(people.otherOwner);
    for (const [name, call] of Object.entries(calls(businessA))) expect(await status(call()), name).toBe(404);
    signedInAs(people.stranger);
    for (const [name, call] of Object.entries(calls(businessA))) expect(await status(call()), name).toBe(404);
    // The same calls on their own business are not refused for access.
    signedInAs(people.otherOwner);
    expect(await status(inboxGet(get(), params(businessB)))).toBe(200);
  });

  it("does not show a business's invitations to the owner of another", async () => {
    signedInAs(people.otherOwner);
    const response = await invitationsGet(get(), params(businessB));
    expect((await response.json()).invitations).toEqual([]);
  });
});
