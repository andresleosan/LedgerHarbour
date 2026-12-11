import { describe, expect, it } from "vitest";

import { calculatePay, ratioFromFraction, type CalcEmployee } from "../../../src/modules/payroll/calculation";

const employee = (overrides: Partial<CalcEmployee> = {}): CalcEmployee => ({
  payBasis: "salary",
  hourlyRatePence: null,
  itisRate: null,
  itisNoticeDate: null,
  isDirector: false,
  shareholdingHundredths: 0,
  ...overrides,
});
const codes = (result: { warnings: Array<{ code: string }> }) => result.warnings.map((warning) => warning.code);

describe("calculatePay", () => {
  it("takes ITIS at the default rate and both contributions on 300000 pence", async () => {
    const result = await calculatePay({ employee: employee(), runDate: "2026-06-30", grossPence: 300000 });
    expect(result).toMatchObject({ itisPence: 66000, primaryPence: 18000, secondaryPence: 19500, netPence: 216000 });
  });

  it("adds the further rate above the standard limit on 700000 pence", async () => {
    const result = await calculatePay({ employee: employee(), runDate: "2026-06-30", grossPence: 700000 });
    expect(result.primaryPence).toBe(36372);
    expect(result.secondaryPence).toBe(39403 + 2345);
  });

  it("stops the further rate at the upper limit on 3000000 pence", async () => {
    const result = await calculatePay({ employee: employee(), runDate: "2026-06-30", grossPence: 3000000 });
    expect(result.secondaryPence).toBe(39403 + 53925);
    expect(result.primaryPence).toBe(36372);
  });

  it("uses the 2027 limits for a run dated January 2027", async () => {
    const result = await calculatePay({ employee: employee(), runDate: "2027-01-31", grossPence: 700000 });
    // standard 631200 in 2027: 6% = 37872, 6.5% = 41028, 2.5% of 68800 = 1720
    expect(result.primaryPence).toBe(37872);
    expect(result.secondaryPence).toBe(41028 + 1720);
  });

  it("charges nothing below the monthly minimum earnings and starts at it", async () => {
    const below = await calculatePay({ employee: employee(), runDate: "2026-06-30", grossPence: 61799 });
    expect(below).toMatchObject({ primaryPence: 0, secondaryPence: 0 });
    expect(codes(below)).toContain("below_minimum_earnings");
    const at = await calculatePay({ employee: employee(), runDate: "2026-06-30", grossPence: 61800 });
    expect(at).toMatchObject({ primaryPence: 3708, secondaryPence: 4017 });
  });

  it("works contributions on whole pounds and ITIS on the exact pay, each rounded to the penny", async () => {
    const result = await calculatePay({ employee: employee(), runDate: "2026-06-30", grossPence: 300089 });
    expect(result.socialSecurityPayPence).toBe(300000);
    expect(result.primaryPence).toBe(18000);
    expect(result.itisPence).toBe(66020); // 22% of 3000.89 = 660.1958
  });

  it("uses a notified rate and flags a notice from an earlier year", async () => {
    const fresh = await calculatePay({ employee: employee({ itisRate: ratioFromFraction("0.2000"), itisNoticeDate: "2026-02-01" }), runDate: "2026-06-30", grossPence: 300000 });
    expect(fresh.itisPence).toBe(60000);
    expect(codes(fresh)).toEqual([]);
    const old = await calculatePay({ employee: employee({ itisRate: ratioFromFraction("0.2000"), itisNoticeDate: "2025-02-01" }), runDate: "2026-06-30", grossPence: 300000 });
    expect(codes(old)).toEqual(["rate_notice_old"]);
    const none = await calculatePay({ employee: employee(), runDate: "2026-06-30", grossPence: 300000 });
    expect(codes(none)).toEqual(["no_rate_notice"]);
  });

  it.each([
    ["2026-06-01", 1358, true],
    ["2026-06-01", 1359, false],
    ["2027-04-01", 1396, true],
    ["2027-04-01", 1397, false],
    ["2026-03-31", 1299, true],
    ["2026-01-01", 1299, true],
    ["2026-03-31", 1300, false],
  ])("checks the hourly rate against the minimum wage on %s (%i pence)", async (runDate, rate, flagged) => {
    const result = await calculatePay({ employee: employee({ payBasis: "hourly", hourlyRatePence: rate }), runDate, grossPence: 200000 });
    expect(codes(result).includes("below_minimum_wage")).toBe(flagged);
  });

  it("calculates no Class 1 for a director with 50% or more and still takes ITIS", async () => {
    const result = await calculatePay({ employee: employee({ isDirector: true, shareholdingHundredths: 5000 }), runDate: "2026-06-30", grossPence: 300000 });
    expect(result).toMatchObject({ itisPence: 66000, primaryPence: 0, secondaryPence: 0, netPence: 234000, contributionClass: "class_2" });
    const minority = await calculatePay({ employee: employee({ isDirector: true, shareholdingHundredths: 4999 }), runDate: "2026-06-30", grossPence: 300000 });
    expect(minority.primaryPence).toBe(18000);
  });

  it("gives the same totals for weekly runs as for one monthly run", async () => {
    const weekOne = await calculatePay({ employee: employee(), runDate: "2026-06-07", grossPence: 100000 });
    const weekTwo = await calculatePay({ employee: employee(), runDate: "2026-06-14", grossPence: 200000, priorGrossPence: 100000 });
    expect(weekOne.primaryPence + weekTwo.primaryPence).toBe(18000);
    expect(weekOne.secondaryPence + weekTwo.secondaryPence).toBe(19500);
    expect(weekOne.itisPence + weekTwo.itisPence).toBe(66000);
  });
});
