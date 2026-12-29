import { describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({
  useSearchParams: () => new URLSearchParams(),
  usePathname: () => "/business/b1/settings/members",
  useRouter: () => ({ replace: () => {}, push: () => {}, refresh: () => {} }),
}));

const { rowActions } = await import("../../../src/app/(app)/business/[businessId]/settings/members/MembersView");

const ownerCaps = ["invite_members"];

describe("member row actions (plan 10.2)", () => {
  it("shows yourself no action", () => {
    expect(rowActions({ role: "owner_admin", capabilities: ownerCaps, isSelf: true })).toEqual([]);
    expect(rowActions({ role: "general_admin", capabilities: [], isSelf: true })).toEqual([]);
  });

  it("gives the owner Remove access, Make manager and Transfer on a bookkeeper", () => {
    expect(rowActions({ role: "administrator", isSelf: false, capabilities: ["set_general_admin", "remove_administrator", "transfer_ownership", ...ownerCaps] }))
      .toEqual(["remove", "makeManager", "transfer"]);
  });

  it("gives a manager only Remove access on a bookkeeper", () => {
    expect(rowActions({ role: "administrator", isSelf: false, capabilities: ["remove_administrator"] }))
      .toEqual(["remove"]);
  });

  it("gives the owner Remove access and Transfer ownership on a manager", () => {
    expect(rowActions({ role: "general_admin", isSelf: false, capabilities: ["remove_general_admin", "transfer_ownership", ...ownerCaps] }))
      .toEqual(["remove", "transfer"]);
  });

  it("gives the owner Remove access on an accountant or a viewer, and a manager nothing", () => {
    for (const role of ["accountant", "viewer"] as const) {
      expect(rowActions({ role, isSelf: false, capabilities: ownerCaps })).toEqual(["remove"]);
      expect(rowActions({ role, isSelf: false, capabilities: [] })).toEqual([]);
    }
  });

  it("shows nothing else", () => {
    expect(rowActions({ role: "owner_admin", isSelf: false, capabilities: ownerCaps })).toEqual([]);
    expect(rowActions({ role: "general_admin", isSelf: false, capabilities: [] })).toEqual([]);
  });
});
