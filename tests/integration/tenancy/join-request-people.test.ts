import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { GET as getJoinRequestsRoute } from "../../../src/app/api/businesses/[businessId]/join-requests/route";
import { clearCurrentIdentity, setCurrentIdentity } from "../../../src/modules/auth/session";
import { createOnboardingServices, defaultOnboardingRepository } from "../../../src/modules/tenancy/business-service";
import { createApprovedBusiness } from "../../helpers/business-fixtures";

const identity = (id: string) => ({ providerUserId: id, email: `${id}@example.com`, displayName: id, emailVerified: true });
const contextFor = (businessId: string) => ({ params: Promise.resolve({ businessId }) });

describe("join request list carries the requester's address for reviewers only", () => {
  let businessId: string;

  beforeEach(async () => {
    process.env.AUTH_MODE = "firebase";
    defaultOnboardingRepository.businesses.clear();
    defaultOnboardingRepository.memberships.splice(0);
    defaultOnboardingRepository.categories.splice(0);
    defaultOnboardingRepository.joinRequests.splice(0);
    defaultOnboardingRepository.auditEvents.splice(0);
    const created = await createApprovedBusiness(defaultOnboardingRepository, "Request Books", identity("owner"));
    businessId = created.id;
    await createOnboardingServices(defaultOnboardingRepository).requestMembership({ businessId: created.id, requestedRole: "administrator" }, identity("applicant"));
  });

  afterEach(async () => clearCurrentIdentity());

  it("gives the owner the pending request with the requester's email", async () => {
    await setCurrentIdentity(identity("owner"));
    const response = await getJoinRequestsRoute(new Request("http://localhost"), contextFor(businessId));
    expect(response.status).toBe(200);
    const rows = await response.json() as Array<{ requesterEmail: string | null; status: string }>;
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ status: "pending", requesterEmail: "applicant@example.com" });
  });

  it("adds no requesterEmail to the applicant's own list (?mine=true)", async () => {
    await setCurrentIdentity(identity("applicant"));
    const response = await getJoinRequestsRoute(new Request("http://localhost?mine=true"), contextFor(businessId));
    expect(response.status).toBe(200);
    const rows = await response.json() as Array<Record<string, unknown>>;
    expect(rows).toHaveLength(1);
    expect("requesterEmail" in rows[0]).toBe(false);
  });

  it("still refuses a bookkeeper, a viewer and a stranger without leaking an address", async () => {
    const bookkeeperId = await defaultOnboardingRepository.upsertUser(identity("bookkeeper"));
    await defaultOnboardingRepository.createMembership({ membershipId: "m-bk", userId: bookkeeperId, businessId: businessId as never, role: "administrator", isActive: true, status: "active" });
    const viewerId = await defaultOnboardingRepository.upsertUser(identity("viewer"));
    await defaultOnboardingRepository.createMembership({ membershipId: "m-vw", userId: viewerId, businessId: businessId as never, role: "viewer", isActive: true, status: "active" });
    for (const id of ["bookkeeper", "viewer", "stranger"]) {
      await setCurrentIdentity(identity(id));
      const response = await getJoinRequestsRoute(new Request("http://localhost"), contextFor(businessId));
      expect([403, 404]).toContain(response.status);
      expect(await response.text()).not.toContain("applicant@example.com");
    }
  });
});
