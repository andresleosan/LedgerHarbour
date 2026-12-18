import { describe, expect, it } from "vitest";

import { checkStatementBalances, type ReadPage } from "../../../src/modules/accounting/statement-balance-check";

// LH-080 (D9): a statement read from a PDF goes in only if its balances add up to the penny. Invented figures.
const line = (amountPence: number, balancePence: number | null = null) => ({ date: "2026-11-02", description: "Invented line", amountPence, balancePence });
const page = (number: number, openingPence: number | null, closingPence: number | null, lines = [line(-1000), line(2500)]): ReadPage => ({ page: number, openingPence, closingPence, lines });

describe("statement balance check (D9)", () => {
  it("passes a statement whose pages each add up, join each other and match its own opening and closing", () => {
    expect(checkStatementBalances({ openingPence: 125_000, closingPence: 128_000, pages: [page(1, 125_000, 126_500), page(2, 126_500, 128_000)] })).toEqual({ ok: true, problems: [] });
  });

  it("says which page does not add up, with what is printed and what its lines give", () => {
    const result = checkStatementBalances({ openingPence: null, closingPence: null, pages: [page(1, 125_000, 126_500), page(2, 126_500, 129_240)] });
    expect(result).toEqual({ ok: false, problems: [{ kind: "page_does_not_add_up", page: 2, printedPence: 129_240, computedPence: 128_000 }] });
  });

  it("says where two pages do not join", () => {
    const result = checkStatementBalances({ openingPence: null, closingPence: null, pages: [page(1, 125_000, 126_500), page(2, 126_600, 128_100)] });
    expect(result.problems).toEqual([{ kind: "pages_do_not_join", page: 2, previousClosingPence: 126_500, openingPence: 126_600 }]);
  });

  it("cannot pass a page without both balances: there is nothing to check its lines against", () => {
    const result = checkStatementBalances({ openingPence: null, closingPence: null, pages: [page(1, 125_000, null)] });
    expect(result).toEqual({ ok: false, problems: [{ kind: "missing_balances", page: 1 }] });
  });

  it("checks each printed running balance against the page's opening and the lines before it", () => {
    const lines = [line(-1000, 124_000), line(2500, 126_400)];
    const result = checkStatementBalances({ openingPence: null, closingPence: null, pages: [page(1, 125_000, 126_500, lines)] });
    expect(result.problems).toEqual([{ kind: "line_balance", page: 1, line: 2, printedPence: 126_400, computedPence: 126_500 }]);
  });

  it("matches the statement's own opening and closing with the first and the last page", () => {
    const result = checkStatementBalances({ openingPence: 120_000, closingPence: 130_000, pages: [page(1, 125_000, 126_500)] });
    expect(result.problems).toEqual([
      { kind: "statement_opening", printedPence: 120_000, firstPagePence: 125_000 },
      { kind: "statement_closing", printedPence: 130_000, lastPagePence: 126_500 },
    ]);
  });

  it("refuses a statement with no pages, or with an amount that is not whole pence", () => {
    expect(checkStatementBalances({ openingPence: null, closingPence: null, pages: [] })).toEqual({ ok: false, problems: [{ kind: "no_pages" }] });
    expect(checkStatementBalances({ openingPence: null, closingPence: null, pages: [page(1, 125_000, 126_500, [line(-1000.5), line(2500.5)])] }).problems).toEqual([{ kind: "not_pence", page: 1 }]);
  });

  it("passes a page with no lines when its balance does not move", () => {
    expect(checkStatementBalances({ openingPence: 125_000, closingPence: 125_000, pages: [page(1, 125_000, 125_000, [])] })).toEqual({ ok: true, problems: [] });
  });
});
