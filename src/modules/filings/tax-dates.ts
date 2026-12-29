import type { PendingAlert } from "../experience/pending";
import type { ObligationPeriodView, SetupState } from "../profile/service";
import type { PackKind } from "./types";

/** What is left: send it, pay it, or say whether there was anything to pay (nobody knows the amount). */
export type Left = "file" | "pay" | "askPay";

export interface TaxDate extends Pick<ObligationPeriodView, "kind" | "periodKey" | "periodStart" | "periodEnd" | "dueDate" | "status" | "authority" | "feePence" | "filedReference" | "paidReference"> {
  /** `${kind}:${periodKey}`: the keys PATCH /obligations takes. */
  id: string;
  /** Only while the status stands behind them: a step back keeps the dates in the database, not here. */
  filedOn: string | null;
  paidOn: string | null;
  left: Left | null;
  /** From the latest sheet. 0: nothing to pay. null: not known. */
  amountPence: number | null;
  /** The first day it can be prepared, while that is still ahead. */
  readyOn: string | null;
  /** The sheet that prepares it (the three tax payments of a year share one), or null when no sheet does. */
  sheet: { kind: PackKind; periodKey: string; packId: string | null; status: "draft" | "approved" | "invalid" | null } | null;
}

export interface TaxDates {
  today: string;
  joinedOn: string | null;
  setup: SetupState;
  canEdit: boolean;
  /** The owner: the only one who can mark something never approved, or go back. */
  canApprove: boolean;
  /** Each list by due date, then id. A row is in exactly one. */
  overdue: TaxDate[];
  next: TaxDate[];
  before: TaxDate[];
  done: TaxDate[];
}

export const SOON_DAYS = 60;
const PAY_ONLY = new Set(["personal_tax_payment", "class2_contribution", "gst_interim_payment"]);
/** Sent and paid by the same date. */
const PAID_TOO = new Set(["gst_return", "employer_return"]);
const ONE_STEP = new Set(["accounts_approval", "business_name_renewal", "business_licence_renewal"]);

export const payOnly = (kind: string): boolean => PAY_ONLY.has(kind);
export const paidToo = (kind: string): boolean => PAID_TOO.has(kind);
export const oneStep = (kind: string): boolean => ONE_STEP.has(kind);

export function leftToDo({ kind, status, filedOn, amountPence }: { kind: string; status: string; filedOn: string | null; amountPence: number | null }): Left | null {
  const paid = status === "paid";
  if (PAY_ONLY.has(kind)) return paid ? null : "pay";
  if (ONE_STEP.has(kind)) return paid || status === "filed" ? null : "file";
  if (!(status === "filed" || paid) || filedOn === null) return "file";
  if (paid || !PAID_TOO.has(kind) || amountPence === 0) return null;
  return amountPence === null ? "askPay" : "pay";
}

export function splitTaxDates(rows: readonly TaxDate[], today: string, joinedOn: string | null, setupDone: boolean): Pick<TaxDates, "overdue" | "next" | "before" | "done"> {
  const lists = { overdue: [] as TaxDate[], next: [] as TaxDate[], before: [] as TaxDate[], done: [] as TaxDate[] };
  for (const row of [...rows].sort((a, b) => a.dueDate.localeCompare(b.dueDate) || a.id.localeCompare(b.id))) {
    if (row.left === null) lists.done.push(row);
    else if (row.dueDate >= today) lists.next.push(row);
    // Until the owner says what kind of business it is, a past date would be a guess.
    else if (!setupDone) continue;
    else if (joinedOn !== null && row.dueDate < joinedOn) lists.before.push(row);
    else lists.overdue.push(row);
  }
  return lists;
}

/** The filing and payment dates the status still stands behind: a step back keeps the dates, not the record. */
export function standingRecord(obligation: { status: string; filedOn: string | null; paidOn: string | null }): { filedOn: string | null; paidOn: string | null } {
  return {
    filedOn: obligation.status === "filed" || obligation.status === "paid" ? obligation.filedOn : null,
    paidOn: obligation.status === "paid" ? obligation.paidOn : null,
  };
}

/** What is next and due within some days of today. */
export function dueWithin(dates: Pick<TaxDates, "next" | "today">, days: number): TaxDate[] {
  const limit = new Date(Date.parse(`${dates.today}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);
  return dates.next.filter((row) => row.dueDate <= limit);
}

/** Puts the periods of a repeated return under one line, where its first one was. `rows` comes sorted by due date. */
export function groupByKind<R extends { kind: string }>(rows: readonly R[]): Array<{ kind: R["kind"]; rows: R[] }> {
  const groups = new Map<string, { kind: R["kind"]; rows: R[] }>();
  for (const row of rows) {
    const group = groups.get(row.kind);
    if (group) group.rows.push(row);
    else groups.set(row.kind, { kind: row.kind, rows: [row] });
  }
  return [...groups.values()];
}

/** Where a date is dealt with, without the language: whoever uses it adds that with `localeHref`. */
export function taxDateHref(row: TaxDate, businessId: string): string {
  const base = `/business/${businessId}`;
  if (row.sheet?.packId) return `${base}/filings?pack=${row.sheet.packId}`;
  if (row.kind === "gst_return" && row.periodStart && row.periodEnd) return `${base}/gst?from=${row.periodStart}&to=${row.periodEnd}`;
  return `${base}/calendar?open=${encodeURIComponent(row.id)}`;
}

const DATE_ALERTS = new Set(["deadline", "gst_return", "gst_interim_payment"]);
const SHEET_ALERTS = new Set(["filing_draft", "filing_to_file", "filing_invalid"]);

/** The notices of "To review" that the lists of dates do not already say. */
export function withoutTaxDates(alerts: PendingAlert[], dates: TaxDates): PendingAlert[] {
  const listed = new Set([...dates.overdue, ...dates.before, ...dates.done, ...dueWithin(dates, 14)].flatMap((row) => (row.sheet?.packId ? [row.sheet.packId] : [])));
  return alerts.filter(({ item }) => {
    if (DATE_ALERTS.has(item.kind)) return false;
    if (!SHEET_ALERTS.has(item.kind)) return true;
    const packId = /[?&]pack=([^&#]+)/.exec(item.href)?.[1];
    return packId === undefined || !listed.has(packId);
  });
}
