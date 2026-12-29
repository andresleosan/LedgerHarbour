import { describe, expect, it } from "vitest";

import { periodParts, standingRecord } from "@/app/(app)/business/[businessId]/filings/rows";

describe("periodParts", () => {
  it("reads a month key", () => {
    expect(periodParts({ periodKey: "2026-01", periodStart: null, periodEnd: null })).toEqual({ kind: "month", month: "2026-01" });
  });
  it("reads a quarter key", () => {
    expect(periodParts({ periodKey: "2026-Q1", periodStart: null, periodEnd: null })).toEqual({ kind: "quarter", year: "2026", quarter: "1" });
  });
  it("keeps a bare year as plain text", () => {
    expect(periodParts({ periodKey: "2026", periodStart: null, periodEnd: null })).toEqual({ kind: "plain", text: "2026" });
  });
  it("prefers the dates: one month is a month, anything longer is a range", () => {
    expect(periodParts({ periodKey: "2026-Q1", periodStart: "2026-01-01", periodEnd: "2026-01-31" })).toEqual({ kind: "month", month: "2026-01" });
    expect(periodParts({ periodKey: "2026-Q1", periodStart: "2026-01-01", periodEnd: "2026-03-31" })).toEqual({ kind: "range", from: "2026-01-01", to: "2026-03-31" });
    expect(periodParts({ periodKey: "2026", periodStart: "2026-01-01", periodEnd: "2026-12-31" })).toEqual({ kind: "range", from: "2026-01-01", to: "2026-12-31" });
  });
  it("uses the key when only one date is known", () => {
    expect(periodParts({ periodKey: "2026-02", periodStart: "2026-02-01", periodEnd: null })).toEqual({ kind: "month", month: "2026-02" });
  });
});

describe("standingRecord", () => {
  it("keeps a filing or payment date only while the status still stands behind it", () => {
    expect(standingRecord({ status: "paid", filedOn: "2026-10-01", paidOn: "2026-10-20" })).toEqual({ filedOn: "2026-10-01", paidOn: "2026-10-20" });
    expect(standingRecord({ status: "paid", filedOn: null, paidOn: "2026-10-20" })).toEqual({ filedOn: null, paidOn: "2026-10-20" });
    expect(standingRecord({ status: "filed", filedOn: "2026-10-01", paidOn: "2026-10-20" })).toEqual({ filedOn: "2026-10-01", paidOn: null });
    expect(standingRecord({ status: "approved", filedOn: "2026-10-01", paidOn: "2026-10-20" })).toEqual({ filedOn: null, paidOn: null });
  });
});
