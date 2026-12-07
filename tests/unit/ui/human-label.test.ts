import { describe, expect, it } from "vitest";

import { messages, type SupportedLocale } from "@/i18n/config";
import { registry } from "@/modules/registry";
import { actorLabel, humanLabel, labelFrom, type LabelDomain } from "@/ui/labels/human-label";

const SEEDED: Array<[LabelDomain, readonly string[]]> = [
  ["documentStatus", ["uploaded", "processing", "needs_review", "approved", "failed"]],
  ["invoiceStatus", ["paid", "unpaid", "paid_privately", "void"]],
  ["salesInvoiceStatus", ["draft", "issued", "void"]],
  ["jobStatus", ["queued", "processing", "completed", "failed"]],
  ["role", ["owner_admin", "general_admin", "administrator", "accountant", "viewer", "platform_admin"]],
  ["businessStatus", ["pending", "active", "suspended", "rejected", "revoked", "inactive"]],
  ["requestStatus", ["pending", "approved", "rejected"]],
  ["closeCheck", registry.closeChecks.map((check) => check.key)],
  ["lockKind", ["month", "gst_period", "year"]],
  ["accountKey", ["trade_creditors", "gst_control", "suspense", "income.sales", "expense.motor_fuel", "expense.depreciation", "owner_capital"]],
];

describe("humanLabel", () => {
  for (const locale of ["en", "es"] as SupportedLocale[]) {
    for (const [domain, values] of SEEDED) {
      it(`${locale} ${domain}: every value reads as words`, () => {
        const unknown = messages[locale].ui.labels[domain]._unknown;
        for (const value of values) {
          const label = humanLabel(domain, value, locale);
          expect(label, value).not.toBe(value);
          expect(label, value).not.toContain("_");
          expect(label, value).not.toBe(unknown);
        }
      });
    }
  }

  it("covers the thirteen year-end checks", () => {
    expect(registry.closeChecks.length).toBeGreaterThanOrEqual(13);
  });

  it("gives an unknown value the unknown text, never the input", () => {
    expect(humanLabel("documentStatus", "something_new", "en")).toBe("Unknown status");
    expect(humanLabel("documentStatus", "something_new", "es")).toBe("Estado desconocido");
    expect(humanLabel("closeCheck", "a_new_check", "en")).toBe("Another check");
    expect(humanLabel("documentStatus", "_unknown", "en")).toBe("Unknown status");
  });

  it("names a bank account from the context, and never shows its key", () => {
    expect(humanLabel("accountKey", "bank:abc", "en", { accounts: [{ id: "abc", name: "Barclays" }] })).toBe("Barclays");
    const without = humanLabel("accountKey", "bank:abc", "en");
    expect(without).not.toContain("bank:");
    expect(without).not.toContain("abc");
    expect(humanLabel("accountKey", "bank:abc", "es")).toBe("Una cuenta de banco o efectivo");
  });

  it("uses the role words the members page uses", () => {
    expect(humanLabel("role", "general_admin", "en")).toBe("Manager");
    expect(humanLabel("role", "owner_admin", "es")).toBe("Propietario");
  });
});

describe("actorLabel and labelFrom", () => {
  it("never returns a raw user id", () => {
    expect(actorLabel("user-1", "en")).toBe("A team member");
    expect(actorLabel("user-1", "es")).toBe("Alguien del equipo");
    expect(actorLabel("user-1", "en", [{ userId: "user-1", displayName: "Ana Example" }])).toBe("Ana Example");
  });

  it("looks a group's own map up and falls back", () => {
    expect(labelFrom({ a: "Alpha" }, "a", "Other")).toBe("Alpha");
    expect(labelFrom({ a: "Alpha" }, "b", "Other")).toBe("Other");
    expect(labelFrom({}, "toString", "Other")).toBe("Other");
  });
});
