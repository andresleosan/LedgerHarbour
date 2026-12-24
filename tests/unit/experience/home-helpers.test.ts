import { describe, expect, it } from "vitest";

import { messages } from "../../../src/i18n/config";
import { FIGURES, FIGURE_KEYS } from "../../../src/modules/experience/explain";
import { groupPeriods } from "../../../src/modules/experience/ui/calendar-groups";
import { obligationTitle, periodLabel } from "../../../src/modules/experience/ui/period-label";
import { daysInMonth, normalizeLeadDays, planProfileSave } from "../../../src/modules/experience/ui/profile-save";
import { ruleTitle, ruleValue } from "../../../src/modules/experience/ui/rule-display";
import { humanizeServerText } from "../../../src/modules/experience/ui/server-text";

describe("humanizeServerText", () => {
  it("turns ISO dates inside a sentence into readable dates and leaves the rest alone", () => {
    expect(humanizeServerText("GST return for 2026-04-01 to 2026-06-30", "en")).toBe("GST return for 1 Apr 2026 to 30 Jun 2026");
    expect(humanizeServerText("Nothing to see here", "en")).toBe("Nothing to see here");
    expect(humanizeServerText("Bad 2026-13-45 date", "en")).toBe("Bad 2026-13-45 date");
    expect(humanizeServerText("Vence el 2027-01-31", "es")).toBe("Vence el 31 ene 2027");
  });

  it("turns a month key into the month in words and leaves codes and impossible months alone", () => {
    expect(humanizeServerText("Record the pay run for 2026-11", "en")).toBe("Record the pay run for November 2026");
    expect(humanizeServerText("The monthly return for 2026-11 and the two payments are due on 2026-12-15.", "en"))
      .toBe("The monthly return for November 2026 and the two payments are due on 15 Dec 2026.");
    expect(humanizeServerText("Record the pay run for 2026-11", "es")).toBe("Record the pay run for noviembre de 2026");
    expect(humanizeServerText("Check and approve: Combined Employer Return 2026-11", "en")).toBe("Check and approve: Combined Employer Return November 2026");
    expect(humanizeServerText("REF-2026-11, A2026-11, 2026-13 and 2026-11-45", "en")).toBe("REF-2026-11, A2026-11, 2026-13 and 2026-11-45");
  });
});

describe("periodLabel and obligationTitle", () => {
  const cases: Array<[string, string, string, string]> = [
    ["class2_contribution", "2026-12", "December 2026", "diciembre de 2026"],
    ["gst_return", "2026-Q4", "Oct to Dec 2026", "oct a dic de 2026"],
    ["gst_return", "2026", "2026", "2026"],
    ["manpower_return", "2027-1", "first return of 2027", "primera declaración de 2027"],
    ["manpower_return", "2027-2", "second return of 2027", "segunda declaración de 2027"],
    ["manpower_return", "2027-3", "return 3 of 2027", "declaración 3 de 2027"],
    ["personal_tax_payment", "2026-balance", "2026, balance", "2026, saldo"],
    ["personal_tax_payment", "2026-first", "2026, first payment", "2026, primer pago"],
    ["business_name_renewal", "2027-03-01", "", ""],
    ["business_licence_renewal", "2027-03-01", "", ""],
    ["employer_return", "weird", "", ""],
  ];
  it.each(cases)("%s %s", (kind, key, en, es) => {
    expect(periodLabel(kind, key, "en")).toBe(en);
    expect(periodLabel(kind, key, "es")).toBe(es);
    for (const locale of ["en", "es"] as const) {
      const label = periodLabel(kind, key, locale);
      if (!/^\d{4}$/.test(key)) expect(label).not.toContain(key);
    }
  });

  it("builds a title from the kind name and the period", () => {
    expect(obligationTitle("class2_contribution", "2026-12", "en")).toBe("Class 2 contribution, December 2026");
    expect(obligationTitle("gst_return", "2026-Q4", "en")).toBe("GST return, Oct to Dec 2026");
    const unknown = obligationTitle("some_new_kind", "2026-12", "en");
    expect(unknown.startsWith("A deadline, ")).toBe(true);
    expect(unknown).not.toContain("_");
    expect(obligationTitle("business_name_renewal", "2027-03-01", "en")).toBe("Business name renewal");
  });
});

describe("rule display", () => {
  it("formats rule values", () => {
    expect(ruleValue("5/100", "en")).toBe("5%");
    expect(ruleValue("65/1000", "en")).toBe("6.5%");
    expect(ruleValue("6062.00", "en")).toBe("£6,062.00");
    expect(ruleValue("15", "en")).toBe("15 days");
    expect(ruleValue("1", "en")).toBe("1 day");
    expect(ruleValue("15", "es")).toBe("15 días");
    expect(ruleValue("11-30 in the year; 05-31 after; balance 11-30 after", "en")).toBe("30 November in the year, 31 May of the next one, and the balance on 30 November of the next one.");
    expect(ruleValue("11-30 in the year; 05-31 after; balance 11-30 after", "es")).toBe("30 de noviembre del mismo año, 31 de mayo del siguiente y el resto el 30 de noviembre del siguiente.");
  });

  it("names every rule behind a figure in both languages and falls back for an unknown one", () => {
    const names = new Set(FIGURES.flatMap((figure) => figure.rules));
    for (const locale of ["en", "es"] as const) {
      const fallback = messages[locale].experience.explain.ruleFallback;
      for (const name of names) {
        const title = ruleTitle(name, locale);
        expect(title).not.toBe(name);
        expect(title).not.toContain("_");
        expect(title).not.toBe(fallback);
      }
      expect(ruleTitle("made.up_rule", locale)).toBe(fallback);
    }
  });

  it("describes every figure in both languages", () => {
    for (const locale of ["en", "es"] as const) {
      const names = messages[locale].experience.explain.figureNames as Record<string, string>;
      for (const key of FIGURE_KEYS) expect(names[key.replace(/\./g, "_")], `${locale} ${key}`).toBeTruthy();
    }
  });
});

describe("groupPeriods", () => {
  const rows = [
    { id: "a", status: "not_started", dueDate: "2026-12-01" },
    { id: "b", status: "not_started", dueDate: "2026-12-07" },
    { id: "c", status: "ready_to_review", dueDate: "2027-01-06" },
    { id: "d", status: "not_started", dueDate: "2027-01-07" },
    { id: "e", status: "filed", dueDate: "2026-11-01" },
    { id: "f", status: "paid", dueDate: "2027-06-01" },
  ];
  it("sorts by due date and status, keeping the server order", () => {
    const groups = groupPeriods(rows, "2026-12-07");
    expect(groups.overdue.map((row) => row.id)).toEqual(["a"]);
    expect(groups.soon.map((row) => row.id)).toEqual(["b", "c"]);
    expect(groups.later.map((row) => row.id)).toEqual(["d"]);
    expect(groups.done.map((row) => row.id)).toEqual(["e", "f"]);
  });
});

describe("planProfileSave", () => {
  const base = { storedYearEnd: { month: 12, day: 31 }, yearEnd: { month: "12", day: "31" }, identifiers: {}, effectiveFrom: "2026-12-07" };
  it("sends only changed answers with the effective date", () => {
    const plan = planProfileSave({ ...base, stored: { stock_held: "false", trading_name: "Acme" }, values: { stock_held: "true", trading_name: "Acme" } });
    expect(plan.body.answers).toEqual([{ key: "stock_held", value: "true", effectiveFrom: "2026-12-07" }]);
    expect(plan.sent).toBe(1);
    expect(plan.blocked).toEqual([]);
  });
  it("blocks a stored answer that is now empty, and ignores one that was never stored", () => {
    const plan = planProfileSave({ ...base, stored: { trading_name: "Acme", takings_methods: "cash" }, values: { trading_name: "", takings_methods: "", stock_held: "" } });
    expect(plan.blocked.sort()).toEqual(["takings_methods", "trading_name"]);
    expect(plan.body.answers).toEqual([]);
  });
  it("normalises reminder days", () => {
    expect(normalizeLeadDays("30, 7")).toBe("30,7");
    expect(planProfileSave({ ...base, stored: {}, values: { reminder_lead_days: "30, 7" } }).body.answers[0].value).toBe("30,7");
    expect(planProfileSave({ ...base, stored: { reminder_lead_days: "30,7" }, values: { reminder_lead_days: "30, 7" } }).sent).toBe(0);
  });
  it("counts a changed year end and an identifier armed for removal", () => {
    const plan = planProfileSave({ ...base, stored: {}, values: {}, yearEnd: { month: "3", day: "31" }, identifiers: { tin: "\u0000", gstNumber: "GST1", employerReference: "" } });
    expect(plan.body.yearEnd).toEqual({ month: 3, day: 31 });
    expect(plan.body.identifiers).toEqual({ tin: null, gstNumber: "GST1" });
    expect(plan.removed).toEqual(["tin"]);
    expect(plan.sent).toBe(3);
  });
  it("sends nothing when nothing changed", () => {
    expect(planProfileSave({ ...base, stored: { stock_held: "true" }, values: { stock_held: "true" } }).sent).toBe(0);
  });
  it("knows the length of a month in a year end", () => {
    expect(daysInMonth(2)).toBe(29);
    expect(daysInMonth(4)).toBe(30);
    expect(daysInMonth(12)).toBe(31);
  });
});

describe("activity sentences", () => {
  const TYPES = ["account_confirmed_unused", "account_heading_imported", "account_heading_renamed", "account_heading_activated", "account_heading_deactivated", "account_template_imported", "business_requested", "cash_counted", "category_created", "coding_rule_created", "contact_merged", "distribution_recorded", "filing_input_identifier_read", "filing_input_saved", "filing_pack_approved", "filing_pack_built", "filing_pack_exported", "filing_recorded_filed", "filing_recorded_paid", "financial_year_created", "financial_year_dates_updated", "financial_year_closed", "gst_correction_recorded", "gst_correction_reported", "handoff_exported", "join_request_approved", "join_request_rejected", "ledger_account_added", "ledger_account_renamed", "ledger_adjustment_recorded", "ledger_heading_mapped", "loan_created", "loan_repayment_split", "money_account_created", "money_account_opening_balance_set", "movement_kind_set", "ownership_transferred", "project_created", "sales_bad_debt_relief_accepted", "statement_balances_set", "statement_evidence_attached", "statement_period_reconciled"];
  it("has a sentence for every audited type in both languages", () => {
    for (const locale of ["en", "es"] as const) {
      const types = messages[locale].experience.activity.types as Record<string, string>;
      for (const type of TYPES) expect(types[type], `${locale} ${type}`).toBeTruthy();
    }
  });
});
