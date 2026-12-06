import { randomUUID } from "node:crypto";

import { beforeEach, describe, expect, it, vi } from "vitest";

import type { AuthIdentity } from "../../src/modules/auth/auth-provider";
import { getCurrentIdentity } from "../../src/modules/auth/session";
import type { Capability } from "../../src/modules/permissions/capabilities";
import type { Membership } from "../../src/modules/tenancy/types";

const denied = new Set<Capability>();

vi.mock("../../src/modules/permissions/authorize", async (importOriginal) => {
  const original = await importOriginal<typeof import("../../src/modules/permissions/authorize")>();
  return {
    ...original,
    requireCapability: (membership: Membership, capability: Capability) => {
      if (denied.has(capability)) throw new original.AuthorizationError("CAPABILITY_REQUIRED", "Capability required");
      return original.requireCapability(membership, capability);
    },
  };
});
vi.mock("../../src/modules/auth/session", () => ({ getCurrentIdentity: vi.fn() }));

import { GET, POST } from "../../src/app/api/businesses/[businessId]/year-end/[yearId]/route";
import { getPersistenceContext, resetPersistenceContextForTests } from "../../src/modules/persistence/repository-factory";
import { defaultOnboardingRepository } from "../../src/modules/tenancy/business-service";
import { createApprovedBusiness } from "../helpers/business-fixtures";

const identity = (name: string): AuthIdentity => ({ provider: "firebase", providerUserId: `ye-${name}`, email: `ye-${name}@example.com`, displayName: name, emailVerified: true });
const ownerA = identity("owner-a");
const ownerB = identity("owner-b");
const params = <T extends object>(value: T) => ({ params: Promise.resolve(value) });
const post = (body: unknown) => new Request("http://localhost/api", { method: "POST", body: typeof body === "string" ? body : JSON.stringify(body) });
const get = () => new Request("http://localhost/api");

async function seed(name: string, owner: AuthIdentity) {
  const business = await createApprovedBusiness(defaultOnboardingRepository, `${name} ${randomUUID()}`, owner);
  const now = new Date().toISOString();
  const year = await getPersistenceContext().moneyRepository.createYear({ id: randomUUID(), businessId: business.id, startDate: "2026-01-01", endDate: "2026-12-31", status: "open", createdAt: now, updatedAt: now });
  return { business, year };
}

async function fixture() {
  delete process.env.PERSISTENCE_MODE;
  await resetPersistenceContextForTests();
  return { a: await seed("Year end A", ownerA), b: await seed("Year end B", ownerB) };
}

beforeEach(() => denied.clear());

describe("year-end API permissions and isolation", () => {
  const mockedIdentity = vi.mocked(getCurrentIdentity);

  it("serves a member the year-end screen, never cached", async () => {
    const { a } = await fixture();
    mockedIdentity.mockResolvedValue(ownerA);
    const response = await GET(get(), params({ businessId: a.business.id, yearId: a.year.id }));
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    const body = await response.json();
    expect(body).toMatchObject({ year: { id: a.year.id }, snapshot: null });
    expect(body.checks.map((check: { key: string }) => check.key)).toEqual(expect.arrayContaining(["stock_entered", "assets_reviewed", "unpaid_lists_confirmed"]));
  });

  it("gives a member of A asking for B a refusal and leaks nothing through a foreign year", async () => {
    const { a, b } = await fixture();
    mockedIdentity.mockResolvedValue(ownerA);
    const crossed = await GET(get(), params({ businessId: b.business.id, yearId: b.year.id }));
    expect({ status: crossed.status, body: await crossed.json() }).toMatchObject({ status: 404, body: { error: { code: "BUSINESS_ACCESS_DENIED" } } });
    const crossedWrite = await POST(post({ action: "stock", closingPence: 100 }), params({ businessId: b.business.id, yearId: b.year.id }));
    expect(crossedWrite.status).toBe(404);

    const smuggled = await GET(get(), params({ businessId: a.business.id, yearId: b.year.id }));
    const text = await smuggled.text();
    expect(smuggled.status).toBe(404);
    expect(JSON.parse(text)).toEqual({ error: { code: "YEAR_NOT_FOUND", message: expect.any(String) } });
    for (const leak of [b.year.id, b.business.id, "Year end B"]) expect(text).not.toContain(leak);
    const smuggledWrite = await POST(post({ action: "stock", closingPence: 100 }), params({ businessId: a.business.id, yearId: b.year.id }));
    expect(smuggledWrite.status).toBe(404);
    expect(await getPersistenceContext().yearEndRepository.getAnswer(b.business.id, b.year.id, "stock")).toBeNull();
  });

  it("refuses each action without its capability, an outsider and an anonymous caller", async () => {
    const { a } = await fixture();
    const ids = params({ businessId: a.business.id, yearId: a.year.id });
    mockedIdentity.mockResolvedValue(ownerA);

    denied.add("read_finance");
    expect((await GET(get(), ids)).status).toBe(403);
    denied.clear();
    denied.add("edit_finance");
    expect((await POST(post({ action: "stock", closingPence: 100 }), ids)).status).toBe(403);
    expect((await POST(post({ action: "opening_position", input: { bank: [] } }), ids)).status).toBe(403);
    denied.clear();
    denied.add("approve_filing");
    expect((await POST(post({ action: "approve" }), ids)).status).toBe(403);
    denied.clear();
    denied.add("unlock_period");
    expect((await POST(post({ action: "reopen", reason: "A reason" }), ids)).status).toBe(403);
    denied.clear();

    mockedIdentity.mockResolvedValue(identity("outsider"));
    expect((await GET(get(), ids)).status).toBe(404);
    expect((await POST(post({ action: "stock", closingPence: 100 }), ids)).status).toBe(404);
    mockedIdentity.mockResolvedValue(null);
    expect((await GET(get(), ids)).status).toBe(401);
    expect((await POST(post({ action: "approve" }), ids)).status).toBe(401);
  });

  it("answers an unfinished year with the open questions, a reopen of an unapproved year with a conflict, and bad bodies with 400", async () => {
    const { a } = await fixture();
    const ids = params({ businessId: a.business.id, yearId: a.year.id });
    mockedIdentity.mockResolvedValue(ownerA);

    const refused = await POST(post({ action: "approve" }), ids);
    expect(refused.status).toBe(409);
    expect(await refused.json()).toMatchObject({ error: { code: "CHECKS_OPEN", open: expect.arrayContaining([expect.objectContaining({ key: "stock_entered" })]) } });
    expect(await getPersistenceContext().ledgerStore.isLocked(a.business.id, "2026-06-01")).toBe(false);

    expect((await POST(post({ action: "reopen", reason: "Why not" }), ids)).status).toBe(409);
    expect((await POST(post({ action: "reopen" }), ids)).status).toBe(400);
    expect((await POST(post({ action: "stock", closingPence: -5 }), ids)).status).toBe(400);
    expect((await POST(post({ action: "no_such_action" }), ids)).status).toBe(400);
    expect((await POST(post("not json"), ids)).status).toBe(400);
    expect((await POST(post([1, 2]), ids)).status).toBe(400);
  });
});
