import { randomUUID } from "node:crypto";

import { beforeAll, describe, expect, it, vi } from "vitest";

import type { AuthIdentity } from "../../src/modules/auth/auth-provider";
import { getCurrentIdentity } from "../../src/modules/auth/session";
import { getPersistenceContext, resetPersistenceContextForTests } from "../../src/modules/persistence/repository-factory";
import type { MembershipRole } from "../../src/modules/permissions/roles";
import type { BusinessId } from "../../src/modules/tenancy/types";
import { createApprovedBusiness } from "../helpers/business-fixtures";

vi.mock("../../src/modules/auth/session", () => ({ getCurrentIdentity: vi.fn() }));

import { GET as obligationsGet, PATCH as obligationsPatch } from "../../src/app/api/businesses/[businessId]/obligations/route";
import { POST as remindersPost } from "../../src/app/api/businesses/[businessId]/obligations/reminders/route";
import { GET as profileGet, PUT as profilePut } from "../../src/app/api/businesses/[businessId]/profile/route";

const identity = (name: string): AuthIdentity => ({ providerUserId: `${name}-${randomUUID().slice(0, 6)}`, email: `${name}-${randomUUID().slice(0, 6)}@example.test`, displayName: name, emailVerified: true });
const signedInAs = (who: AuthIdentity | null) => vi.mocked(getCurrentIdentity).mockResolvedValue(who);
const context = (businessId: string) => ({ params: Promise.resolve({ businessId }) });
const json = (body: unknown, method = "PUT") => new Request("http://localhost/api", { method, headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
const get = (path = "") => new Request(`http://localhost/api${path}`);

let businessA: BusinessId;
let businessB: BusinessId;
const people: Record<string, AuthIdentity> = {};

async function addMember(businessId: BusinessId, who: AuthIdentity, role: MembershipRole, status: "active" | "pending" = "active") {
  const tenancy = getPersistenceContext().tenancyRepository;
  const userId = await tenancy.upsertUser(who);
  await tenancy.createMembership({ membershipId: randomUUID(), userId, businessId, role, isActive: status === "active", status });
}

beforeAll(async () => {
  await resetPersistenceContextForTests();
  const tenancy = getPersistenceContext().tenancyRepository;
  for (const name of ["ownerA", "ownerB", "admin", "viewer", "accountant", "pending"]) people[name] = identity(name);
  businessA = (await createApprovedBusiness(tenancy, "Profile Harbour A", people.ownerA)).id;
  businessB = (await createApprovedBusiness(tenancy, "Profile Harbour B", people.ownerB)).id;
  await addMember(businessA, people.admin, "administrator");
  await addMember(businessA, people.viewer, "viewer");
  await addMember(businessA, people.accountant, "accountant");
  await addMember(businessA, people.pending, "administrator", "pending");
});

const status = async (response: Response | Promise<Response>) => (await response).status;
const calls = (businessId: string) => ({
  profileGet: () => profileGet(get(), context(businessId)),
  profilePut: () => profilePut(json({ answers: [{ key: "employer", value: "true", effectiveFrom: "2026-01-01" }] }), context(businessId)),
  obligationsGet: () => obligationsGet(get("?from=2026-01-01&to=2027-12-31"), context(businessId)),
  obligationsPatch: () => obligationsPatch(json({ kind: "personal_return", periodKey: "2026", status: "ready_to_review" }, "PATCH"), context(businessId)),
  remindersPost: () => remindersPost(new Request("http://localhost/api", { method: "POST" }), context(businessId)),
});

describe("profile routes: authorisation (SEC-1)", () => {
  it("refuses every route when nobody is signed in", async () => {
    signedInAs(null);
    for (const [name, call] of Object.entries(calls(businessA))) expect(await status(call()), name).toBe(401);
  });

  it("hides a business from a signed-in user who is not a member, and from a pending member", async () => {
    for (const who of [people.ownerB, people.pending]) {
      signedInAs(who);
      for (const [name, call] of Object.entries(calls(businessA))) expect(await status(call()), name).toBe(404);
    }
    // The same calls on their own business work: the refusal is about the business, not the route.
    signedInAs(people.ownerB);
    expect(await status(profileGet(get(), context(businessB)))).toBe(200);
  });

  it("lets a viewer and an accountant read but not change anything", async () => {
    for (const who of [people.viewer, people.accountant]) {
      signedInAs(who);
      const all = calls(businessA);
      expect(await status(all.profileGet())).toBe(200);
      expect(await status(all.obligationsGet())).toBe(200);
      expect(await status(all.profilePut())).toBe(403);
      expect(await status(all.obligationsPatch())).toBe(403);
      expect(await status(all.remindersPost())).toBe(403);
    }
  });

  it("lets a bookkeeper change answers and early statuses but not approve, and not file before approval", async () => {
    signedInAs(people.admin);
    const all = calls(businessA);
    expect(await status(all.profilePut())).toBe(200);
    expect(await status(all.obligationsGet())).toBe(200);
    expect(await status(all.obligationsPatch())).toBe(200);
    expect(await status(obligationsPatch(json({ kind: "personal_return", periodKey: "2026", status: "approved" }, "PATCH"), context(businessA)))).toBe(403);
    const filed = await obligationsPatch(json({ kind: "personal_return", periodKey: "2026", status: "filed" }, "PATCH"), context(businessA));
    expect(filed.status).toBe(409);
    expect((await filed.json()).error.code).toBe("INVALID_TRANSITION");

    signedInAs(people.ownerA);
    expect(await status(obligationsPatch(json({ kind: "personal_return", periodKey: "2026", status: "approved" }, "PATCH"), context(businessA)))).toBe(200);
    signedInAs(people.admin);
    expect(await status(obligationsPatch(json({ kind: "personal_return", periodKey: "2026", status: "filed", filedOn: "2027-06-01" }, "PATCH"), context(businessA)))).toBe(200);
  });

  it("returns 404 for a period that does not exist and 400 for bad input", async () => {
    signedInAs(people.ownerA);
    expect(await status(obligationsPatch(json({ kind: "personal_return", periodKey: "1999", status: "filed" }, "PATCH"), context(businessA)))).toBe(404);
    expect(await status(obligationsPatch(json({ kind: "personal_return", periodKey: "2026", status: "done" }, "PATCH"), context(businessA)))).toBe(400);
    expect(await status(profilePut(json({ answers: [{ key: "employer", value: "maybe", effectiveFrom: "2026-01-01" }] }), context(businessA)))).toBe(400);
    expect(await status(profilePut(json({ unknown: true }), context(businessA)))).toBe(400);
    expect(await status(profilePut(new Request("http://localhost/api", { method: "PUT", body: "not json" }), context(businessA)))).toBe(400);
    expect(await status(obligationsGet(get("?from=2026-01-01&to=2031-01-01"), context(businessA)))).toBe(400);
  });
});

describe("profile routes: identifiers (SEC-3)", () => {
  it("never returns a stored identifier in full, to any role", async () => {
    signedInAs(people.ownerA);
    const saved = await profilePut(json({ identifiers: { tin: "JY123456C", employerReference: "EMP-778899" } }), context(businessA));
    expect(saved.status).toBe(200);
    expect(JSON.stringify(await saved.json())).not.toMatch(/JY123456C|EMP-778899/);
    for (const who of [people.ownerA, people.admin, people.viewer, people.accountant]) {
      signedInAs(who);
      const body = await (await profileGet(get(), context(businessA))).json();
      expect(body.identifiers.tin).toBe("******56C");
      expect(JSON.stringify(body)).not.toMatch(/JY123456C|EMP-778899/);
    }
  });
});
