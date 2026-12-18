/**
 * LH-080 (D9): a statement read from a PDF goes in only if its balances add up to the penny. The reader copies what
 * is printed; this code does every sum, so a misread line shows up here and never reaches the books.
 */

export interface ReadLine {
  date: string;
  description: string;
  /** Money out is negative. */
  amountPence: number;
  /** The running balance printed after the line, when the statement shows one. */
  balancePence: number | null;
}

export interface ReadPage {
  /** As printed, from 1. */
  page: number;
  openingPence: number | null;
  closingPence: number | null;
  lines: ReadLine[];
}

export interface ReadStatement {
  /** The statement's own opening and closing (a summary box); null when it prints none apart from the pages'. */
  openingPence: number | null;
  closingPence: number | null;
  pages: ReadPage[];
}

export type BalanceProblem =
  | { kind: "no_pages" }
  | { kind: "not_pence"; page: number }
  | { kind: "missing_balances"; page: number }
  | { kind: "page_does_not_add_up"; page: number; printedPence: number; computedPence: number }
  | { kind: "line_balance"; page: number; line: number; printedPence: number; computedPence: number }
  | { kind: "pages_do_not_join"; page: number; previousClosingPence: number; openingPence: number }
  | { kind: "statement_opening"; printedPence: number; firstPagePence: number }
  | { kind: "statement_closing"; printedPence: number; lastPagePence: number };

const pence = (value: number | null): value is number => value !== null && Number.isSafeInteger(value);

export function checkStatementBalances(statement: ReadStatement): { ok: boolean; problems: BalanceProblem[] } {
  const problems: BalanceProblem[] = [];
  if (statement.pages.length === 0) return { ok: false, problems: [{ kind: "no_pages" }] };
  let previous: ReadPage | null = null;
  for (const current of statement.pages) {
    const amounts = current.lines.flatMap((line) => [line.amountPence, ...(line.balancePence === null ? [] : [line.balancePence])]);
    if (!amounts.every((value) => Number.isSafeInteger(value)) || [current.openingPence, current.closingPence].some((value) => value !== null && !Number.isSafeInteger(value))) {
      problems.push({ kind: "not_pence", page: current.page });
    } else if (!pence(current.openingPence) || !pence(current.closingPence)) {
      problems.push({ kind: "missing_balances", page: current.page });
    } else {
      let running = current.openingPence;
      current.lines.forEach((line, index) => {
        running += line.amountPence;
        if (line.balancePence !== null && line.balancePence !== running) problems.push({ kind: "line_balance", page: current.page, line: index + 1, printedPence: line.balancePence, computedPence: running });
      });
      if (running !== current.closingPence) problems.push({ kind: "page_does_not_add_up", page: current.page, printedPence: current.closingPence, computedPence: running });
      if (previous && pence(previous.closingPence) && previous.closingPence !== current.openingPence) {
        problems.push({ kind: "pages_do_not_join", page: current.page, previousClosingPence: previous.closingPence, openingPence: current.openingPence });
      }
    }
    previous = current;
  }
  const first = statement.pages[0];
  const last = statement.pages[statement.pages.length - 1];
  if (pence(statement.openingPence) && pence(first.openingPence) && statement.openingPence !== first.openingPence) problems.push({ kind: "statement_opening", printedPence: statement.openingPence, firstPagePence: first.openingPence });
  if (pence(statement.closingPence) && pence(last.closingPence) && statement.closingPence !== last.closingPence) problems.push({ kind: "statement_closing", printedPence: statement.closingPence, lastPagePence: last.closingPence });
  return { ok: problems.length === 0, problems };
}
