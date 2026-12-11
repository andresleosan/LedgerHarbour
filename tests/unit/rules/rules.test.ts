import { describe, expect, it } from "vitest";

import { penceRuleAt, rateRuleAt, RULES_SEED, RuleMissingError, ruleAt } from "../../../src/modules/rules";

describe("the rule register", () => {
  it("reads the contribution limits of the year of the date", async () => {
    expect((await ruleAt("contributions.standard_limit_monthly", "2026-06-30")).value).toBe("6062.00");
    expect((await ruleAt("contributions.standard_limit_monthly", "2027-01-01")).value).toBe("6312.00");
    expect(await penceRuleAt("contributions.standard_limit_monthly", "2026-06-30")).toBe(606200);
    expect(await penceRuleAt("contributions.upper_limit_monthly", "2027-06-30")).toBe(2876600);
  });

  it("reads rates as ratios", async () => {
    expect((await ruleAt("gst.standard_rate", "2026-12-06")).value).toBe("5/100");
    expect(await rateRuleAt("gst.standard_rate", "2026-12-06")).toEqual({ numerator: 5, denominator: 100 });
    expect(await rateRuleAt("gst.retail_scheme_fraction", "2026-12-06")).toEqual({ numerator: 5, denominator: 105 });
    expect(await rateRuleAt("watch.warning_ratio", "2026-12-06")).toEqual({ numerator: 90, denominator: 100 });
  });

  it("starts the minimum wage and the annual confirmation fee on their stated dates", async () => {
    expect(await penceRuleAt("employer.minimum_wage_hourly", "2026-06-01")).toBe(1359);
    expect(await penceRuleAt("employer.minimum_wage_hourly", "2027-04-01")).toBe(1397);
    expect(await penceRuleAt("company.annual_confirmation_fee", "2027-02-01")).toBe(22200);
  });

  it("holds the minimum wage in force from 1 April 2025, so January to March 2026 has one, and nothing before it", async () => {
    expect(await penceRuleAt("employer.minimum_wage_hourly", "2025-04-01")).toBe(1300);
    expect(await penceRuleAt("employer.minimum_wage_hourly", "2026-03-31")).toBe(1300);
    expect((await ruleAt("employer.minimum_wage_hourly", "2025-04-01")).readOn).toBe("2026-12-11");
    await expect(ruleAt("employer.minimum_wage_hourly", "2025-03-31")).rejects.toBeInstanceOf(RuleMissingError);
  });

  it("raises RuleMissingError for a date before the first row and for an unknown rule", async () => {
    await expect(ruleAt("gst.standard_rate", "2025-12-31")).rejects.toBeInstanceOf(RuleMissingError);
    await expect(ruleAt("gst.no_such_rule", "2026-12-06")).rejects.toBeInstanceOf(RuleMissingError);
  });

  it("marks a row startVerified only when its source gives a start date", async () => {
    expect((await ruleAt("gst.standard_rate", "2026-12-06")).startVerified).toBe(false);
    expect((await ruleAt("contributions.standard_limit_monthly", "2026-06-30")).startVerified).toBe(true);
  });

  it("gives every seed row a source link and the date it was read", () => {
    expect(RULES_SEED.length).toBeGreaterThan(40);
    for (const rule of RULES_SEED) {
      expect(rule.sourceUrl, rule.name).toMatch(/^https:\/\/\S+$/);
      expect(rule.readOn, rule.name).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      expect(rule.readOn >= "2026-12-06", rule.name).toBe(true);
      expect(rule.value, rule.name).not.toBe("");
    }
  });

  it("has no two rows with the same name and start date", () => {
    const keys = RULES_SEED.map((rule) => `${rule.name}@${rule.validFrom}`);
    expect(new Set(keys).size).toBe(keys.length);
  });

  it("holds every rule name the plan fixes", async () => {
    const names = [
      "gst.standard_rate", "gst.registration_threshold", "gst.cash_accounting_limit", "gst.simplified_invoice_limit", "gst.error_limit_quarterly", "gst.error_limit_monthly",
      "contributions.class1_primary_rate", "contributions.class1_secondary_rate", "contributions.upper_band_rate", "contributions.standard_limit_monthly", "contributions.upper_limit_monthly",
      "contributions.minimum_earnings_monthly", "employer.default_itis_rate", "employer.minimum_wage_hourly", "tax.capital_allowance_rate", "tax.car_cost_cap",
      "tax.accountant_guidance_turnover", "company.annual_confirmation_fee", "watch.warning_ratio",
    ];
    for (const name of names) await expect(ruleAt(name, "2027-06-01"), name).resolves.toMatchObject({ name });
  });
});
