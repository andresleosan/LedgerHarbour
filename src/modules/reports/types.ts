import type { AccountKey, SourceKind } from "../ledger/contract";

export const AGE_BUCKETS = ["current", "d31_60", "d61_90", "over_90"] as const;
export type AgeBucket = (typeof AGE_BUCKETS)[number];

export type GstCategory = "charged" | "reclaimed" | "paid" | "adjusted";

/**
 * Which ledger lines make up a figure. Opening it lists the entries whose matching lines sum to
 * the figure (REP-6): `sign` turns the debit-positive ledger into the sign the report shows;
 * `side` keeps only debit or only credit lines and then shows them as positive amounts: what went in or out. An entry and
 * the one that corrects it on the same day are neither, nor is the balance the account began with on the first day.
 */
export interface Drill {
  accounts: AccountKey[];
  from?: string;
  to: string;
  sign: 1 | -1;
  side?: "debit" | "credit";
  /** What the account began with: everything before `to`, and the opening balances written on that day. */
  opening?: true;
  sourceKinds?: SourceKind[];
  gstCategory?: GstCategory;
  /** A contact id, or `null` for lines with no contact; leave out for every contact. */
  contactId?: string | null;
}

/** Every number a report shows: integer pence, the entries behind it and how to open them. */
export interface Figure {
  pence: number;
  entryIds: string[];
  drill: Drill;
}

export interface DateRange {
  from: string;
  to: string;
}

export interface FigureSet {
  current: Figure;
  comparative?: Figure;
  /** One figure per month of the range, in order, when monthly columns were asked for. */
  months?: Figure[];
}

export class ReportError extends Error {
  readonly name = "ReportError";
  constructor(readonly code: "INVALID_REQUEST" | "YEAR_NOT_FOUND", message: string) {
    super(message);
  }
}
