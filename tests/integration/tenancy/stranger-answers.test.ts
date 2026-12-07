import { describe, expect, it } from "vitest";

import { createInMemoryOnboardingRepository } from "../../../src/modules/tenancy/business-service";
import { createMembershipService, MEMBERSHIP_ERROR_CODES } from "../../../src/modules/tenancy/membership-service";
import { createInMemoryPlatformRepository } from "../../../src/modules/platform/platform-service";
import { createInMemoryProjectRepository, createProjectService, PROJECT_ERROR_CODES } from "../../../src/modules/projects/project-service";
import type { UserId } from "../../../src/modules/tenancy/types";
import { createApprovedBusiness } from "../../helpers/business-fixtures";

const user = (value: string) => value as UserId;

/** What each membership state is told by the member routes: "not found" unless the person is an active member. */
const STATES = [
  { status: "pending", isActive: false },
  { status: "revoked", isActive: false },
  { status: "suspended", isActive: false },
] as const;

describe("what a person who is not an active member is told", () => {
  it.each(STATES)("a $status member gets 'not found' from the membership routes, as for a business that does not exist", async ({ status, isActive }) => {
    const tenancy = createInMemoryOnboardingRepository();
    const created = await createApprovedBusiness(tenancy, "Stranger Harbour", user("owner"));
    const target = await tenancy.createMembership({ membershipId: "membership-target", userId: user("target"), businessId: created.id, role: "administrator", isActive: true, status: "active" });
    await tenancy.createMembership({ membershipId: "membership-actor", userId: user("actor"), businessId: created.id, role: "administrator", isActive, status });
    const service = createMembershipService(tenancy);

    for (const call of [
      () => service.listMemberships(created.id, user("actor")),
      () => service.setGeneralAdmin({ businessId: created.id, membershipId: target.membershipId }, user("actor")),
      () => service.removeAdministrator({ businessId: created.id, membershipId: target.membershipId }, user("actor")),
      () => service.transferOwnership({ businessId: created.id, targetMembershipId: target.membershipId, confirmationName: "Stranger Harbour", reauthenticatedAt: new Date().toISOString() }, user("actor")),
    ]) {
      await expect(call()).rejects.toMatchObject({ code: MEMBERSHIP_ERROR_CODES.MEMBER_NOT_FOUND });
    }
    await expect(service.listMemberships("no-such-business" as never, user("actor"))).rejects.toMatchObject({ code: MEMBERSHIP_ERROR_CODES.MEMBER_NOT_FOUND });
  });

  it.each(STATES)("a $status member gets 'not found' from the membership routes of a suspended business too", async ({ status, isActive }) => {
    const tenancy = createInMemoryOnboardingRepository();
    const created = await createApprovedBusiness(tenancy, "Stopped Harbour", user("owner"));
    await tenancy.createMembership({ membershipId: "membership-actor", userId: user("actor"), businessId: created.id, role: "administrator", isActive, status });
    tenancy.businesses.get(created.id)!.status = "suspended";
    tenancy.businesses.get(created.id)!.isActive = false;
    const service = createMembershipService(tenancy);

    await expect(service.listMemberships(created.id, user("actor"))).rejects.toMatchObject({ code: MEMBERSHIP_ERROR_CODES.MEMBER_NOT_FOUND });
    // An active member of the same business is told what is wrong.
    await expect(service.listMemberships(created.id, user("owner"))).rejects.toMatchObject({ code: MEMBERSHIP_ERROR_CODES.INACTIVE_BUSINESS });
  });

  it("an active member without the capability is still refused, not told 'not found'", async () => {
    const tenancy = createInMemoryOnboardingRepository();
    const created = await createApprovedBusiness(tenancy, "Capability Harbour", user("owner"));
    await tenancy.createMembership({ membershipId: "membership-admin", userId: user("admin"), businessId: created.id, role: "administrator", isActive: true, status: "active" });
    await expect(createMembershipService(tenancy).listMemberships(created.id, user("admin"))).rejects.toMatchObject({ code: MEMBERSHIP_ERROR_CODES.INSUFFICIENT_CAPABILITY });
  });

  it.each(STATES)("a $status member gets 'not found' from the project member routes", async ({ status, isActive }) => {
    const tenancy = createInMemoryOnboardingRepository();
    const platform = createInMemoryPlatformRepository();
    const projects = createInMemoryProjectRepository();
    const created = await createApprovedBusiness(tenancy, "Project Stranger Harbour", user("owner"));
    await tenancy.createMembership({ membershipId: "membership-actor", userId: user("actor"), businessId: created.id, role: "administrator", isActive, status });
    const service = createProjectService({ tenancyRepository: tenancy, projectRepository: projects, platformRepository: platform });

    await expect(service.listProjectMembers(created.id, "project-1", user("actor"))).rejects.toMatchObject({ code: PROJECT_ERROR_CODES.PROJECT_NOT_FOUND });
    await expect(service.addProjectMember(created.id, "project-1", user("actor"), { userId: user("someone"), role: "member" })).rejects.toMatchObject({ code: PROJECT_ERROR_CODES.PROJECT_NOT_FOUND });
  });
});
