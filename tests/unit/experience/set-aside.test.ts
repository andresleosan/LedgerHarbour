import { afterEach, describe, expect, it } from "vitest";

import { estimateSetAside } from "../../../src/modules/experience/set-aside";
import { createMemoryLedgerStore } from "../../../src/modules/ledger/memory-ledger-store";
import { defaultProfile, type ProfileAt } from "../../../src/modules/profile/contract";
import { RULES_SEED, setRuleSource, type Rule } from "../../../src/modules/rules";
import type { BusinessId } from "../../../src/modules/tenancy/types";

const business = "business-set-aside" as BusinessId;
const today = "2026-12-07";

const profile = (overrides: Partial<ProfileAt> = {}): ProfileAt => ({ ...defaultProfile(), ...overrides });

async function ledgerWith(lines: Array<{ account: string; debit?: number; credit?: number }>) {
  const ledger = createMemoryLedgerStore();
  await ledger.post({
    businessId: business,
    sourceKind: "adjustment",
    sourceId: `set-aside-${lines.length}`,
    date: "2026-11-01",
    narrative: "Synthetic balances",
    lines: [...lines.map((line) => ({ account: line.account, debitPence: line.debit ?? 0, creditPence: line.credit ?? 0 })), { account: "suspense", debitPence: lines.reduce((sum, line) => sum + (line.credit ?? 0), 0), creditPence: lines.reduce((sum, line) => sum + (line.debit ?? 0), 0) }],
  });
  return ledger;
}

const personalRate = (value: string): Rule => ({ name: "tax.personal_standard_rate", value, validFrom: "2026-01-01", startVerified: true, sourceUrl: "https://example.test/personal-rate", readOn: "2026-12-07" });

describe("set-aside estimate (REP-7)", () => {
  afterEach(() => setRuleSource(null));

  it("adds the GST owed and Class 2 on the profit so far, and says income tax is not included while the rule register has no personal rate", async () => {
    // Pinned: the register will get a personal rate row later, and this case is the register without it.
    setRuleSource({ rows: (name) => RULES_SEED.filter((rule) => rule.name === name && rule.name !== "tax.personal_standard_rate") });
    const ledger = await ledgerWith([{ account: "gst_control", credit: 31_000 }]);
    const result = await estimateSetAside({ businessId: business, today, profile: profile({ gst: { registered: true, scheme: "invoice", frequency: "quarterly", customsApproved: false } }), profitPence: 3_000_000, ledger });
    // 30000.00 is under the standard limit (6062.00 a month, twelve months): 12.5% of it.
    expect(result.parts).toEqual([{ key: "gst", pence: 31_000 }, { key: "class2", pence: 375_000 }]);
    expect(result.totalPence).toBe(406_000);
    const notIncluded = result.assumptions.find((assumption) => assumption.key === "income_tax_not_included");
    expect(notIncluded).toMatchObject({ excluded: true, sourceUrl: null });
    expect(result.assumptions.find((assumption) => assumption.key === "class2")).toMatchObject({ excluded: false, params: { standard: "12.5", upper: "2.5" } });
    // Every rule-driven assumption points at the official page of its row.
    for (const assumption of result.assumptions.filter((entry) => ["gst", "class2"].includes(entry.key))) expect(assumption.sourceUrl).toMatch(/^https:\/\//);
    expect(result.assumptions.at(-1)).toMatchObject({ key: "left_out", excluded: true });
  });

  it("includes income tax at the register's personal rate when the row exists, and works the Class 2 upper band", async () => {
    setRuleSource({ rows: (name) => [...RULES_SEED.filter((rule) => rule.name === name), ...(name === "tax.personal_standard_rate" ? [personalRate("20/100")] : [])] });
    const ledger = createMemoryLedgerStore();
    // 100000.00: 72744.00 at 12.5% (standard band) and the rest up to 331584.00 at 2.5%.
    const result = await estimateSetAside({ businessId: business, today, profile: profile(), profitPence: 10_000_000, ledger });
    expect(result.parts).toEqual([{ key: "class2", pence: 909_300 + 68_140 }, { key: "income_tax", pence: 2_000_000 }]);
    expect(result.assumptions.find((assumption) => assumption.key === "income_tax")).toMatchObject({ params: { rate: "20" }, sourceUrl: "https://example.test/personal-rate" });
    expect(result.assumptions.some((assumption) => assumption.key === "income_tax_not_included")).toBe(false);
  });

  it("sets nothing aside on a loss, takes company tax from the register's standard rate, and counts what is owed on pay", async () => {
    const ledger = await ledgerWith([{ account: "itis_payable", credit: 40_000 }, { account: "social_security_payable", credit: 25_000 }, { account: "wages_payable", credit: 100_000 }]);
    const company = await estimateSetAside({ businessId: business, today, profile: profile({ legalForm: "company", code: "C1", employer: true }), profitPence: -500_000, ledger });
    expect(company.parts).toEqual([{ key: "payroll", pence: 65_000 }, { key: "company_tax", pence: 0 }]);
    expect(company.totalPence).toBe(65_000);
    expect(company.assumptions.find((assumption) => assumption.key === "company_tax")).toMatchObject({ params: { rate: "0" } });
    const trader = await estimateSetAside({ businessId: business, today, profile: profile(), profitPence: -500_000, ledger: createMemoryLedgerStore() });
    expect(trader.parts.find((part) => part.key === "class2")?.pence).toBe(0);
  });
});
