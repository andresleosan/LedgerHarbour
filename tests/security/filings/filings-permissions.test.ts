import { beforeEach, describe, expect, it, vi } from "vitest";

import type { AuthIdentity } from "../../../src/modules/auth/auth-provider";
import { getCurrentIdentity } from "../../../src/modules/auth/session";
import type { Capability } from "../../../src/modules/permissions/capabilities";
import type { Membership } from "../../../src/modules/tenancy/types";

const denied = new Set<Capability>();

vi.mock("../../../src/modules/permissions/authorize", async (importOriginal) => {
  const original = await importOriginal<typeof import("../../../src/modules/permissions/authorize")>();
  return {
    ...original,
    requireCapability: (membership: Membership, capability: Capability) => {
      if (denied.has(capability)) throw new original.AuthorizationError("CAPABILITY_REQUIRED", "Capability required");
      return original.requireCapability(membership, capability);
    },
  };
});
vi.mock("../../../src/modules/auth/session", () => ({ getCurrentIdentity: vi.fn() }));

import { GET as listRoute } from "../../../src/app/api/businesses/[businessId]/filings/route";
import { GET as distributionsGet, POST as distributionsPost } from "../../../src/app/api/businesses/[businessId]/filings/distributions/route";
import { GET as handoffRoute } from "../../../src/app/api/businesses/[businessId]/filings/handoff/route";
import { GET as inputsGet, PUT as inputsPut } from "../../../src/app/api/businesses/[businessId]/filings/inputs/route";
import { GET as packsGet, POST as packsPost } from "../../../src/app/api/businesses/[businessId]/filings/packs/route";
import { GET as packGet } from "../../../src/app/api/businesses/[businessId]/filings/packs/[packId]/route";
import { POST as approvePost } from "../../../src/app/api/businesses/[businessId]/filings/packs/[packId]/approve/route";
import { GET as downloadGet } from "../../../src/app/api/businesses/[businessId]/filings/packs/[packId]/download/route";
import { POST as filedPost } from "../../../src/app/api/businesses/[businessId]/filings/packs/[packId]/filed/route";
import { POST as paidPost } from "../../../src/app/api/businesses/[businessId]/filings/packs/[packId]/paid/route";
import { resetPersistenceContextForTests } from "../../../src/modules/persistence/repository-factory";
import { defaultOnboardingRepository } from "../../../src/modules/tenancy/business-service";
import { createApprovedBusiness } from "../../helpers/business-fixtures";

const identity = (name: string): AuthIdentity => ({ provider: "firebase", providerUserId: `filings-${name}`, email: `filings-${name}@example.com`, displayName: name, emailVerified: true });
const ownerA = identity("owner-a");
const ownerB = identity("owner-b");
const params = <T extends object>(value: T) => ({ params: Promise.resolve(value) });
const get = (query = "") => new Request(`http://localhost/api${query}`);
const send = (body: unknown, method = "POST") => new Request("http://localhost/api", { method, headers: { "content-type": "application/json" }, body: JSON.stringify(body) });

async function fixture() {
  delete process.env.PERSISTENCE_MODE;
  await resetPersistenceContextForTests();
  const stamp = `${Date.now()}-${Math.random()}`;
  const a = await createApprovedBusiness(defaultOnboardingRepository, `Filings A ${stamp}`, ownerA);
  const b = await createApprovedBusiness(defaultOnboardingRepository, `Filings B ${stamp}`, ownerB);
  return { a: { businessId: a.id }, b: { businessId: b.id } };
}

beforeEach(() => denied.clear());

describe("filing routes: authorisation", () => {
  const mockedIdentity = vi.mocked(getCurrentIdentity);

  /** Every route of the filings area, called against one business. */
  const everyRoute = (target: { businessId: string }) => [
    listRoute(get(), params(target)),
    packsGet(get(), params(target)),
    packsPost(send({ kind: "gst_return", periodKey: "2026-Q4" }), params(target)),
    packGet(get(), params({ ...target, packId: "any" })),
    downloadGet(get("?format=pdf"), params({ ...target, packId: "any" })),
    approvePost(send({}), params({ ...target, packId: "any" })),
    filedPost(send({ filedOn: "2026-12-01" }), params({ ...target, packId: "any" })),
    paidPost(send({ paidOn: "2026-12-01" }), params({ ...target, packId: "any" })),
    inputsGet(get("?yearId=any"), params(target)),
    inputsPut(send({ yearId: "any", key: "assessment", value: {} }, "PUT"), params(target)),
    handoffRoute(get("?yearId=any"), params(target)),
    distributionsGet(get(), params(target)),
    distributionsPost(send({ date: "2026-06-01", shareholderName: "A Holder", amountPence: 100 }), params(target)),
  ];

  it("gives a member of A asking for B the same refusal on every route and leaks nothing", async () => {
    const { b } = await fixture();
    mockedIdentity.mockResolvedValue(ownerA);
    for (const refusal of await Promise.all(everyRoute(b))) {
      expect(refusal.status).toBe(404);
      expect((await refusal.json() as { error: { code: string } }).error.code).toBe("BUSINESS_ACCESS_DENIED");
    }
  });

  it("serves the owner of A the list and refuses a pack that is not there", async () => {
    const { a } = await fixture();
    mockedIdentity.mockResolvedValue(ownerA);
    const list = await listRoute(get("?from=2026-01-01&to=2026-12-31"), params(a));
    expect(list.status).toBe(200);
    expect(Array.isArray((await list.json() as { rows: unknown[] }).rows)).toBe(true);
    expect((await packGet(get(), params({ ...a, packId: "missing" }))).status).toBe(404);
    expect((await packsPost(send({ kind: "nonsense", periodKey: "2026" }), params(a))).status).toBe(400);
    expect((await inputsPut(send({ yearId: "x", key: "not_a_known_key", value: {} }, "PUT"), params(a))).status).toBe(400);
    expect((await listRoute(get("?from=nope"), params(a))).status).toBe(400);
  });

  it("refuses a member without the capability and an anonymous caller", async () => {
    const { a } = await fixture();
    mockedIdentity.mockResolvedValue(ownerA);
    denied.add("read_finance");
    for (const response of [await listRoute(get(), params(a)), await packsGet(get(), params(a)), await packGet(get(), params({ ...a, packId: "x" })), await downloadGet(get("?format=csv"), params({ ...a, packId: "x" })), await handoffRoute(get("?yearId=x"), params(a))]) {
      expect(response.status).toBe(403);
    }
    denied.clear();
    denied.add("edit_finance");
    for (const response of [await packsPost(send({ kind: "gst_return", periodKey: "2026-Q4" }), params(a)), await filedPost(send({ filedOn: "2026-12-01" }), params({ ...a, packId: "x" })), await paidPost(send({ paidOn: "2026-12-01" }), params({ ...a, packId: "x" })), await inputsPut(send({ yearId: "x", key: "assessment", value: {} }, "PUT"), params(a))]) {
      expect(response.status).toBe(403);
    }
    denied.clear();
    denied.add("edit_finance");
    expect((await distributionsPost(send({ date: "2026-06-01", shareholderName: "A Holder", amountPence: 100 }), params(a))).status).toBe(403);
    denied.clear();
    const recorded = await distributionsPost(send({ date: "2026-06-01", shareholderName: "A Holder", amountPence: 100 }), params(a));
    expect(recorded.status).toBe(201);
    expect((await recorded.json() as { notice: string }).notice).toContain("voucher");
    expect((await distributionsPost(send({ date: "bad", shareholderName: "A Holder", amountPence: 100 }), params(a))).status).toBe(400);
    denied.add("approve_filing");
    expect((await approvePost(send({}), params({ ...a, packId: "x" }))).status).toBe(403);
    denied.clear();
    mockedIdentity.mockResolvedValue(null);
    for (const response of await Promise.all(everyRoute(a))) expect(response.status).toBe(401);
  });
});
