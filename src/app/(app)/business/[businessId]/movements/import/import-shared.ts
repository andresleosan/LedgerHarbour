import type { messages, SupportedLocale } from "@/i18n/config";
import type { StatementMapping } from "@/modules/accounting/statement-csv";
import type { ReadingProblem } from "@/modules/accounting/statement-reading";
import { formatDate, formatDateRange } from "@/ui/format";

export type Copy = (typeof messages)["en"]["statementImport"];
export type Columns = { kind: "single" | "pair"; date: string; description: string; amount: string; moneyIn: string; moneyOut: string; reference?: number };
export type Result = { ok: true; body: unknown } | { ok: false; code?: string };

export const noColumns: Columns = { kind: "single", date: "", description: "", amount: "", moneyIn: "", moneyOut: "" };

export const fill = (text: string, values: Record<string, string | number>) => text.replace(/\{(\w+)\}/g, (match, key: string) => key in values ? String(values[key]) : match);
export const pick = <T extends Record<string, string>>(table: T, code: string | undefined, fallback: string) => code && code in table ? table[code as keyof T] : fallback;

export function columnsFrom(mapping: StatementMapping | null): Columns {
  if (!mapping) return noColumns;
  const base = { date: String(mapping.date), description: String(mapping.description), reference: mapping.reference };
  return "amount" in mapping
    ? { ...noColumns, ...base, kind: "single", amount: String(mapping.amount) }
    : { ...noColumns, ...base, kind: "pair", moneyIn: String(mapping.moneyIn), moneyOut: String(mapping.moneyOut) };
}

export function mappingFrom(columns: Columns): StatementMapping | null {
  const needed = columns.kind === "single" ? [columns.date, columns.description, columns.amount] : [columns.date, columns.description, columns.moneyIn, columns.moneyOut];
  if (needed.some((value) => value === "")) return null;
  const base = { date: Number(columns.date), description: Number(columns.description), ...(columns.reference === undefined ? {} : { reference: columns.reference }) };
  return columns.kind === "single" ? { ...base, amount: Number(columns.amount) } : { ...base, moneyIn: Number(columns.moneyIn), moneyOut: Number(columns.moneyOut) };
}

export const rowKey = (row: { page: number; line: number }) => `${row.page}:${row.line}`;

/** "***********821" as the owner knows it: "···821". */
export const shortNumber = (masked: string) => masked.replace(/\*+/, "···");

/** "1–30 Nov 2026" inside one month; both dates in full otherwise. */
export const statementDates = (from: string, to: string, locale: SupportedLocale) =>
  from.slice(0, 7) === to.slice(0, 7) && from !== to ? `${Number(from.slice(8, 10))}–${formatDate(to, locale)}` : formatDateRange(from, to, locale);

/** What a row says about itself, by the key of its words. */
export type LineDoubt = "check_amount" | "balance_mismatch" | "bad_amount" | "bad_date" | "outside_period" | "not_in_document" | "readers_disagree" | "other";

/**
 * The problems worth telling: a wrong amount makes every balance after it differ by the same, and those say nothing new.
 * Only where the difference changes is there something to look at.
 */
export function rootProblems(problems: readonly ReadingProblem[]): ReadingProblem[] {
  const gaps = new Map<number, number>();
  return problems.filter((problem) => {
    if (problem.kind !== "line_balance" && problem.kind !== "page_does_not_add_up") return true;
    const gap = problem.printedPence - problem.computedPence;
    const repeated = gaps.get(problem.page) === gap;
    gaps.set(problem.page, gap);
    return !repeated;
  });
}

/** What the notice may say of the balances: they are wrong, they could not be checked, or only dates are. */
export function problemTone(problems: readonly ReadingProblem[]): "balances" | "unread" | "dates" {
  if (problems.some(({ kind }) => kind === "line_balance" || kind === "page_does_not_add_up" || kind === "pages_do_not_join" || kind === "statement_opening" || kind === "statement_closing")) return "balances";
  return problems.every(({ kind }) => kind === "bad_date" || kind === "outside_period") ? "dates" : "unread";
}

/**
 * The lines the owner has to look at, with what to look at in each: those the reader was not sure of and those a check
 * points at. One already corrected is no longer the reader's doubt. A row speaks of the balance only where the app's own
 * check finds it wrong; the reader's mark on a statement that adds up asks for the amount, so row and notice never disagree.
 */
export function linesToCheck(proposal: { warnings: ReadonlyArray<{ page: number; line: number | null; code: string }>; problems: readonly ReadingProblem[]; rows: ReadonlyArray<{ page: number; line: number; amountPence: number }> }, corrected: ReadonlySet<string>): Map<string, LineDoubt[]> {
  const found = new Map<string, LineDoubt[]>();
  const add = (row: { page: number; line: number }, doubt: LineDoubt) => {
    const doubts = found.get(rowKey(row)) ?? [];
    if (!doubts.includes(doubt)) found.set(rowKey(row), [...doubts, doubt]);
  };
  const problems = rootProblems(proposal.problems);
  for (const row of proposal.rows) if (!Number.isSafeInteger(row.amountPence)) add(row, "bad_amount");
  for (const problem of problems) {
    if (problem.kind === "line_balance") add(problem, "balance_mismatch");
    else if (problem.kind === "bad_date" || problem.kind === "outside_period") add(problem, problem.kind);
  }
  for (const { page, line, code } of proposal.warnings) {
    if (line === null || corrected.has(rowKey({ page, line }))) continue;
    if (code !== "balance_mismatch") add({ page, line }, code === "not_in_document" || code === "readers_disagree" ? code : "other");
    else if (found.get(rowKey({ page, line }))?.some((doubt) => doubt === "balance_mismatch" || doubt === "bad_amount")) continue;
    else add({ page, line }, problems.some((problem) => problem.kind === "page_does_not_add_up" && problem.page === page) ? "balance_mismatch" : "check_amount");
  }
  return found;
}
