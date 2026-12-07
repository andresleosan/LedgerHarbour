import { describe, expect, it } from "vitest";

import { formatDate, formatDateRange, formatDateTime, formatMoney, formatMonth } from "@/ui/format";

describe("format", () => {
  it("writes money the same in both languages", () => {
    expect(formatMoney(-55219)).toBe("-£552.19");
    expect(formatMoney(619817)).toBe("£6,198.17");
    expect(formatMoney(5)).toBe("£0.05");
    expect(formatMoney(0)).toBe("£0.00");
    expect(formatMoney(123456789)).toBe("£1,234,567.89");
  });

  it("writes a calendar date without moving it across a timezone", () => {
    expect(formatDate("2026-12-15", "en")).toBe("15 Dec 2026");
    expect(formatDate("2026-12-07", "es")).toBe("7 dic 2026");
    expect(formatDate("2026-01-01", "en")).toBe("1 Jan 2026");
  });

  it("writes a timestamp in Jersey time", () => {
    expect(formatDateTime("2026-07-01T12:00:00Z", "en")).toContain("13:00");
    expect(formatDateTime("2026-01-01T12:00:00Z", "en")).toContain("12:00");
  });

  it("writes a month and a range", () => {
    expect(formatMonth("2026-12", "en")).toBe("December 2026");
    expect(formatMonth("2026-12", "es")).toBe("diciembre de 2026");
    expect(formatDateRange("2026-04-01", "2026-06-30", "en")).toBe("1 Apr 2026 – 30 Jun 2026");
  });
});
