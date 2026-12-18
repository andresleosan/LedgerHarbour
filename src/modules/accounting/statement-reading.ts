import type { StatementReading } from "../ai/statement-ai-contract";
import { parsePounds } from "./money";
import { checkStatementBalances, type BalanceProblem } from "./statement-balance-check";

/** A problem of the reading as a whole: a balance problem (D9), or a date that is not YYYY-MM-DD. Page 0 is the statement's own summary. */
export type ReadingProblem = BalanceProblem | { kind: "bad_date"; page: number; line: number } | { kind: "outside_period"; page: number; line: number };

export interface ReadingRow {
  page: number;
  /** From 1 within its page. */
  line: number;
  date: string;
  description: string;
  amountPence: number;
}

export interface ReadingResult {
  bankName: string;
  accountNumber: string;
  periodStart: string | null;
  periodEnd: string | null;
  /** The statement's own opening and closing; null when it prints none apart from the pages. */
  openingPence: number | null;
  closingPence: number | null;
  rows: ReadingRow[];
  problems: ReadingProblem[];
  /** D9 passed and every date is readable: only then can the owner confirm it. */
  ok: boolean;
}

const ISO = /^\d{4}-\d{2}-\d{2}$/;
const validDate = (value: string) => ISO.test(value) && new Date(`${value}T00:00:00Z`).toISOString().startsWith(value);

/** Empty means not printed; anything else must be pounds with a dot, or it is unreadable (NaN), never zero. */
function pence(text: string): number | null {
  const trimmed = text.trim();
  if (trimmed === "") return null;
  try {
    return parsePounds(trimmed);
  } catch {
    return Number.NaN;
  }
}

/** LH-080: what the reader copied, in pence, with every D9 problem and unreadable date. Nothing is added up by the reader. */
export function readingResult(reading: StatementReading): ReadingResult {
  const pages = reading.pages.map((page) => ({
    page: page.page,
    openingPence: pence(page.openingBalance),
    closingPence: pence(page.closingBalance),
    lines: page.lines.map((line) => ({ date: line.date.trim(), description: line.description.trim(), amountPence: pence(line.amount) ?? Number.NaN, balancePence: pence(line.balance) })),
  }));
  const openingPence = pence(reading.openingBalance);
  const closingPence = pence(reading.closingBalance);
  const summaryReadable = [openingPence, closingPence].every((value) => value === null || Number.isSafeInteger(value));
  const balances = checkStatementBalances({ openingPence: summaryReadable ? openingPence : null, closingPence: summaryReadable ? closingPence : null, pages });
  const problems: ReadingProblem[] = [...(summaryReadable ? [] : [{ kind: "not_pence" as const, page: 0 }]), ...balances.problems];
  // Dates the statement prints for itself; read the wrong way round, they count as unread and the lines give the dates.
  const start = validDate(reading.periodStart.trim()) ? reading.periodStart.trim() : null;
  const end = validDate(reading.periodEnd.trim()) ? reading.periodEnd.trim() : null;
  const period = start && end && start <= end ? { start, end } : null;
  for (const page of pages) {
    page.lines.forEach((line, index) => {
      if (!validDate(line.date)) problems.push({ kind: "bad_date", page: page.page, line: index + 1 });
      else if (period && (line.date < period.start || line.date > period.end)) problems.push({ kind: "outside_period", page: page.page, line: index + 1 });
    });
  }
  return {
    bankName: reading.bankName.trim(),
    accountNumber: reading.accountNumber.replace(/\s+/g, ""),
    periodStart: period?.start ?? null,
    periodEnd: period?.end ?? null,
    openingPence: summaryReadable ? openingPence : null,
    closingPence: summaryReadable ? closingPence : null,
    rows: pages.flatMap((page) => page.lines.map((line, index) => ({ page: page.page, line: index + 1, date: line.date, description: line.description, amountPence: line.amountPence }))),
    problems,
    ok: problems.length === 0,
  };
}
