import { describe, expect, it } from "vitest";

import {
  createBusinessRequest,
  createInMemoryOnboardingRepository,
} from "../../../src/modules/tenancy/business-service";
import { createInMemoryPlatformRepository } from "../../../src/modules/platform/platform-service";
import { createInMemoryProjectRepository } from "../../../src/modules/projects/project-service";
import { getPlatformSummary } from "../../../src/modules/platform/platform-summary";
import type { UserId } from "../../../src/modules/tenancy/types";

const user = (value: string) => value as UserId;

describe("platform summary requesters", () => {
  it("maps each business requester id to an email and leaves out a user it cannot find", async () => {
    const tenancy = createInMemoryOnboardingRepository();
    const platform = createInMemoryPlatformRepository();
    const projectRepository = createInMemoryProjectRepository();
    platform.addMember({ id: "platform-1", userId: user("platform-admin"), normalizedEmail: "platform@example.com" });

    const known = await tenancy.upsertUser({
      provider: "firebase",
      providerUserId: "firebase-owner",
      email: "Owner@Example.com",
      displayName: "Owner",
      emailVerified: true,
    });
    const first = await createBusinessRequest({ name: "Mapped Harbour" }, known, tenancy);
    const second = await createBusinessRequest({ name: "Unmapped Harbour" }, user("user-with-no-record"), tenancy);

    const summary = await getPlatformSummary(user("platform-admin"), { tenancyRepository: tenancy, platformRepository: platform, projectRepository });

    expect(summary.requesters).toEqual({ [known]: "owner@example.com" });
    expect(summary.businesses.find((business) => business.id === first.id)?.requesterId).toBe(known);
    expect(summary.requesters[second.id]).toBeUndefined();
    expect(summary.requesters["user-with-no-record"]).toBeUndefined();
  });
});
