import type { TaxDate, TaxDates } from "@/modules/filings/tax-dates";

export { groupByKind, standingRecord } from "@/modules/filings/tax-dates";

export type PeriodParts =
  | { kind: "range"; from: string; to: string }
  | { kind: "month"; month: string }
  | { kind: "quarter"; year: string; quarter: string }
  | { kind: "plain"; text: string };

/** The period of a row as parts the page formats in the owner's language: never a raw key such as 2026-Q1. */
export function periodParts(row: { periodKey: string; periodStart: string | null; periodEnd: string | null }): PeriodParts {
  const { periodKey, periodStart, periodEnd } = row;
  if (periodStart && periodEnd) {
    if (periodStart.slice(0, 7) === periodEnd.slice(0, 7)) return { kind: "month", month: periodStart.slice(0, 7) };
    return { kind: "range", from: periodStart.slice(0, 10), to: periodEnd.slice(0, 10) };
  }
  if (/^\d{4}-(0[1-9]|1[0-2])$/.test(periodKey)) return { kind: "month", month: periodKey };
  const quarter = /^(\d{4})-Q([1-4])$/.exec(periodKey);
  if (quarter) return { kind: "quarter", year: quarter[1], quarter: quarter[2] };
  return { kind: "plain", text: periodKey };
}

/** Every date, whichever list it is in. */
export const allDates = (dates: TaxDates): TaxDate[] => [...dates.overdue, ...dates.next, ...dates.before, ...dates.done];

/** The three tax payments of a year share a sheet, so each adds which one it is. */
export function rowTestId(row: TaxDate): string {
  if (!row.sheet) return `filing-row-${row.kind}-${row.periodKey}`;
  const payment = row.kind === "personal_tax_payment" ? `-${row.periodKey.split("-")[1]}` : "";
  return `filing-row-${row.sheet.kind}-${row.sheet.periodKey}${payment}`;
}

const FIX_PAGES: ReadonlyArray<[RegExp, string]> = [
  [/waiting for a (code|category)/i, "/movements/review"],
  [/reconciled|statement|balances/i, "/bank"],
  [/business details/i, "/profile"],
  [/payroll/i, "/payroll"],
  [/Year-end question|taxable profit/i, "/year-end"],
];

const sentences = (text: string) => text.split(/(?<=\.)\s+/).map((sentence) => sentence.trim()).filter(Boolean);

export interface Blocker { text: string; /** The page that settles it. */ page: string | null; /** Settled in the forms of the sheet itself. */ form: boolean; /** Money with no category: why, and where it is settled, is asked for apart. */ unsorted: boolean }

/** What a sheet still needs, a line each. The page is known by the English words; the Spanish ones are matched by position. */
export function blockersOf(en: string, shown: string): Blocker[] {
  const english = sentences(en);
  const lines = sentences(shown);
  const matched = lines.length === english.length;
  const blockers: Blocker[] = [];
  lines.forEach((text, index) => {
    const source = matched ? english[index] : "";
    // "Enter them again." says how to settle the sentence before it: the same line.
    const last = blockers[blockers.length - 1];
    if (last?.form && /^(Enter (them|it|each owner|the registered)|Correct or remove)\b/.test(source)) { last.text += ` ${text}`; return; }
    const page = FIX_PAGES.find(([words]) => words.test(source))?.[1] ?? null;
    const unsorted = /has no category/i.test(source);
    blockers.push({ text, page, form: matched && page === null && !unsorted && !/books right/i.test(source), unsorted });
  });
  return blockers;
}
