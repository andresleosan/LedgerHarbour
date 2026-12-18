import { describe, expect, it } from "vitest";

import { inventedReading } from "../../../src/modules/ai/fake-statement-ai";
import { readingResult } from "../../../src/modules/accounting/statement-reading";

// LH-080: what the reader copied becomes pence here, and D9 says whether it can go in. Invented statement.
describe("a statement reading in pence (LH-080)", () => {
  it("turns the invented statement into the bank, the account, the dates and its lines in pence, and it adds up", () => {
    const result = readingResult(inventedReading());
    expect(result).toMatchObject({ bankName: "Banco Ejemplo", accountNumber: "40001234567821", periodStart: "2026-11-01", periodEnd: "2026-11-30", openingPence: 125_000, closingPence: 127_830, ok: true, problems: [] });
    expect(result.rows).toEqual([
      { page: 1, line: 1, date: "2026-11-03", description: "TPV 4471 ISLAND FUEL NORTH", amountPence: -6230 },
      { page: 2, line: 1, date: "2026-11-12", description: "HARBOUR CAFE CARD TAKINGS", amountPence: 9810 },
      { page: 2, line: 2, date: "2026-11-28", description: "MONTHLY ACCOUNT FEE", amountPence: -750 },
    ]);
  });

  it("counts an amount it cannot read as a problem of its page, never as zero", () => {
    const reading = inventedReading();
    reading.pages[1].lines[0].amount = "98,10";
    const result = readingResult(reading);
    expect(result.ok).toBe(false);
    expect(result.problems).toEqual([{ kind: "not_pence", page: 2 }]);
  });

  it("says which line has a date it cannot read", () => {
    const reading = inventedReading();
    reading.pages[1].lines[1].date = "28/11/2026";
    expect(readingResult(reading).problems).toEqual([{ kind: "bad_date", page: 2, line: 2 }]);
  });

  it("says when the statement's own opening or closing cannot be read, and leaves an empty one alone", () => {
    const reading = inventedReading();
    reading.openingBalance = "1.250,00";
    reading.closingBalance = "";
    const result = readingResult(reading);
    expect(result.problems).toEqual([{ kind: "not_pence", page: 0 }]);
    expect(result.closingPence).toBeNull();
  });

  it("cannot pass a file with no pages, such as one that is not a statement or holds two accounts", () => {
    expect(readingResult({ ...inventedReading(), pages: [] })).toMatchObject({ ok: false, problems: [{ kind: "no_pages" }], rows: [] });
  });

  it("flags a line dated outside the statement's own dates, and treats dates read the wrong way round as unread", () => {
    const outside = inventedReading();
    outside.pages[0].lines[0].date = "2026-10-31";
    expect(readingResult(outside)).toMatchObject({ ok: false, problems: [{ kind: "outside_period", page: 1, line: 1 }] });
    const swapped = inventedReading();
    swapped.periodStart = "2026-11-30";
    swapped.periodEnd = "2026-11-01";
    expect(readingResult(swapped)).toMatchObject({ periodStart: null, periodEnd: null, ok: true });
  });
});

