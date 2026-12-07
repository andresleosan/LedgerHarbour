import { describe, expect, it } from "vitest";

import { readReportState, writeReportState, type ReportState } from "../../../src/app/(app)/business/[businessId]/reports/url-state";

const base: ReportState = { report: "profit-and-loss", yearId: "", from: "", to: "", at: "", comparative: false, monthly: false };
const roundTrip = (state: ReportState, current = "locale=en") => readReportState(new URLSearchParams(writeReportState(state, new URLSearchParams(current))));

describe("report url state", () => {
  it("round-trips the fields that each report uses", () => {
    const states: ReportState[] = [
      { ...base, yearId: "year-1", from: "2026-02-01", to: "2026-09-30", comparative: true, monthly: true },
      { ...base, report: "balance-sheet", at: "2026-06-30", comparative: true },
      { ...base, report: "cash", yearId: "year-2" },
      { ...base, report: "suppliers", at: "2026-01-31" },
      { ...base, report: "customers", at: "2026-12-31" },
      { ...base, report: "gst", yearId: "year-1", from: "2026-04-01", to: "2026-06-30" },
    ];
    for (const state of states) expect(roundTrip(state), state.report).toEqual(state);
  });

  it("writes the report name and drops the fields the report does not use", () => {
    const query = new URLSearchParams(writeReportState({ ...base, report: "balance-sheet", yearId: "year-1", from: "2026-01-01", to: "2026-12-31", at: "2026-06-30", comparative: true, monthly: true }, new URLSearchParams()));
    expect(query.get("report")).toBe("balance-sheet");
    expect(query.get("at")).toBe("2026-06-30");
    expect(query.get("compare")).toBe("1");
    for (const key of ["year", "from", "to", "monthly"]) expect(query.has(key), key).toBe(false);
  });

  it("falls back to the defaults for an unknown report and for malformed dates", () => {
    const state = readReportState(new URLSearchParams("report=payroll&from=yesterday&to=2026-13-40&at=2026-2-3&compare=yes&monthly=0"), "2026-12-07");
    expect(state).toEqual({ report: "profit-and-loss", yearId: "", from: "", to: "", at: "2026-12-07", comparative: false, monthly: false });
    expect(readReportState(new URLSearchParams("at=2026-02-30"), "2026-12-07").at).toBe("2026-12-07");
  });

  it("keeps the locale and any other parameter, and replaces its own on every write", () => {
    const first = writeReportState({ ...base, report: "cash", yearId: "year-1" }, new URLSearchParams("locale=es&utm=x&report=gst&year=old&monthly=1"));
    const query = new URLSearchParams(first);
    expect(query.get("locale")).toBe("es");
    expect(query.get("utm")).toBe("x");
    expect(query.getAll("report")).toEqual(["cash"]);
    expect(query.getAll("year")).toEqual(["year-1"]);
    expect(query.has("monthly")).toBe(false);
  });
});
