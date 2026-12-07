import { describe, expect, it } from "vitest";

import { createBusiness, createInMemoryOnboardingRepository } from "../../../src/modules/tenancy/business-service";
import { listOwnBusinessRequests } from "../../../src/modules/tenancy/own-business-requests";
import type { UserId } from "../../../src/modules/tenancy/types";
import { createApprovedBusiness } from "../../helpers/business-fixtures";

const user = (value: string) => value as UserId;

describe("listOwnBusinessRequests", () => {
  it("lists the pending requests of the visitor and not those of another user", async () => {
    const repository = createInMemoryOnboardingRepository();
    const mine = await createBusiness({ name: "Harbour Books" }, user("owner-1"), repository);
    await createBusiness({ name: "Someone Else Ltd" }, user("owner-2"), repository);

    await expect(listOwnBusinessRequests(user("owner-1"), repository)).resolves.toEqual([
      { id: mine.id, name: "Harbour Books", status: "pending" },
    ]);
  });

  it("does not list an approved business", async () => {
    const repository = createInMemoryOnboardingRepository();
    await createApprovedBusiness(repository, "Approved Ltd", user("owner-1"));

    await expect(listOwnBusinessRequests(user("owner-1"), repository)).resolves.toEqual([]);
  });

  it("lists a rejected request", async () => {
    const repository = createInMemoryOnboardingRepository();
    const created = await createBusiness({ name: "Turned Down Ltd" }, user("owner-1"), repository);
    await repository.updateBusinessLifecycle(created.id, { status: "rejected" });

    await expect(listOwnBusinessRequests(user("owner-1"), repository)).resolves.toEqual([
      { id: created.id, name: "Turned Down Ltd", status: "rejected" },
    ]);
  });
});
