import { describe, expect, it } from "vitest";

import { registry } from "@/modules/registry";
import type { ShellNavItem } from "@/modules/registry/shell-nav";
import { ACCOUNT_NAV_ITEMS, buildNavSections, navHref, placeOf, SETTINGS_LIST, SETTINGS_PAGES, SHELL_NAV_ITEMS } from "@/ui/shell/nav-model";
import { EXPECTED_SECTIONS } from "../../e2e/foundation/expected-nav";

/** The registry's items as plain data, the way shellNavForBusinesses hands them to the shell. */
function registryItems(options: { gst: boolean; employer: boolean }): ShellNavItem[] {
  const profile = { gst: { registered: options.gst }, employer: options.employer } as never;
  return registry.navItems.filter((item) => item.visible(profile)).map((item) => ({ key: item.key, href: item.href, label: { en: item.key, es: item.key }, icon: item.icon, order: item.order }));
}

const full = registryItems({ gst: true, employer: true });
const sections = buildNavSections(SHELL_NAV_ITEMS, full);

describe("buildNavSections", () => {
  it("matches the menu the browser gate walks through", () => {
    expect(sections.map((section) => ({ key: section.id, tabs: section.tabs.map((tab) => ({ key: tab.key, href: tab.href })) }))).toEqual(EXPECTED_SECTIONS);
  });

  it("holds every shell page and every visible registered page exactly once, and nothing in Other", () => {
    const keys = sections.flatMap((section) => section.tabs.map((tab) => tab.key));
    expect([...keys].sort()).toEqual([...SHELL_NAV_ITEMS, ...full].map((item) => item.key).sort());
    expect(sections.map((section) => section.id)).not.toContain("other");
  });

  it("opens a section on its first page", () => {
    for (const section of sections) expect(section.href).toBe(section.tabs[0].href);
  });

  it("drops GST and the whole Staff pay section when the profile does not call for them", () => {
    const plain = buildNavSections(SHELL_NAV_ITEMS, registryItems({ gst: false, employer: false }));
    expect(plain.map((section) => section.id)).not.toContain("payroll");
    expect(plain.find((section) => section.id === "tax")?.tabs.map((tab) => tab.key)).toEqual(["calendar", "filings", "year-end"]);
  });

  it("sends a key the shell does not know to Other, at the end", () => {
    const future: ShellNavItem = { key: "future-thing", href: "/future", label: { en: "Future", es: "Futuro" }, icon: "year", order: 500 };
    const last = buildNavSections(SHELL_NAV_ITEMS, [...full, future]).at(-1);
    expect(last).toMatchObject({ id: "other", href: "/future", label: { es: "Otros" } });
    expect(last?.tabs.map((tab) => tab.key)).toEqual(["future-thing"]);
  });

  it("offers My businesses and Administration as account destinations", () => {
    expect(ACCOUNT_NAV_ITEMS.map((item) => item.key)).toEqual(["portfolio", "admin"]);
  });
});

describe("placeOf", () => {
  const at = (path: string) => { const place = placeOf(sections, path); return place && [place.section.id, place.tab.key, place.showTabs]; };

  it("marks the section and the tab of each page, and shows tabs only where there is more than one", () => {
    expect(at("")).toEqual(["home", "home", false]);
    expect(at("/inbox")).toEqual(["review", "inbox", true]);
    expect(at("/sales")).toEqual(["sales", "sales", false]);
    expect(at("/year")).toEqual(["reports", "year", true]);
    expect(at("/year-end")).toEqual(["tax", "year-end", true]);
  });

  it("tells the bank lines to review from the movements", () => {
    expect(at("/movements/review")).toEqual(["review", "review-lines", true]);
    expect(at("/movements/import")).toEqual(["bank", "movements", true]);
  });

  it("keeps the section marked, without tabs, on a page about one thing", () => {
    expect(at("/invoices/abc")).toEqual(["purchases", "invoices", false]);
    expect(at("/sales/invoices/abc")).toEqual(["sales", "sales", false]);
    expect(at("/explain/gst.box8")).toEqual(["tax", "calendar", false]);
    expect(at("/explain/yearend.x")).toEqual(["tax", "calendar", false]);
    expect(at("/explain/payroll.x")).toEqual(["payroll", "payroll", false]);
    expect(at("/explain/pnl.net_profit")).toEqual(["reports", "reports", false]);
    expect(at("/setup")).toEqual(["home", "home", false]);
  });

  it("keeps the settings pages without a tab of their own under theirs", () => {
    expect(at("/members")).toEqual(["settings", "members", true]);
    for (const path of ["/settings/workbook", "/settings/chart", "/settings/currencies", "/settings/danger-zone", "/projects"]) expect(at(path), path).toEqual(["settings", "advanced", true]);
  });

  it("keeps the settings list in step with the tabs, inside Settings and without them", () => {
    expect(SETTINGS_PAGES.map((page) => ({ ...page }))).toEqual(sections.find((section) => section.id === "settings")?.tabs.map(({ key, href }) => ({ key, href })));
    expect(at(SETTINGS_LIST)).toEqual(["settings", "profile", false]);
  });

  it("gives Sales and Purchases different icons", () => {
    const iconOf = (id: string) => sections.find((section) => section.id === id)?.icon;
    expect(iconOf("sales")).not.toBe(iconOf("purchases"));
  });

  it("marks no section on Upload, which is a button of its own", () => {
    expect(at("/upload")).toBeNull();
  });
});

describe("navHref", () => {
  it("carries the language and nothing else", () => {
    expect(navHref("/business/b1/gst", "es")).toBe("/business/b1/gst?locale=es");
    expect(navHref("/portfolio", "en")).toBe("/portfolio?locale=en");
  });
});
