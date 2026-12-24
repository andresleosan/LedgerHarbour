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

/**
 * The lines the owner has to look at, with the reader's doubts about each: those it was not sure of and those a check
 * points at. One the owner already corrected is no longer a doubt, unless a check still points at it.
 */
export function linesToCheck(proposal: { warnings: ReadonlyArray<{ page: number; line: number | null; code: string }>; problems: readonly ReadingProblem[] }, corrected: ReadonlySet<string>): Map<string, string[]> {
  const found = new Map<string, string[]>();
  for (const { page, line, code } of proposal.warnings) {
    if (line === null || corrected.has(rowKey({ page, line }))) continue;
    const codes = found.get(rowKey({ page, line })) ?? [];
    if (!codes.includes(code)) codes.push(code);
    found.set(rowKey({ page, line }), codes);
  }
  for (const problem of proposal.problems) {
    if ("line" in problem && !found.has(rowKey(problem))) found.set(rowKey(problem), []);
  }
  return found;
}
