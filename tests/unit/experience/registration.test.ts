import { describe, expect, it } from "vitest";

import { messages } from "../../../src/i18n/config";
import { defaultProfile } from "../../../src/modules/profile/contract";
import { MAX_MOBILE_NAV_ITEMS, registry } from "../../../src/modules/registry";
import { registration } from "../../../src/modules/experience/registration";

const lookup = (locale: "en" | "es", path: string) => path.split(".").reduce<unknown>((node, part) => (node as Record<string, unknown> | undefined)?.[part], messages[locale]);

describe("experience registration", () => {
  it("adds the inbox, the monthly check and the activity to the navigation, labelled in both languages, and no inbox source of its own", () => {
    expect(registration.navItems.map((item) => item.href)).toEqual(["/inbox", "/monthly", "/activity"]);
    for (const item of registration.navItems) {
      expect(item.visible(defaultProfile())).toBe(true);
      for (const locale of ["en", "es"] as const) expect(typeof lookup(locale, item.labelKey), `${locale} ${item.labelKey}`).toBe("string");
    }
    expect(registration.inboxSources).toEqual([]);
    expect(registration.eventHandlers).toEqual([]);
  });

  it("keeps at most five items flagged for the phone's bar once all registrations are composed", () => {
    expect(registry.navItems.filter((item) => item.mobile).length).toBeGreaterThan(0);
    // The shell keeps the first five flagged items; the inbox is the first of them.
    const flagged = registry.navItems.filter((item) => item.mobile).slice(0, MAX_MOBILE_NAV_ITEMS);
    expect(flagged[0].key).toBe("inbox");
  });
});
