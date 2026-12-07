import { describe, expect, it } from "vitest";

import { registry } from "@/modules/registry";
import { EXPECTED_NAV, EXPECTED_TAB_KEYS } from "../../e2e/foundation/expected-nav";
import type { ShellNavItem } from "@/modules/registry/shell-nav";
import { ACCOUNT_NAV_ITEMS, buildNavModel, isCurrent, navHref, NAV_GROUP_BY_KEY, SHELL_NAV_ITEMS } from "@/ui/shell/nav-model";

/** The registry's items as plain data, the way shellNavForBusinesses hands them to the shell (first five mobile flags kept). */
function registryItems(options: { gst: boolean; employer: boolean }): ShellNavItem[] {
  const profile = { gst: { registered: options.gst }, employer: options.employer } as never;
  let mobileLeft = 5;
  return registry.navItems.filter((item) => {
    try { return item.visible(profile); } catch { return true; }
  }).map((item) => {
    const mobile = item.mobile && mobileLeft > 0;
    if (mobile) mobileLeft -= 1;
    return { key: item.key, href: item.href, label: { en: item.key, es: item.key }, icon: item.icon, order: item.order, mobile };
  });
}

describe("buildNavModel", () => {
  const gstAndEmployer = registryItems({ gst: true, employer: true });
  const model = buildNavModel(SHELL_NAV_ITEMS, gstAndEmployer);

  it("puts Home, Inbox, Upload and Calendar on the bar", () => {
    expect(model.tabs.map((item) => item.key)).toEqual(["home", "inbox", "upload", "calendar"]);
  });

  it("lists every shell key and every visible registry key exactly once", () => {
    const keys = model.all.map((item) => item.key);
    expect(new Set(keys).size).toBe(keys.length);
    for (const item of [...SHELL_NAV_ITEMS, ...gstAndEmployer]) expect(keys).toContain(item.key);
    expect(keys).toHaveLength(SHELL_NAV_ITEMS.length + gstAndEmployer.length);
    expect(keys).toEqual(expect.arrayContaining(["gst", "payroll", "activity", "projects", "requests", "reports", "ledger", "contacts"]));
  });

  it("matches the list the browser gate walks through", () => {
    expect(model.tabs.map((item) => item.key)).toEqual([...EXPECTED_TAB_KEYS]);
    expect(model.all.map((item) => ({ key: item.key, href: item.href })).sort((a, b) => a.key.localeCompare(b.key))).toEqual([...EXPECTED_NAV].sort((a, b) => a.key.localeCompare(b.key)));
  });

  it("breaks ties between equal orders by key", () => {
    const keys = model.all.map((item) => item.key);
    expect(keys.indexOf("gst")).toBeLessThan(keys.indexOf("payroll"));
    expect(keys.indexOf("filings")).toBeLessThan(keys.indexOf("profile"));
  });

  it("drops GST and Staff pay everywhere when the profile does not call for them", () => {
    const plain = buildNavModel(SHELL_NAV_ITEMS, registryItems({ gst: false, employer: false }));
    const keys = plain.all.map((item) => item.key);
    expect(keys).not.toContain("gst");
    expect(keys).not.toContain("payroll");
    expect(plain.groups.flatMap((group) => group.items.map((item) => item.key))).not.toContain("gst");
  });

  it("sends a key the shell does not know to Other, shown only then", () => {
    const future: ShellNavItem = { key: "future-thing", href: "/future", label: { en: "Future", es: "Futuro" }, icon: "year", order: 500, mobile: false };
    const withFuture = buildNavModel(SHELL_NAV_ITEMS, [...gstAndEmployer, future]);
    expect(withFuture.groups.at(-1)).toMatchObject({ id: "other" });
    expect(withFuture.groups.at(-1)?.items.map((item) => item.key)).toEqual(["future-thing"]);
    expect(model.groups.map((group) => group.id)).not.toContain("other");
  });

  it("gives every known destination a group and keeps the groups in display order", () => {
    expect(model.groups.map((group) => group.id)).toEqual(["day", "money", "tax", "books", "business"]);
    for (const item of model.all) expect(NAV_GROUP_BY_KEY[item.key], item.key).toBeDefined();
  });

  it("offers Portfolio and Administration as account destinations", () => {
    expect(ACCOUNT_NAV_ITEMS.map((item) => item.key)).toEqual(["portfolio", "admin"]);
  });
});

describe("isCurrent", () => {
  const find = (key: string) => buildNavModel(SHELL_NAV_ITEMS, registryItems({ gst: true, employer: true })).all.find((item) => item.key === key)!;

  it("matches Home on the dashboard only", () => {
    expect(isCurrent(find("home"), "")).toBe(true);
    expect(isCurrent(find("home"), "/movements")).toBe(false);
  });

  it("matches Settings on every settings page", () => {
    expect(isCurrent(find("settings"), "/settings/chart")).toBe(true);
    expect(isCurrent(find("settings"), "/members")).toBe(false);
  });

  it("gives Join requests and Projects their own highlight", () => {
    expect(isCurrent(find("requests"), "/members")).toBe(true);
    expect(isCurrent(find("projects"), "/projects")).toBe(true);
  });

  it("highlights the parent of a child page, and not a neighbour with the same prefix", () => {
    expect(isCurrent(find("movements"), "/movements/import")).toBe(true);
    expect(isCurrent(find("year"), "/year-end")).toBe(false);
    expect(isCurrent(find("year-end"), "/year-end")).toBe(true);
  });
});

describe("navHref", () => {
  it("carries the language and nothing else", () => {
    expect(navHref("/business/b1/gst", "es")).toBe("/business/b1/gst?locale=es");
    expect(navHref("/portfolio", "en")).toBe("/portfolio?locale=en");
  });
});
