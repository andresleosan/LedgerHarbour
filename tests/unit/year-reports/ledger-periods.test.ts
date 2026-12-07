import { describe, expect, it } from "vitest";

import { daysBetween, kindProblem, lastFullMonth } from "../../../src/app/(app)/business/[businessId]/ledger/periods";

describe("lastFullMonth", () => {
  it("is the calendar month before the given day", () => {
    expect(lastFullMonth("2026-12-07")).toEqual({ from: "2026-11-01", to: "2026-11-30" });
    expect(lastFullMonth("2026-08-31")).toEqual({ from: "2026-07-01", to: "2026-07-31" });
  });

  it("gives December of the year before in January", () => {
    expect(lastFullMonth("2027-01-15")).toEqual({ from: "2026-12-01", to: "2026-12-31" });
  });

  it("knows the length of February, leap year included", () => {
    expect(lastFullMonth("2026-03-01")).toEqual({ from: "2026-02-01", to: "2026-02-28" });
    expect(lastFullMonth("2028-03-01")).toEqual({ from: "2028-02-01", to: "2028-02-29" });
  });
});

describe("daysBetween", () => {
  it("counts both end days", () => {
    expect(daysBetween("2026-11-01", "2026-11-30")).toBe(30);
    expect(daysBetween("2026-05-05", "2026-05-05")).toBe(1);
    expect(daysBetween("2026-01-01", "2026-12-31")).toBe(365);
    expect(daysBetween("2028-01-01", "2028-12-31")).toBe(366);
  });
});

describe("kindProblem", () => {
  it("refuses a month that runs for more than 31 days", () => {
    expect(kindProblem("month", "2026-01-01", "2026-12-31")).toBe("tooLongForMonth");
    expect(kindProblem("month", "2026-01-01", "2026-02-01")).toBe("tooLongForMonth");
  });

  it("accepts a month of 31 days or fewer", () => {
    expect(kindProblem("month", "2026-12-01", "2026-12-31")).toBeNull();
    expect(kindProblem("month", "2026-02-01", "2026-02-28")).toBeNull();
  });

  it("refuses a year that runs for more than 366 days and accepts one that does not", () => {
    expect(kindProblem("year", "2026-01-01", "2027-01-02")).toBe("tooLongForYear");
    expect(kindProblem("year", "2028-01-01", "2028-12-31")).toBeNull();
    expect(kindProblem("year", "2026-01-01", "2026-12-31")).toBeNull();
  });

  it("does not limit a GST period", () => {
    expect(kindProblem("gst_period", "2026-01-01", "2026-12-31")).toBeNull();
  });
});
