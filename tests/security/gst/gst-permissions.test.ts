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

import { PATCH as reportRoute } from "../../../src/app/api/businesses/[businessId]/gst/corrections/[adjustmentId]/route";
import { GET as listCorrectionsRoute, POST as addCorrectionRoute } from "../../../src/app/api/businesses/[businessId]/gst/corrections/route";
import { GET as returnRoute } from "../../../src/app/api/businesses/[businessId]/gst/returns/route";
import { GET as schemeRoute } from "../../../src/app/api/businesses/[businessId]/gst/scheme-check/route";
import { resetPersistenceContextForTests } from "../../../src/modules/persistence/repository-factory";
import { defaultOnboardingRepository } from "../../../src/modules/tenancy/business-service";
import { createApprovedBusiness } from "../../helpers/business-fixtures";

const identity = (name: string): AuthIdentity => ({ provider: "firebase", providerUserId: `gst-${name}`, email: `gst-${name}@example.com`, displayName: name, emailVerified: true });
const ownerA = identity("owner-a");
const ownerB = identity("owner-b");
const params = <T extends object>(value: T) => ({ params: Promise.resolve(value) });
const get = (query = "") => new Request(`http://localhost/api${query}`);
const post = (body: unknown, method = "POST") => new Request("http://localhost/api", { method, headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
const correction = { originalFrom: "2026-01-01", originalTo: "2026-03-31", description: "Missed claim", gstEffectPence: 100, box: 7, date: "2026-05-10" };

async function fixture() {
  delete process.env.PERSISTENCE_MODE;
  await resetPersistenceContextForTests();
  const stamp = `${Date.now()}-${Math.random()}`;
  const a = await createApprovedBusiness(defaultOnboardingRepository, `Gst A ${stamp}`, ownerA);
  const b = await createApprovedBusiness(defaultOnboardingRepository, `Gst B ${stamp}`, ownerB);
  return { a: { businessId: a.id }, b: { businessId: b.id } };
}

beforeEach(() => denied.clear());

describe("GST API authorisation", () => {
  const mockedIdentity = vi.mocked(getCurrentIdentity);

  it("serves a member the period's boxes and creates a correction (201) that the list returns", async () => {
    const { a } = await fixture();
    mockedIdentity.mockResolvedValue(ownerA);
    const view = await returnRoute(get("?from=2026-04-01&to=2026-06-30"), params(a));
    expect(view.status).toBe(200);
    expect((await view.json() as { return: { boxes: number[] } }).return.boxes).toHaveLength(8);
    const created = await addCorrectionRoute(post(correction), params(a));
    expect(created.status).toBe(201);
    expect(await (await listCorrectionsRoute(get(), params(a))).json()).toHaveLength(1);
  });

  it("gives a member of A asking for B the same refusal on every route and leaks nothing", async () => {
    const { a, b } = await fixture();
    mockedIdentity.mockResolvedValue(ownerA);
    await addCorrectionRoute(post(correction), params(a));
    const refusals = await Promise.all([
      returnRoute(get(), params(b)),
      listCorrectionsRoute(get(), params(b)),
      addCorrectionRoute(post(correction), params(b)),
      reportRoute(post({ reportedOn: "2026-06-01" }, "PATCH"), params({ ...b, adjustmentId: "any" })),
      schemeRoute(get("?scheme=cash&date=2026-07-01"), params(b)),
    ]);
    for (const refusal of refusals) {
      expect(refusal.status).toBe(404);
      expect(await refusal.json()).toEqual({ error: { code: "BUSINESS_ACCESS_DENIED", message: "The GST request could not be completed." } });
    }
    mockedIdentity.mockResolvedValue(ownerB);
    expect(await (await listCorrectionsRoute(get(), params(b))).json()).toEqual([]);
  });

  it("a correction of A cannot be reported through B", async () => {
    const { a, b } = await fixture();
    mockedIdentity.mockResolvedValue(ownerA);
    const created = await (await addCorrectionRoute(post({ ...correction, gstEffectPence: 1_000_000 }), params(a))).json() as { id: string };
    mockedIdentity.mockResolvedValue(ownerB);
    expect((await reportRoute(post({ reportedOn: "2026-06-01" }, "PATCH"), params({ ...b, adjustmentId: created.id }))).status).toBe(404);
  });

  it("refuses a member without the capability, an anonymous caller and a malformed body", async () => {
    const { a } = await fixture();
    mockedIdentity.mockResolvedValue(ownerA);
    denied.add("read_finance");
    for (const response of [await returnRoute(get(), params(a)), await listCorrectionsRoute(get(), params(a)), await schemeRoute(get("?scheme=cash&date=2026-07-01"), params(a))]) {
      expect(response.status).toBe(403);
    }
    denied.clear();
    denied.add("edit_finance");
    expect((await addCorrectionRoute(post(correction), params(a))).status).toBe(403);
    expect((await reportRoute(post({ reportedOn: "2026-06-01" }, "PATCH"), params({ ...a, adjustmentId: "x" }))).status).toBe(403);
    denied.clear();
    expect((await addCorrectionRoute(post({ ...correction, box: 3 }), params(a))).status).toBe(400);
    expect((await returnRoute(get("?from=nope&to=2026-06-30"), params(a))).status).toBe(400);
    expect((await schemeRoute(get("?scheme=weekly&date=2026-07-01"), params(a))).status).toBe(400);
    mockedIdentity.mockResolvedValue(null);
    for (const response of [await returnRoute(get(), params(a)), await listCorrectionsRoute(get(), params(a)), await addCorrectionRoute(post(correction), params(a)), await schemeRoute(get(), params(a))]) {
      expect(response.status).toBe(401);
    }
  });
});
