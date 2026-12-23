import { describe, expect, it } from "vitest";

import { messages } from "../../../src/i18n/config";
import { defaultProfile } from "../../../src/modules/profile/contract";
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
});
