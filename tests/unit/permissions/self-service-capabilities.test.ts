import { describe, expect, it } from "vitest";

import { can } from "../../../src/modules/permissions/authorize";
import type { Capability } from "../../../src/modules/permissions/capabilities";
import type { MembershipRole } from "../../../src/modules/permissions/roles";

const added: Capability[] = ["approve_filing", "unlock_period", "raw_journal", "manage_payroll", "read_payroll_identifiers"];

const expected: Record<MembershipRole, Capability[]> = {
  owner_admin: added,
  general_admin: ["manage_payroll"],
  administrator: ["manage_payroll"],
  accountant: ["raw_journal"],
  viewer: [],
};

describe("capabilities added by the self-service plan (CTL-1)", () => {
  it.each(Object.entries(expected).flatMap(([role, allowed]) => added.map((capability) => ({ role: role as MembershipRole, capability, allowed: allowed.includes(capability) }))))(
    "$role -> $capability is $allowed",
    ({ role, capability, allowed }) => {
      expect(can(role, capability)).toBe(allowed);
    },
  );

  it("lets the accountant and the viewer read finance and nobody but the owner edit it", () => {
    expect(can("accountant", "read_finance")).toBe(true);
    expect(can("viewer", "read_finance")).toBe(true);
    expect(can("accountant", "edit_finance")).toBe(false);
    expect(can("viewer", "edit_finance")).toBe(false);
  });
});
