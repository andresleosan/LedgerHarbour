import { describe, expect, it } from "vitest";

import { messages } from "../../../src/i18n/config";
import { registration } from "../../../src/modules/sales/registration";
import { defaultProfile } from "../../../src/modules/profile/contract";

describe("sales registration", () => {
  it("offers the three open item sources, the close check and one navigation item", () => {
    expect(registration.openItemSources.map((source) => source.source)).toEqual(["sales_invoice", "takings", "settlement"]);
    expect(registration.closeChecks.map((check) => check.key)).toEqual(["unpaid_customers_confirmed"]);
    expect(registration.inboxSources).toHaveLength(1);
    const [nav] = registration.navItems;
    expect(nav).toMatchObject({ key: "sales", href: "/sales" });
    expect(nav.visible(defaultProfile())).toBe(true);
    for (const locale of ["en", "es"] as const) expect((messages[locale].sales as { nav: { sales: string } }).nav.sales.length).toBeGreaterThan(0);
  });
});
