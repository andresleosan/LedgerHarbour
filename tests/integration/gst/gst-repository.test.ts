import { describe, expect, it } from "vitest";

import { createTestDatabase } from "../../../src/db/test-database";
import { createMemoryGstRepository, createPostgresGstRepository, type GstRepository, type NewGstAdjustment } from "../../../src/modules/gst/repository";
import { createPostgresOnboardingRepository } from "../../../src/modules/tenancy/postgres-tenancy-repository";
import type { BusinessId, UserId } from "../../../src/modules/tenancy/types";
import { createApprovedBusiness } from "../../helpers/business-fixtures";

const adjustment = (businessId: BusinessId, createdBy: UserId | null, overrides: Partial<NewGstAdjustment> = {}): NewGstAdjustment => ({
  businessId, originalPeriodFrom: "2026-01-01", originalPeriodTo: "2026-03-31", description: "Missed claim", gstEffectPence: -25_000, box: 7,
  route: "current_return", carriedPeriodFrom: "2026-04-01", carriedPeriodTo: "2026-06-30", disclosure: {}, journalEntryId: null, createdBy, ...overrides,
});

/** The same checks run against both implementations (NFR-2). */
async function exercise(repository: GstRepository, businessId: BusinessId, otherBusinessId: BusinessId, createdBy: UserId | null) {
  const carried = await repository.add(adjustment(businessId, createdBy));
  expect(carried).toMatchObject({ gstEffectPence: -25_000, route: "current_return", reportedOn: null, carriedPeriodFrom: "2026-04-01", box: 7 });
  const disclosure = await repository.add(adjustment(businessId, createdBy, {
    route: "revenue_jersey", gstEffectPence: 25_001, box: 6, carriedPeriodFrom: null, carriedPeriodTo: null,
    disclosure: { status: "awaiting_revenue_jersey", figureInBooksPence: 5_000 },
  }));
  expect(disclosure.disclosure).toEqual({ status: "awaiting_revenue_jersey", figureInBooksPence: 5_000 });
  expect(disclosure.gstEffectPence).toBe(25_001);
  expect(await repository.list(businessId)).toHaveLength(2);
  expect((await repository.list(businessId, { route: "revenue_jersey" })).map((row) => row.id)).toEqual([disclosure.id]);
  expect(await repository.list(otherBusinessId)).toEqual([]);

  expect(await repository.markReported(otherBusinessId, disclosure.id, "2026-07-01")).toBeNull();
  expect(await repository.markReported(businessId, carried.id, "2026-07-01")).toBeNull();
  expect(await repository.markReported(businessId, disclosure.id, "2026-07-01")).toMatchObject({ reportedOn: "2026-07-01" });
}

describe("GstRepository", () => {
  it("memory", async () => {
    await exercise(createMemoryGstRepository(), "b1" as BusinessId, "b2" as BusinessId, null);
  });

  it("postgres", async () => {
    const database = await createTestDatabase();
    try {
      const tenancy = createPostgresOnboardingRepository(database.db);
      const owner = { providerUserId: "gst-owner", email: "gst-owner@example.com", displayName: "Gst owner", emailVerified: true };
      const other = { providerUserId: "gst-other", email: "gst-other@example.com", displayName: "Gst other", emailVerified: true };
      const business = await createApprovedBusiness(tenancy, "GST Books A", owner);
      const otherBusiness = await createApprovedBusiness(tenancy, "GST Books B", other);
      const ownerId = await tenancy.upsertUser(owner);
      await exercise(createPostgresGstRepository(database.db), business.id, otherBusiness.id, ownerId);
    } finally {
      await database.close();
    }
  }, 60_000);
});
