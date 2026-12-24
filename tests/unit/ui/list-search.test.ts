import { describe, expect, it } from "vitest";

import { matchesSearch } from "@/ui/primitives/list-search";
import { yearHolding } from "@/ui/start-books/start-books";

describe("searching a long list", () => {
  const row = "Panadería El Muelle · INV-0042 · 3 dic 2026 · £1,234.50";
  it("ignores accents and capitals and takes the words in any order", () => {
    expect(matchesSearch(row, "muelle PANADERIA")).toBe(true);
    expect(matchesSearch(row, "inv-0042")).toBe(true);
    expect(matchesSearch(row, "muelle taxi")).toBe(false);
    expect(matchesSearch(row, "   ")).toBe(true);
  });
  it("finds an amount however it is typed", () => {
    for (const typed of ["1234.50", "1,234.50", "£1,234.50", "1.234,50", "1234,50"]) expect(matchesSearch(row, typed), typed).toBe(true);
    expect(matchesSearch(row, "1235")).toBe(false);
  });
});

describe("the first year", () => {
  it("holds today and ends on the business's own year end", () => {
    expect(yearHolding("2026-12-24", { month: 12, day: 31 })).toEqual({ startDate: "2026-01-01", endDate: "2026-12-31" });
    expect(yearHolding("2026-12-24", { month: 3, day: 31 })).toEqual({ startDate: "2026-04-01", endDate: "2027-03-31" });
    expect(yearHolding("2026-03-31", { month: 3, day: 31 })).toEqual({ startDate: "2025-04-01", endDate: "2026-03-31" });
    expect(yearHolding("2027-05-01", { month: 2, day: 29 })).toEqual({ startDate: "2027-03-01", endDate: "2028-02-29" });
  });
});
