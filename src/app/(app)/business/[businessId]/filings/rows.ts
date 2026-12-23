import type { FilingRow } from "@/modules/filings/service";

export type Bucket = "inProgress" | "overdue" | "soon" | "later" | "done";
export type StatusTone = "positive" | "negative" | "warning" | "neutral";
export type PeriodParts =
  | { kind: "range"; from: string; to: string }
  | { kind: "month"; month: string }
  | { kind: "quarter"; year: string; quarter: string }
  | { kind: "plain"; text: string };

const SOON_DAYS = 60;
const DAY_MS = 86_400_000;

/** The status decides: a step back below filed keeps the filing date, and the return is due again. */
function isDone(row: FilingRow): boolean {
  return row.obligationStatus === "filed" || row.obligationStatus === "paid";
}

/** The filing and payment dates the status still stands behind: a step back keeps the dates, not the record. */
export function standingRecord(obligation: { status: string; filedOn: string | null; paidOn: string | null }): { filedOn: string | null; paidOn: string | null } {
  return {
    filedOn: obligation.status === "filed" || obligation.status === "paid" ? obligation.filedOn : null,
    paidOn: obligation.status === "paid" ? obligation.paidOn : null,
  };
}

function dayNumber(isoDate: string): number {
  return Math.floor(Date.parse(`${isoDate.slice(0, 10)}T00:00:00Z`) / DAY_MS);
}

/** Which group of "What is due" a row belongs to. `today` is YYYY-MM-DD. The first match wins. */
export function bucketOf(row: FilingRow, today: string): Bucket {
  if (isDone(row)) return "done";
  if (row.pack) return "inProgress";
  if (row.dueDate < today) return "overdue";
  if (dayNumber(row.dueDate) - dayNumber(today) <= SOON_DAYS) return "soon";
  return "later";
}

/** By due date, then kind, then period. Returns a new list. */
export function sortRows(rows: FilingRow[]): FilingRow[] {
  return [...rows].sort((a, b) => a.dueDate.localeCompare(b.dueDate) || a.kind.localeCompare(b.kind) || a.periodKey.localeCompare(b.periodKey));
}

/** One status per row: `key` is a path in the filings messages (`status.draft`, `obligation.filed`, `rows.notPrepared`). */
export function statusOf(row: FilingRow): { key: string; tone: StatusTone } {
  if (isDone(row)) {
    return { key: `obligation.${row.obligationStatus}`, tone: "positive" };
  }
  if (row.pack?.status === "invalid") return { key: "status.invalid", tone: "negative" };
  if (row.pack?.status === "approved") return { key: "status.approved", tone: "positive" };
  if (row.pack?.status === "draft") return { key: "status.draft", tone: "warning" };
  if (row.obligationStatus === "books_incomplete") return { key: "obligation.books_incomplete", tone: "warning" };
  if (row.obligationStatus === "ready_to_review") return { key: "obligation.ready_to_review", tone: "neutral" };
  return { key: "rows.notPrepared", tone: "neutral" };
}

/** The period of a row as parts the page formats in the owner's language: never a raw key such as 2026-Q1. */
export function periodParts(row: Pick<FilingRow, "periodKey" | "periodStart" | "periodEnd">): PeriodParts {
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

/** One line of a list: a single return, or the same return repeated for several periods, the oldest first. */
export interface FilingGroup { kind: FilingRow["kind"]; rows: FilingRow[] }

/** Puts the periods of a repeated return under one line, where its oldest one was. `rows` comes sorted by due date. */
export function groupByKind(rows: FilingRow[]): FilingGroup[] {
  const groups = new Map<string, FilingGroup>();
  for (const row of rows) {
    const group = groups.get(row.kind);
    if (group) group.rows.push(row);
    else groups.set(row.kind, { kind: row.kind, rows: [row] });
  }
  return [...groups.values()];
}
