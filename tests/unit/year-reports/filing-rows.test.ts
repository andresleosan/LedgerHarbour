import { describe, expect, it } from "vitest";

import { bucketOf, periodParts, sortRows, standingRecord, statusOf } from "@/app/(app)/business/[businessId]/filings/rows";
import type { FilingRow } from "@/modules/filings/service";

const TODAY = "2026-12-07";

function row(overrides: Partial<FilingRow> = {}): FilingRow {
  return {
    kind: "self_employment", periodKey: "2026", obligationKind: "self_employment", dueDate: "2027-10-31",
    periodStart: null, periodEnd: null, obligationStatus: "not_started", filedOn: null, paidOn: null, pack: null,
    ...overrides,
  };
}
const withPack = (status: "draft" | "approved" | "invalid"): FilingRow["pack"] => ({ id: "p1", status } as unknown as FilingRow["pack"]);

describe("bucketOf", () => {
  it("puts a filed or paid row in done, even when it is past due", () => {
    expect(bucketOf(row({ obligationStatus: "filed", filedOn: "2026-10-01", dueDate: "2026-09-30" }), TODAY)).toBe("done");
    expect(bucketOf(row({ obligationStatus: "paid", paidOn: "2026-11-01", dueDate: "2026-09-30" }), TODAY)).toBe("done");
    expect(bucketOf(row({ obligationStatus: "filed", dueDate: "2026-09-30" }), TODAY)).toBe("done");
    expect(bucketOf(row({ obligationStatus: "paid" }), TODAY)).toBe("done");
  });
  it("does not put a row stepped back below filed in done, though it keeps its filing date", () => {
    expect(bucketOf(row({ obligationStatus: "approved", filedOn: "2026-10-01", dueDate: "2026-09-30" }), TODAY)).toBe("overdue");
    expect(bucketOf(row({ obligationStatus: "approved", filedOn: "2026-10-01", pack: withPack("approved") }), TODAY)).toBe("inProgress");
  });
  it("puts a row with a pack in progress, even when it is past due", () => {
    expect(bucketOf(row({ pack: withPack("draft"), dueDate: "2026-09-30" }), TODAY)).toBe("inProgress");
    expect(bucketOf(row({ pack: withPack("approved") }), TODAY)).toBe("inProgress");
    expect(bucketOf(row({ pack: withPack("invalid") }), TODAY)).toBe("inProgress");
  });
  it("puts a row due before today in overdue and today itself in soon", () => {
    expect(bucketOf(row({ dueDate: "2026-12-06" }), TODAY)).toBe("overdue");
    expect(bucketOf(row({ dueDate: TODAY }), TODAY)).toBe("soon");
  });
  it("puts a row due in at most 60 days in soon and the rest in later", () => {
    expect(bucketOf(row({ dueDate: "2027-02-05" }), TODAY)).toBe("soon"); // 60 days after 2026-12-07
    expect(bucketOf(row({ dueDate: "2027-02-06" }), TODAY)).toBe("later");
    expect(bucketOf(row({ dueDate: "2027-10-31" }), TODAY)).toBe("later");
  });
});

describe("sortRows", () => {
  it("orders by due date, then kind, then period, without changing the input", () => {
    const a = row({ dueDate: "2027-01-31", kind: "gst_return", periodKey: "2026-Q4" });
    const b = row({ dueDate: "2026-12-31", kind: "self_employment", periodKey: "2026" });
    const c = row({ dueDate: "2026-12-31", kind: "gst_return", periodKey: "2026-Q3" });
    const d = row({ dueDate: "2026-12-31", kind: "gst_return", periodKey: "2026-Q2" });
    const input = [a, b, c, d];
    expect(sortRows(input)).toEqual([d, c, b, a]);
    expect(input).toEqual([a, b, c, d]);
  });
});

describe("statusOf", () => {
  it("shows the filing record before anything else", () => {
    expect(statusOf(row({ obligationStatus: "filed", filedOn: "2026-10-01", pack: withPack("approved") }))).toEqual({ key: "obligation.filed", tone: "positive" });
    expect(statusOf(row({ obligationStatus: "paid", paidOn: "2026-10-01", filedOn: "2026-09-01" }))).toEqual({ key: "obligation.paid", tone: "positive" });
    expect(statusOf(row({ obligationStatus: "approved", filedOn: "2026-10-01", pack: withPack("approved") }))).toEqual({ key: "status.approved", tone: "positive" });
    expect(statusOf(row({ obligationStatus: "paid", pack: withPack("invalid") }))).toEqual({ key: "obligation.paid", tone: "positive" });
    expect(statusOf(row({ obligationStatus: "filed" }))).toEqual({ key: "obligation.filed", tone: "positive" });
  });
  it("shows the pack status next: invalid, approved, draft", () => {
    expect(statusOf(row({ pack: withPack("invalid") }))).toEqual({ key: "status.invalid", tone: "negative" });
    expect(statusOf(row({ pack: withPack("approved") }))).toEqual({ key: "status.approved", tone: "positive" });
    expect(statusOf(row({ pack: withPack("draft"), obligationStatus: "books_incomplete" }))).toEqual({ key: "status.draft", tone: "warning" });
  });
  it("falls back to the obligation status, then to not prepared", () => {
    expect(statusOf(row({ obligationStatus: "books_incomplete" }))).toEqual({ key: "obligation.books_incomplete", tone: "warning" });
    expect(statusOf(row({ obligationStatus: "ready_to_review" }))).toEqual({ key: "obligation.ready_to_review", tone: "neutral" });
    expect(statusOf(row({ obligationStatus: "not_started" }))).toEqual({ key: "rows.notPrepared", tone: "neutral" });
  });
});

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
