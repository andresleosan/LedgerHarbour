import { describe, expect, it } from "vitest";

import { messages, type SupportedLocale } from "@/i18n/config";
import { incompleteText } from "@/modules/experience/ui/incomplete-text";
import { registry } from "@/modules/registry";

import { CHECK_FIX, checkName, checkTodo, stepTodo } from "../../../src/app/(app)/business/[businessId]/year-end/checks";

const KEYS = registry.closeChecks.map((check) => check.key).sort();
const LOCALES: SupportedLocale[] = ["en", "es"];

describe("year-end check labels", () => {
  it("the registry has the thirteen checks", () => {
    expect(KEYS).toHaveLength(13);
  });

  for (const locale of LOCALES) {
    it(`${locale}: names, todo lines and fixes cover the registry keys and the other ways out`, () => {
      const copy = messages[locale].yearend.checks;
      expect(Object.keys(copy.names).sort()).toEqual(KEYS);
      expect(Object.keys(copy.todo).sort()).toEqual([...KEYS, "add_balances", "bank", "mark_reviewed"].sort());
      // Money missing from the figures is told with the one wording Home and the reports use.
      for (const fix of ["link_headings", "books_behind"] as const) expect(stepTodo({ key: fix, checks: [{ count: 12 }] }, locale)).toBe(incompleteText({ fix, count: 12 }, locale).text);
      expect(Object.keys(copy.fix).sort()).toEqual([...KEYS, "add_balances", "link_headings", "mark_reviewed"].sort());
      expect(Object.keys(CHECK_FIX).sort()).toEqual([...KEYS, "add_balances", "link_headings", "mark_reviewed"].sort());
    });

    it(`${locale}: every check name reads as words, never the key or the unknown text`, () => {
      const unknown = messages[locale].ui.labels.closeCheck._unknown;
      for (const key of KEYS) {
        const name = checkName(key, locale);
        expect(name, key).not.toBe(key);
        expect(name, key).not.toContain("_");
        expect(name, key).not.toBe(unknown);
        expect(checkTodo(key, locale), key).not.toBe("");
      }
    });

    it(`${locale}: an invented key gets the unknown text, not the key`, () => {
      const unknown = messages[locale].ui.labels.closeCheck._unknown;
      expect(checkName("brand_new_check", locale)).toBe(unknown);
      expect(checkTodo("brand_new_check", locale)).toBeNull();
    });
  }

  it("a check that points inside the page uses an anchor", () => {
    expect(CHECK_FIX.stock_entered).toEqual({ href: "#stock", anchor: true });
    expect(CHECK_FIX.unpaid_lists_confirmed).toEqual({ href: "#unpaid", anchor: true });
    expect(CHECK_FIX.gst_periods_filed.anchor).toBe(false);
    expect(CHECK_FIX.gst_periods_filed.href.startsWith("/")).toBe(true);
  });
});
