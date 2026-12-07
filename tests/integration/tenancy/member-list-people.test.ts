import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { GET as listMembersRoute } from "../../../src/app/api/businesses/[businessId]/members/[membershipId]/route";
import { clearCurrentIdentity, setCurrentIdentity } from "../../../src/modules/auth/session";
import { defaultOnboardingRepository } from "../../../src/modules/tenancy/business-service";
import { createApprovedBusiness } from "../../helpers/business-fixtures";

const identity = (id: string) => ({ providerUserId: id, email: `${id}@example.com`, displayName: id, emailVerified: true });
const contextFor = (businessId: string) => ({ params: Promise.resolve({ businessId, membershipId: "list" }) });

type Listed = { userId: string; role: string; email: string | null; isSelf: boolean; capabilities: string[] };

async function addMember(businessId: never, id: string, role: "administrator" | "general_admin" | "accountant" | "viewer") {
  const userId = await defaultOnboardingRepository.upsertUser(identity(id));
  await defaultOnboardingRepository.createMembership({ membershipId: `membership-${id}`, userId, businessId, role, isActive: true, status: "active" });
}

describe("member list carries addresses only for people the caller may act on", () => {
  let businessId: never;

  beforeEach(async () => {
    process.env.AUTH_MODE = "firebase";
    defaultOnboardingRepository.businesses.clear();
    defaultOnboardingRepository.memberships.splice(0);
    defaultOnboardingRepository.categories.splice(0);
    defaultOnboardingRepository.joinRequests.splice(0);
    defaultOnboardingRepository.auditEvents.splice(0);
    const created = await createApprovedBusiness(defaultOnboardingRepository, "People Books", identity("owner"));
    businessId = created.id as never;
    await addMember(businessId, "manager", "general_admin");
    await addMember(businessId, "bookkeeper", "administrator");
    await addMember(businessId, "accountant", "accountant");
    await addMember(businessId, "viewer", "viewer");
  });

  afterEach(async () => clearCurrentIdentity());

  async function listAs(id: string) {
    await setCurrentIdentity(identity(id));
    return listMembersRoute(new Request("http://localhost"), contextFor(businessId));
  }
  const byRole = (rows: Listed[], role: string) => rows.find((row) => row.role === role)!;

  it("shows the owner every address and marks exactly one row as the caller's own", async () => {
    const response = await listAs("owner");
    expect(response.status).toBe(200);
    const rows = await response.json() as Listed[];
    expect(rows).toHaveLength(5);
    for (const row of rows) expect(row.email).toEqual(expect.stringMatching(/^[a-z]+@example\.com$/));
    expect(byRole(rows, "owner_admin").email).toBe("owner@example.com");
    expect(byRole(rows, "accountant").email).toBe("accountant@example.com");
    expect(rows.filter((row) => row.isSelf)).toHaveLength(1);
    expect(byRole(rows, "owner_admin").isSelf).toBe(true);
  });

  it("shows a manager their own address and the bookkeepers they can remove, nobody else's", async () => {
    const rows = await (await listAs("manager")).json() as Listed[];
    expect(byRole(rows, "general_admin")).toMatchObject({ isSelf: true, email: "manager@example.com" });
    expect(byRole(rows, "administrator").email).toBe("bookkeeper@example.com");
    expect(byRole(rows, "owner_admin").email).toBeNull();
    expect(byRole(rows, "accountant").email).toBeNull();
    expect(byRole(rows, "viewer").email).toBeNull();
    expect(JSON.stringify(rows)).not.toContain("owner@example.com");
    expect(JSON.stringify(rows)).not.toContain("accountant@example.com");
    expect(rows.filter((row) => row.isSelf)).toHaveLength(1);
  });

  it("still refuses a bookkeeper, an accountant, a viewer and a stranger, and leaks no address", async () => {
    for (const id of ["bookkeeper", "accountant", "viewer", "stranger"]) {
      const response = await listAs(id);
      expect([403, 404]).toContain(response.status);
      const text = await response.text();
      expect(text).not.toContain("@example.com");
      expect(text).toContain("error");
    }
    expect((await listAs("bookkeeper")).status).toBe(403);
    expect((await (await listAs("bookkeeper")).json() as { error: { code: string } }).error.code).toBe("INSUFFICIENT_CAPABILITY");
  });

  it("adds nothing but email and isSelf to the existing fields", async () => {
    const rows = await (await listAs("owner")).json() as Array<Record<string, unknown>>;
    const allowed = new Set(["membershipId", "userId", "businessId", "role", "isActive", "status", "createdAt", "updatedAt", "version", "capabilities", "email", "isSelf"]);
    for (const row of rows) for (const key of Object.keys(row)) expect(allowed.has(key), key).toBe(true);
    expect(rows.every((row) => "email" in row && "isSelf" in row)).toBe(true);
  });
});
