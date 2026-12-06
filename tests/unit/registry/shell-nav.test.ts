import { describe, expect, it } from "vitest";

import { createDefaultProfileReader } from "../../../src/modules/profile/contract";
import { emptyRegistration } from "../../../src/modules/registry/contract";
import { shellNavForBusinesses } from "../../../src/modules/registry/shell-nav";
import type { BusinessId } from "../../../src/modules/tenancy/types";

const business = "business-1" as BusinessId;
const item = (key: string, order: number, mobile: boolean, visible = true) => ({ key, href: `/${key}`, labelKey: "statementImport.reasons.PERIOD_LOCKED", icon: "year", order, mobile, visible: () => visible });

describe("shellNavForBusinesses", () => {
  it("reads nothing and returns nothing while no workstream registers an item", async () => {
    expect(await shellNavForBusinesses([business], createDefaultProfileReader(), "2026-06-01", emptyRegistration())).toEqual({});
  });

  it("keeps only visible items, resolves labels to plain data and caps the mobile flag at five", async () => {
    const source = { ...emptyRegistration(), navItems: [item("a", 1, true), item("hidden", 2, true, false), ...["b", "c", "d", "e", "f"].map((key, index) => item(key, 3 + index, true))] };
    const result = await shellNavForBusinesses([business], createDefaultProfileReader(), "2026-06-01", source);
    const items = result[business];
    expect(items.map((entry) => entry.key)).toEqual(["a", "b", "c", "d", "e", "f"]);
    expect(items.filter((entry) => entry.mobile)).toHaveLength(5);
    expect(items[0].label.en).not.toBe("statementImport.reasons.PERIOD_LOCKED");
    expect(JSON.parse(JSON.stringify(items))).toEqual(items);
  });
});
