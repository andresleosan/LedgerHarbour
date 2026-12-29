import { describe, expect, it } from "vitest";

import { accessForRole } from "../../../src/app/(app)/business/[businessId]/sales/access-rules";

describe("accessForRole", () => {
  it("gives the owner everything", () => {
    expect(accessForRole("owner_admin")).toEqual({ canEdit: true, canManagePayroll: true, canReadIdentifiers: true, canUnlock: true, canInvite: true });
  });
  it("lets general admins and administrators edit and run payroll but not read identifiers", () => {
    for (const role of ["general_admin", "administrator"] as const) {
      expect(accessForRole(role)).toEqual({ canEdit: true, canManagePayroll: true, canReadIdentifiers: false, canUnlock: false, canInvite: role === "general_admin" });
    }
  });
  it("keeps the accountant and the viewer read-only", () => {
    for (const role of ["accountant", "viewer"] as const) {
      expect(accessForRole(role)).toEqual({ canEdit: false, canManagePayroll: false, canReadIdentifiers: false, canUnlock: false, canInvite: false });
    }
  });
});
