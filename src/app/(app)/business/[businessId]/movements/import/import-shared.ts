import type { messages } from "@/i18n/config";
import type { StatementMapping } from "@/modules/accounting/statement-csv";

export type Copy = (typeof messages)["en"]["statementImport"];
export type Columns = { kind: "single" | "pair"; date: string; description: string; amount: string; moneyIn: string; moneyOut: string; reference?: number };
export type Result = { ok: true; body: unknown } | { ok: false; code?: string };
/** A row's problem: about its category control (shown under it) or about the request (shown in the row). */
export type RowError = { on: "field" | "row"; text: string };

export const PAGE = 50;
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
