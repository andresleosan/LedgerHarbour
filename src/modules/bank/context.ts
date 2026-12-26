import { defaultOnboardingRepository, resolveOnboardingActor, type OnboardingActor, type OnboardingRepository } from "../tenancy/business-service";
import type { BusinessId, UserId } from "../tenancy/types";
import { HeadingError, requireHeadingCapability, resolveDefaultHeadingRepository, type HeadingRepository } from "../accounting/heading-service";
import { MONEY_ERROR_CODES, MoneyError, resolveDefaultMoneyRepository, type MoneyRepository, type Movement } from "../accounting/money-repository";
import { parsePounds } from "../accounting/money";
import { LedgerError, type ChartReader, type LedgerStore } from "../ledger/contract";
import { resolveDefaultLedgerStore } from "../ledger/memory-ledger-store";
import type { DocumentRepository } from "../documents/document-service";
import { createDefaultProfileReader, type ProfileReader } from "../profile/contract";
import type { OpenItemSource } from "../registry/contract";
import { resolveDefaultBankRepository, type BankRepository } from "./repository";

export const BANK_ERROR_CODES = {
  PERIOD_NOT_FOUND: "PERIOD_NOT_FOUND",
  PERIOD_DOES_NOT_TIE: "PERIOD_DOES_NOT_TIE",
  PERIOD_NOT_OPEN: "PERIOD_NOT_OPEN",
  BALANCES_MISSING: "BALANCES_MISSING",
  INVALID_RANGE: "INVALID_RANGE",
  INVALID_BALANCE: "INVALID_BALANCE",
  ACCOUNT_NOT_FOUND: "ACCOUNT_NOT_FOUND",
  ACCOUNT_NOT_BANK: "ACCOUNT_NOT_BANK",
  ACCOUNT_NOT_CASH: "ACCOUNT_NOT_CASH",
  ACCOUNT_NOT_UNUSED: "ACCOUNT_NOT_UNUSED",
  RANGE_ALREADY_RECORDED: "RANGE_ALREADY_RECORDED",
  DOCUMENT_NOT_PDF: "DOCUMENT_NOT_PDF",
  DOCUMENT_NOT_FOUND: "DOCUMENT_NOT_FOUND",
  RULE_NOT_FOUND: "RULE_NOT_FOUND",
  INVALID_RULE: "INVALID_RULE",
  MOVEMENT_NOT_FOUND: "MOVEMENT_NOT_FOUND",
  MOVEMENT_NOT_STATEMENT: "MOVEMENT_NOT_STATEMENT",
  MOVEMENT_ALLOCATED: "MOVEMENT_ALLOCATED",
  INVALID_KIND: "INVALID_KIND",
  LOAN_NOT_FOUND: "LOAN_NOT_FOUND",
  INVALID_LOAN: "INVALID_LOAN",
  SPLIT_MISMATCH: "SPLIT_MISMATCH",
  INVALID_COUNT: "INVALID_COUNT",
  INSUFFICIENT_CAPABILITY: "INSUFFICIENT_CAPABILITY",
  BUSINESS_ACCESS_DENIED: "BUSINESS_ACCESS_DENIED",
  LINE_NOT_WAITING: "LINE_NOT_WAITING",
  INVALID_TEXT: "INVALID_TEXT",
  INVALID_CHOICE: "INVALID_CHOICE",
  AI_OFF: "AI_OFF",
  AI_UNAVAILABLE: "AI_UNAVAILABLE",
  /** LH-082: the local reader did not answer within PROPOSAL_WAIT_MS; asking again may work. */
  AI_TIMEOUT: "AI_TIMEOUT",
  /** LH-082: more categories, loans and accounts than the local reader takes in one question: the owner chooses by hand. */
  AI_TOO_MANY_OPTIONS: "AI_TOO_MANY_OPTIONS",
  AI_LIMIT: "AI_LIMIT",
  /** LH-080: no statement reader is configured, so a PDF cannot be read. */
  READER_OFF: "READER_OFF",
  /** The PDF has more than 20 pages, or its pages cannot be counted. */
  PDF_PAGES: "PDF_PAGES",
  /** Ten statement reads in a day for this business, retries included. */
  READING_LIMIT: "READING_LIMIT",
  READING_NOT_FOUND: "READING_NOT_FOUND",
  /** Not ready to confirm, correct or discard: still being read, already confirmed, discarded or being confirmed. */
  READING_NOT_READY: "READING_NOT_READY",
  /** The reading does not pass D9 (or has no dates at all): it cannot be confirmed until it is corrected. */
  READING_DOES_NOT_TIE: "READING_DOES_NOT_TIE",
  /** A line of the statement falls outside every open financial year. */
  READING_OUTSIDE_OPEN_YEAR: "READING_OUTSIDE_OPEN_YEAR",
  /** The statement's account number belongs to another account, or the chosen account has another number. */
  ACCOUNT_NUMBER_MISMATCH: "ACCOUNT_NUMBER_MISMATCH",
  INVALID_CORRECTION: "INVALID_CORRECTION",
  /** The other account has a movement of the opposite amount near that day, or its statement for the day, and no line there waits with it on the day. */
  TRANSFER_NO_MATCH: "TRANSFER_NO_MATCH",
  /** Undoing would delete a movement that the other account's imported statement now stands on. */
  TRANSFER_UNDO_COVERED: "TRANSFER_UNDO_COVERED",
} as const;
export type BankErrorCode = (typeof BANK_ERROR_CODES)[keyof typeof BANK_ERROR_CODES];

export class BankError extends Error {
  readonly name = "BankError";
  constructor(readonly code: BankErrorCode) {
    super(`The bank request cannot be completed (${code}).`);
  }
}

/** Everything the bank services read and write; each is the runtime one when absent. */
export interface BankDependencies {
  tenancyRepository?: OnboardingRepository;
  money?: MoneyRepository;
  headings?: HeadingRepository;
  ledger?: LedgerStore;
  bank?: BankRepository;
  documents?: Pick<DocumentRepository, "findById">;
  profile?: ProfileReader;
  /** The account behind each category; without it nothing tells which ones are wages. */
  chart?: Pick<ChartReader, "listAccounts" | "accountForHeading">;
  sources?: () => Promise<readonly OpenItemSource[]> | readonly OpenItemSource[];
  /** Asked once nobody else can place the line, just before it is written: throws when it is no longer as the person saw it. */
  stillWaits?: () => Promise<void>;
}

export interface BankContext {
  businessId: BusinessId;
  actorId: UserId;
  tenancy: OnboardingRepository;
  money: MoneyRepository;
  headings: HeadingRepository;
  ledger: LedgerStore;
  bank: BankRepository;
  documents?: Pick<DocumentRepository, "findById">;
  profile: ProfileReader;
  sources?: BankDependencies["sources"];
}

/** Data-only view for the close checks and the inbox, which run without an actor. */
export type BankData = Pick<BankContext, "money" | "bank">;

export function resolveBankData(dependencies: BankDependencies): BankData {
  return { money: dependencies.money ?? resolveDefaultMoneyRepository(), bank: dependencies.bank ?? resolveDefaultBankRepository() };
}

/** Maps what a lower layer throws to the errors a caller of this module already handles. */
export function mapBankError(error: unknown): Error {
  if (error instanceof BankError || error instanceof MoneyError || error instanceof LedgerError) return error;
  if (error instanceof HeadingError) {
    const code = error.code as string;
    if (code === "BUSINESS_ACCESS_DENIED" || code === "INSUFFICIENT_CAPABILITY") return new BankError(code as BankErrorCode);
    if (code in MONEY_ERROR_CODES) return new MoneyError(code as MoneyError["code"]);
  }
  if (error instanceof Error && error.name === "AllocationError") return error;
  return new MoneyError(MONEY_ERROR_CODES.MONEY_REPOSITORY_CONFLICT);
}

export async function authorizeBank(businessId: unknown, actor: OnboardingActor, dependencies: BankDependencies, capability: "read_finance" | "edit_finance"): Promise<BankContext> {
  const tenancy = dependencies.tenancyRepository ?? defaultOnboardingRepository;
  const actorId = await resolveOnboardingActor(tenancy, actor);
  if (typeof businessId !== "string" || !businessId.trim()) throw new BankError(BANK_ERROR_CODES.BUSINESS_ACCESS_DENIED);
  try {
    await requireHeadingCapability(businessId as BusinessId, actorId, tenancy, capability);
  } catch (error) {
    throw mapBankError(error);
  }
  return {
    businessId: businessId as BusinessId,
    actorId,
    tenancy,
    money: dependencies.money ?? resolveDefaultMoneyRepository(),
    headings: dependencies.headings ?? resolveDefaultHeadingRepository(),
    ledger: dependencies.ledger ?? resolveDefaultLedgerStore(),
    bank: dependencies.bank ?? resolveDefaultBankRepository(),
    documents: dependencies.documents,
    profile: dependencies.profile ?? createDefaultProfileReader(),
    sources: dependencies.sources,
  };
}

export async function guarded<T>(operation: () => Promise<T>): Promise<T> {
  try {
    return await operation();
  } catch (error) {
    throw mapBankError(error);
  }
}

export async function appendAudit(context: Pick<BankContext, "tenancy" | "businessId" | "actorId">, event: { type: string; entityId: string; metadata?: Record<string, unknown> }): Promise<void> {
  await context.tenancy.transaction((transaction) => transaction.appendAuditEvent({ businessId: context.businessId, actorId: context.actorId, ...event }));
}

// ---------------------------------------------------------------- dates and sums

const DAY = 86_400_000;
export const addDays = (date: string, days: number): string => new Date(Date.parse(`${date}T00:00:00Z`) + days * DAY).toISOString().slice(0, 10);
export const daysBetween = (from: string, to: string): number => Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / DAY);
export { isIsoDate } from "../shared/iso-date";

export const penceOf = (movement: Pick<Movement, "amount">): number => parsePounds(movement.amount);

/** Live movements of one account (or all) dated within the range, across the business's years. */
export async function movementsInRange(data: Pick<BankData, "money">, businessId: BusinessId, range: { from: string; to: string }, accountId?: string): Promise<Movement[]> {
  const found: Movement[] = [];
  for (const year of await data.money.listYears(businessId)) {
    if (year.endDate < range.from || year.startDate > range.to) continue;
    for (const movement of await data.money.listMovements(businessId, year.id, accountId)) {
      if (movement.movementDate >= range.from && movement.movementDate <= range.to) found.push(movement);
    }
  }
  return found;
}
