import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const viewPath = new URL(
  "../../../src/app/(app)/business/[businessId]/settings/members/MembersView.tsx",
  import.meta.url,
);

describe("membership settings member identifiers", () => {
  it("uses membershipId for mutation routes and ownership transfer targets", () => {
    const source = readFileSync(viewPath, "utf8");

    expect(source).toContain("membershipId: string");
    expect(source).toContain("encodeURIComponent(member.membershipId)");
    expect(source).toContain("targetMembershipId: transferTarget.membershipId");
    expect(source).not.toContain("encodeURIComponent(member.userId)");
    expect(source).not.toContain("targetMembershipId: transferTarget.userId");
  });
});
