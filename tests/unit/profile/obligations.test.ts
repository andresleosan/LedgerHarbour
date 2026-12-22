import { describe, expect, it } from "vitest";

import { answersAt, type AnswerFact } from "../../../src/modules/profile/answers";
import { annualConfirmationWindow, generateObligations, gstReturnDueDate, type GeneratorContext } from "../../../src/modules/profile/obligations";
import { decideProfile } from "../../../src/modules/profile/decision";

function contextFor(facts: AnswerFact[], yearEnd = { month: 12, day: 31 }): GeneratorContext {
  return {
    answersAt: (date) => answersAt(facts, date),
    profileAt: async (date) => (await decideProfile(answersAt(facts, date), date, yearEnd)).profile,
    yearEnd,
  };
}
const fact = (key: string, value: string, effectiveFrom = "2026-01-01"): AnswerFact => ({ key, value, effectiveFrom });
const wide = { from: "2026-01-01", to: "2027-12-31" };
const due = (specs: Awaited<ReturnType<typeof generateObligations>>, kind: string, periodKey?: string) => specs.filter((spec) => spec.kind === kind && (periodKey === undefined || spec.periodKey === periodKey)).map((spec) => spec.dueDate);

describe("obligations of an S1 sole trader with a 31 December year end (PRO-3)", () => {
  it("lists the personal return, payments, Class 2 and manpower returns on their due dates", async () => {
    const specs = await generateObligations(wide, contextFor([fact("legal_form", "sole_trader")]));
    expect(due(specs, "personal_return", "2026")).toEqual(["2027-07-31"]);
    expect(due(specs, "personal_tax_payment", "2026-first")).toEqual(["2026-11-30"]);
    expect(due(specs, "personal_tax_payment", "2026-second")).toEqual(["2027-05-31"]);
    expect(due(specs, "personal_tax_payment", "2026-balance")).toEqual(["2027-11-30"]);
    expect(due(specs, "manpower_return").filter((date) => date >= "2027-01-01" && date <= "2027-12-31")).toEqual(["2027-01-31", "2027-07-31"]);
    const class2 = due(specs, "class2_contribution");
    // January 2026, the first month with rules, falls due in February: 23 in the two years.
    expect(class2).toHaveLength(23);
    expect(class2.every((date) => date.endsWith("-15"))).toBe(true);
    // gov.je: "You must pay your contributions by day 15 of the following month": July by 15 August, December by 15 January.
    expect(due(specs, "class2_contribution", "2026-07")).toEqual(["2026-08-15"]);
    expect(due(specs, "class2_contribution", "2026-12")).toEqual(["2027-01-15"]);
    expect(specs.some((spec) => spec.kind.startsWith("gst") || spec.kind === "employer_return" || spec.kind === "corporate_return")).toBe(false);
  });

  it("returns only what falls due inside the range, in date order", async () => {
    const specs = await generateObligations({ from: "2027-05-01", to: "2027-07-31" }, contextFor([]));
    expect(specs.map((spec) => spec.dueDate)).toEqual([...specs.map((spec) => spec.dueDate)].sort());
    expect(specs.every((spec) => spec.dueDate >= "2027-05-01" && spec.dueDate <= "2027-07-31")).toBe(true);
    expect(specs.map((spec) => `${spec.kind}:${spec.periodKey}`)).toContain("personal_tax_payment:2026-second");
  });
});

describe("GST due dates", () => {
  it("is the last day of the month after a period that ends at a month end", async () => {
    expect(await gstReturnDueDate("2026-12-31")).toBe("2027-01-31");
    expect(await gstReturnDueDate("2026-03-31")).toBe("2026-04-30");
  });

  it("is 30 days after a period that does not end at a month end", async () => {
    expect(await gstReturnDueDate("2027-02-15")).toBe("2027-03-17");
  });

  it("lists quarterly returns from the registration date and monthly ones when asked", async () => {
    const quarterly = await generateObligations(wide, contextFor([fact("gst_registered", "true", "2026-07-01")]));
    expect(quarterly.filter((spec) => spec.kind === "gst_return").map((spec) => [spec.periodKey, spec.dueDate])).toEqual([
      ["2026-Q3", "2026-10-31"], ["2026-Q4", "2027-01-31"], ["2027-Q1", "2027-04-30"], ["2027-Q2", "2027-07-31"], ["2027-Q3", "2027-10-31"],
    ]);
    const monthly = await generateObligations({ from: "2026-07-01", to: "2026-09-30" }, contextFor([fact("gst_registered", "true", "2026-07-01"), fact("gst_frequency", "monthly", "2026-07-01")]));
    expect(monthly.filter((spec) => spec.kind === "gst_return").map((spec) => spec.dueDate)).toEqual(["2026-08-31", "2026-09-30"]);
  });

  it("lists the annual accounting return and interim payment", async () => {
    const specs = await generateObligations(wide, contextFor([fact("gst_registered", "true"), fact("gst_scheme", "annual")]));
    expect(due(specs, "gst_return", "2026")).toEqual(["2027-01-31"]);
    expect(due(specs, "gst_interim_payment", "2026")).toEqual(["2026-07-31"]);
  });
});

describe("obligations of a company with a 31 December year end", () => {
  const company = [fact("legal_form", "company"), fact("jersey_resident", "true")];

  it("lists accounts approval, the corporate return and the annual confirmation window", async () => {
    const specs = await generateObligations(wide, contextFor(company));
    expect(due(specs, "accounts_approval", "2026")).toEqual(["2027-10-31"]);
    expect(due(specs, "corporate_return", "2026")).toEqual(["2027-11-30"]);
    const confirmation = specs.find((spec) => spec.kind === "annual_confirmation" && spec.periodKey === "2027");
    expect(confirmation).toMatchObject({ periodStart: "2027-01-01", periodEnd: "2027-02-28", dueDate: "2027-02-28" });
    expect(specs.some((spec) => spec.kind === "personal_return" || spec.kind === "class2_contribution")).toBe(false);
  });

  it("reads the annual confirmation fee in force the day the window opens", async () => {
    expect(await annualConfirmationWindow(2027)).toEqual({ opens: "2027-01-01", closes: "2027-02-28", feePence: 22200 });
    expect((await annualConfirmationWindow(2026)).feePence).toBe(22000);
    expect((await annualConfirmationWindow(2028)).closes).toBe("2028-02-29");
  });

  it("follows a different year end", async () => {
    const specs = await generateObligations(wide, contextFor(company, { month: 6, day: 30 }));
    expect(due(specs, "accounts_approval", "2026")).toEqual(["2027-04-30"]);
  });
});

describe("employer obligations", () => {
  const employer = [fact("employer", "true")];

  it("is due 15 days after the month end, with benefits in kind on 15 January", async () => {
    const specs = await generateObligations(wide, contextFor(employer));
    expect(due(specs, "employer_return", "2026-11")).toEqual(["2026-12-15"]);
    expect(due(specs, "benefits_in_kind", "2026")).toEqual(["2027-01-15"]);
    expect(specs.some((spec) => spec.kind === "manpower_return")).toBe(false);
  });
});

describe("reminder-only obligations (FIL-11)", () => {
  it("lists a business-name renewal and a licence renewal on the dates the owner gave", async () => {
    const specs = await generateObligations(wide, contextFor([fact("business_name_renewal_date", "2027-03-01"), fact("business_licence", "true"), fact("business_licence_renewal_date", "2027-09-30")]));
    expect(due(specs, "business_name_renewal")).toEqual(["2027-03-01"]);
    expect(due(specs, "business_licence_renewal")).toEqual(["2027-09-30"]);
  });

  it("lists no licence renewal when no licence is held", async () => {
    const specs = await generateObligations(wide, contextFor([fact("business_licence_renewal_date", "2027-09-30")]));
    expect(due(specs, "business_licence_renewal")).toEqual([]);
  });
});

describe("books before the first rule row", () => {
  it("lists nothing for periods that end before 2026", async () => {
    const specs = await generateObligations({ from: "2024-01-01", to: "2025-12-31" }, contextFor([]));
    expect(specs).toEqual([]);
  });
});
