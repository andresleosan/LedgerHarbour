import type { GstTreatment } from "../gst/contract";
import type { BusinessId, UserId } from "../tenancy/types";

export type AccountKey = string; // "bank:<moneyAccountId>", "trade_creditors", "expense.motor", ...

export const SOURCE_KINDS = [
  "purchase_invoice", "movement", "transfer", "sales_invoice", "sales_credit_note", "takings", "settlement",
  "bad_debt", "bad_debt_relief", "input_gst_reversal", "gst_correction", "pay_run", "adjustment", "opening_position",
  "accrual", "prepayment", "stock", "depreciation", "private_use",
] as const;
export type SourceKind = (typeof SOURCE_KINDS)[number];
export type AccountType = "income" | "cost_of_sales" | "expense" | "asset" | "liability" | "equity";
export type TaxTreatment = "allowable" | "not_allowable" | "part_private" | "capital";

export interface Account {
  key: AccountKey;
  name: string;
  type: AccountType;
  /** Line of the profit and loss account or balance sheet. */
  reportLine: string;
  /** Numbered field of the self-employment section (sole trader). */
  selfEmploymentField: number | null;
  defaultGstTreatment: GstTreatment;
  taxTreatment: TaxTreatment;
  parentKey: AccountKey | null;
}

export interface JournalLineInput {
  account: AccountKey;
  debitPence: number;
  creditPence: number; // exactly one of the two is non-zero
  contactId?: string;
  gstTreatment?: GstTreatment;
  gstSide?: "sale" | "purchase";
  memo?: string;
}

export interface PostingInput {
  businessId: BusinessId;
  sourceKind: SourceKind;
  sourceId: string;
  /** ISO date; decides the period. */
  date: string;
  narrative: string;
  documentId?: string;
  lines: JournalLineInput[];
}

export interface JournalEntry extends PostingInput {
  id: string;
  version: number;
  postingKey: string;
  reversesEntryId: string | null;
  createdAt: string;
}

/** What stands in the books of one source: its live entry without its texts, each account's debits less its credits. */
export interface LiveSource {
  date: string;
  createdAt: string;
  accounts: Map<AccountKey, number>;
}

export interface LedgerStore {
  /**
   * Returns the entries this call wrote or found, oldest first. A first post, or a retry
   * identical to the live entry, returns one entry (the live one). A changed post returns the
   * reversal followed by the new version, so the live entry is always the last element.
   */
  post(input: PostingInput): Promise<JournalEntry[]>;
  voidSource(businessId: BusinessId, sourceKind: SourceKind, sourceId: string, date: string): Promise<JournalEntry[]>;
  listEntries(
    businessId: BusinessId,
    filter: { from?: string; to?: string; account?: AccountKey; sourceKind?: SourceKind; sourceId?: string; documentId?: string },
  ): Promise<JournalEntry[]>;
  /** The sources that have a live entry, by `kind:sourceId`: a cheap question, one row each. */
  liveSources(businessId: BusinessId): Promise<Map<string, LiveSource>>;
  /** Debit positive. */
  balances(businessId: BusinessId, range: { from?: string; to: string }): Promise<Map<AccountKey, number>>;
  lock(
    businessId: BusinessId,
    range: { from: string; to: string; kind: "month" | "gst_period" | "year"; reason: string },
    actorId: UserId,
  ): Promise<void>;
  unlock(businessId: BusinessId, range: { from: string; to: string }, reason: string, actorId: UserId): Promise<void>;
  isLocked(businessId: BusinessId, date: string): Promise<boolean>;
}

export interface ChartReader {
  listAccounts(businessId: BusinessId): Promise<Account[]>;
  accountForHeading(businessId: BusinessId, headingId: string): Promise<AccountKey | null>;
}

export class LedgerError extends Error {
  readonly name = "LedgerError";
  constructor(readonly code: "UNBALANCED" | "PERIOD_LOCKED" | "UNKNOWN_ACCOUNT" | "EMPTY_ENTRY") {
    super(code);
  }
}

/** Throws `LedgerError("PERIOD_LOCKED")` when `date` falls in a locked period. */
export async function assertPeriodOpen(store: LedgerStore, businessId: BusinessId, date: string): Promise<void> {
  if (await store.isLocked(businessId, date)) throw new LedgerError("PERIOD_LOCKED");
}
