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
    expect(rowActions({ role: "owner_admin", capabilities: ownerCaps, isSelf: true })).toEqual({ visible: [], more: [] });
    expect(rowActions({ role: "general_admin", capabilities: [], isSelf: true })).toEqual({ visible: [], more: [] });
  });

  it("gives the owner Make manager and Remove access on a bookkeeper, Transfer behind More", () => {
    expect(rowActions({ role: "administrator", isSelf: false, capabilities: ["set_general_admin", "remove_administrator", "transfer_ownership", ...ownerCaps] }))
      .toEqual({ visible: ["makeManager", "remove"], more: ["transfer"] });
  });

  it("gives a manager only Remove access on a bookkeeper", () => {
    expect(rowActions({ role: "administrator", isSelf: false, capabilities: ["remove_administrator"] }))
      .toEqual({ visible: ["remove"], more: [] });
  });

  it("gives the owner Remove access and Transfer ownership on a manager", () => {
    expect(rowActions({ role: "general_admin", isSelf: false, capabilities: ["remove_general_admin", "transfer_ownership", ...ownerCaps] }))
      .toEqual({ visible: ["remove", "transfer"], more: [] });
  });

  it("gives the owner Remove access on an accountant or a viewer, and a manager nothing", () => {
    for (const role of ["accountant", "viewer"] as const) {
      expect(rowActions({ role, isSelf: false, capabilities: ownerCaps })).toEqual({ visible: ["remove"], more: [] });
      expect(rowActions({ role, isSelf: false, capabilities: [] })).toEqual({ visible: [], more: [] });
    }
  });

  it("shows nothing else", () => {
    expect(rowActions({ role: "owner_admin", isSelf: false, capabilities: ownerCaps })).toEqual({ visible: [], more: [] });
    expect(rowActions({ role: "general_admin", isSelf: false, capabilities: [] })).toEqual({ visible: [], more: [] });
  });
});
