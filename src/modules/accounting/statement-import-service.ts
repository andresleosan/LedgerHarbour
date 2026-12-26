import { createHash } from "node:crypto";

import { defaultOnboardingRepository, resolveOnboardingActor, type OnboardingActor } from "../tenancy/business-service";
import type { BusinessId } from "../tenancy/types";
import { HeadingError, requireHeadingCapability, resolveDefaultHeadingRepository, type HeadingGroup } from "./heading-service";
import { formatPence, parsePounds } from "./money";
import { ANSWERED, MONEY_ERROR_CODES, MoneyError, resolveDefaultMoneyRepository, type Movement } from "./money-repository";
import { LedgerError, type ChartReader } from "../ledger/contract";
import { resolveDefaultLedgerStore } from "../ledger/memory-ledger-store";
import type { ProfileReader } from "../profile/contract";
import { emit, type OpenItem, type OpenItemSource } from "../registry/contract";
import { leftToPlace } from "../bank/checks";
import { BankError } from "../bank/context";
import { plainlyControl, settlesGst } from "../bank/control-lines";
import { mayPayOpenItem, openItemsOf, payrollOfHeading } from "../bank/open-item-doubt";
import { followEarlierStatement, openFromStatement, openingOffered } from "../bank/opening-from-statement";
import { onlyReaderDecided } from "../bank/reader-filed";
import { AUTO_ACCEPT_AUDIT } from "../worker/auto-accept";
import { newBankId, resolveDefaultBankRepository, type BankRepository, type CodingRule, type StatementPeriod } from "../bank/repository";
import { assertMovementDateOpen, createMovementsInTransaction, type MoneyDependencies, type MovementWriteContext } from "./money-service";
import {
  STATEMENT_CSV_ERROR_CODES,
  STATEMENT_MAX_LINES,
  StatementCsvError,
  parseStatementCsv,
  type DateFormat,
  type ParsedStatement,
  type StatementLineReason,
  type StatementMapping,
  type StatementRow,
} from "./statement-csv";

export const STATEMENT_IMPORT_ERROR_CODES = {
  ...STATEMENT_CSV_ERROR_CODES,
  COLUMNS_REQUIRED: "COLUMNS_REQUIRED",
  INVALID_PERIOD: "INVALID_PERIOD",
  LINES_OUTSIDE_PERIOD: "LINES_OUTSIDE_PERIOD",
  DATE_FORMAT_REQUIRED: "DATE_FORMAT_REQUIRED",
  STATEMENT_HAS_ERRORS: "STATEMENT_HAS_ERRORS",
  IN_ANOTHER_ACCOUNT: "IN_ANOTHER_ACCOUNT",
} as const;
export type StatementImportErrorCode = (typeof STATEMENT_IMPORT_ERROR_CODES)[keyof typeof STATEMENT_IMPORT_ERROR_CODES];
export type StatementLineError = { line: number; reason: StatementLineReason | "OUTSIDE_OPEN_YEAR" | "PERIOD_LOCKED" };
/** Why a line refused an import; the last two only for one asked to go in whole (`wholeOrNothing`). */
export type RefusedStatementLine = StatementLineError | { line: number; reason: "ALREADY_IN_BOOKS" | "MAY_BE_IN_BOOKS" };

export class StatementImportError extends Error {
  readonly name = "StatementImportError";

  constructor(readonly code: StatementImportErrorCode, readonly errors: RefusedStatementLine[] = []) {
    super(code === "STATEMENT_HAS_ERRORS" ? "Nothing was imported: some lines of the statement cannot be read." : `The statement cannot be imported (${code}).`);
  }
}

export const STATEMENT_DEFAULT_NARRATIVE = "Bank statement line";
const MATCH_WINDOW_DAYS = 5;
const PREVIEW_ROWS = 10;
const DAY = 86_400_000;

/** What the statement says about itself; each part is optional and the dates default to the first and last line. */
export interface StatementPeriodInput {
  start?: string;
  end?: string;
  /** Balances the statement shows, in pence. */
  openingPence?: number | null;
  closingPence?: number | null;
  fileName?: string | null;
}

export interface StatementImportInput {
  accountId: string;
  csv?: string;
  /** Lines already read from a statement PDF (LH-080), in statement order; when given, the CSV fields are not read. */
  rows?: Array<Omit<StatementRow, "line">>;
  mapping?: StatementMapping;
  dateFormat?: DateFormat;
  period?: StatementPeriodInput;
  /**
   * LH-082: all lines or none. A line that would be left out, because its period is locked or because it is taken to be in
   * the books already, refuses the whole import (STATEMENT_HAS_ERRORS, the lines as PERIOD_LOCKED or ALREADY_IN_BOOKS)
   * inside its transaction. So does a line that would go in but may be there worded another way (MAY_BE_IN_BOOKS): the
   * account has one of its day and amount from before, or an imported period covers its day. The reader's automatic confirmation uses it, so nobody has to be told what was left out.
   */
  wholeOrNothing?: boolean;
  /** The owner has been told that the same lines are in another account, and wants them in this one too. */
  inBoth?: boolean;
  /** The account begins with the balance this statement opens at, when it is its first one (the preview's `opening`). */
  setOpening?: boolean;
}

/** What a caller adds to the import's own transaction; a throw from either undoes the whole import. */
export interface StatementImportSteps {
  /** LH-082: the reader is importing by itself, so every audit of the import says so. */
  byReader?: boolean;
  /** Before anything is read or written. */
  before?: () => Promise<void>;
  /** After everything is written. */
  after?: (imported: Pick<StatementImportResult, "imported" | "rejected" | "statementPeriodId">) => Promise<void>;
}

/** The statement import also reads and writes the bank repository (periods and rules), and asks what is still open. */
export type StatementDependencies = MoneyDependencies & { bank?: BankRepository; profile?: ProfileReader; chart?: Pick<ChartReader, "accountForHeading">; sources?: () => Promise<readonly OpenItemSource[]> | readonly OpenItemSource[] };

export type StatementOutcome = "new" | "already_imported" | "already_recorded";

export interface StatementCounts {
  total: number;
  toImport: number;
  alreadyImported: number;
  alreadyRecorded: number;
  skipped: ParsedStatement["skipped"];
}

export interface StatementPeriodSummary {
  start: string;
  end: string;
  openingPence: number | null;
  closingPence: number | null;
}

export interface StatementPreview {
  headers: string[];
  mapping: StatementMapping | null;
  dateFormat: DateFormat | null;
  needsDateFormat: boolean;
  rows: Array<StatementRow & { outcome: StatementOutcome }>;
  counts: StatementCounts;
  /** Lines that stop the import: unreadable or outside the open years. */
  errors: StatementLineError[];
  /** Lines dated in a locked period: left out, the rest still imports. */
  rejected: StatementLineError[];
  period: StatementPeriodSummary | null;
  /** What the account, which never said what it had, would begin with; null when this statement cannot say it. */
  opening: { date: string; pence: number } | null;
  /** Another account that has every line of this file already: it is probably the one the file is of. */
  alsoIn: { id: string; name: string } | null;
}

export interface StatementImportResult {
  imported: number;
  counts: StatementCounts;
  rejected: StatementLineError[];
  /** The statement period this file is recorded under; empty when the file had no lines and no dates. */
  statementPeriodId: string;
  /** Every line of the file was already imported: nothing changed. */
  fileAlreadyImported: boolean;
  /** How many new lines a saved rule coded. */
  codedByRules: number;
  /** LH-082: the new lines no rule coded, which wait in «Por revisar» (and may be put to the local reader by themselves). */
  waitingMovementIds: string[];
}

export interface TrayMovement extends Movement {
  /** The heading last used on another movement with the same narrative, if still usable; applied only on save. */
  suggestedHeadingId: string | null;
  /** LH-082: the reader is still classifying it by itself; a person may give it a category meanwhile. Set by the tray route. */
  classifying?: boolean;
}

function mapError(error: unknown): Error {
  if (error instanceof MoneyError || error instanceof StatementImportError || error instanceof LedgerError || error instanceof BankError) return error;
  if (error instanceof StatementCsvError) return new StatementImportError(error.code);
  if (error instanceof HeadingError && error.code in MONEY_ERROR_CODES) return new MoneyError(error.code as MoneyError["code"]);
  return new MoneyError(MONEY_ERROR_CODES.MONEY_REPOSITORY_CONFLICT);
}

async function authorize(businessId: unknown, actor: OnboardingActor, dependencies: StatementDependencies, capability: "read_finance" | "edit_finance") {
  const tenancy = dependencies.tenancyRepository ?? defaultOnboardingRepository;
  const actorId = await resolveOnboardingActor(tenancy, actor);
  if (typeof businessId !== "string" || !businessId.trim()) throw new MoneyError(MONEY_ERROR_CODES.BUSINESS_ACCESS_DENIED);
  try {
    await requireHeadingCapability(businessId as BusinessId, actorId, tenancy, capability);
  } catch (error) {
    throw mapError(error);
  }
  return {
    businessId: businessId as BusinessId,
    actorId,
    tenancy,
    money: dependencies.money ?? resolveDefaultMoneyRepository(),
    headings: dependencies.headings ?? resolveDefaultHeadingRepository(),
    ledger: dependencies.ledger ?? resolveDefaultLedgerStore(),
    bank: dependencies.bank ?? resolveDefaultBankRepository(),
    profile: dependencies.profile,
  } satisfies StatementContext;
}

type StatementContext = MovementWriteContext & { bank: BankRepository; profile?: ProfileReader };

async function guard<T>(operation: () => Promise<T>): Promise<T> {
  try {
    return await operation();
  } catch (error) {
    throw mapError(error);
  }
}

interface AuditEntry {
  type: string;
  entityId: string;
  metadata: Record<string, unknown>;
}

/** All of them or none. */
async function appendAudit(context: MovementWriteContext, ...events: AuditEntry[]) {
  await context.tenancy.transaction(async (transaction) => {
    for (const event of events) await transaction.appendAuditEvent({
      businessId: context.businessId, actorId: context.actorId, ...event, metadata: { ...event.metadata, ...(context.byReader ? AUTO_ACCEPT_AUDIT : {}) },
    });
  });
}

async function allMovements(context: MovementWriteContext, accountId?: string): Promise<Movement[]> {
  const movements: Movement[] = [];
  for (const year of await context.money.listYears(context.businessId)) movements.push(...(await context.money.listMovements(context.businessId, year.id, accountId)));
  return movements;
}

/** How rules compare a description: trimmed, single spaces, lower case. */
export const normaliseDescription = (text: string) => text.trim().replace(/\s+/g, " ").toLowerCase();
/** The line of the bank a movement already answered. One payment answers one line: next month's equal payment is another. */
const answeredLine = (movement: Movement) => { const found = ANSWERED.exec(movement.sourceRef ?? ""); return found ? { date: found[1], sourceRef: found[2] } : null; };
const days = (left: string, right: string) => Math.abs(Date.parse(`${left}T00:00:00Z`) - Date.parse(`${right}T00:00:00Z`)) / DAY;

const parse = (input: StatementImportInput) => input?.rows !== undefined ? readRows(input.rows) : parseStatementCsv(input?.csv ?? "", { mapping: input?.mapping, dateFormat: input?.dateFormat });

/** Lines read from a PDF get the checks a CSV line gets: numbered in order, a real date, whole pence; a zero line is skipped. */
function readRows(rows: unknown): ParsedStatement {
  if (!Array.isArray(rows)) throw new StatementImportError(STATEMENT_IMPORT_ERROR_CODES.EMPTY_STATEMENT);
  if (rows.length > STATEMENT_MAX_LINES) throw new StatementImportError(STATEMENT_IMPORT_ERROR_CODES.TOO_LARGE);
  const parsed: ParsedStatement = { headers: [], mapping: null, dateFormat: null, needsDateFormat: false, rows: [], skipped: { zero: 0, notSterling: 0, notCompleted: 0 }, errors: [], balances: null };
  rows.forEach((row, index) => {
    const line = index + 1;
    if (!validDate(row?.date)) parsed.errors.push({ line, reason: "INVALID_DATE" });
    else if (!Number.isSafeInteger(row.amountPence)) parsed.errors.push({ line, reason: "INVALID_AMOUNT" });
    else if (row.amountPence === 0) parsed.skipped.zero += 1;
    else parsed.rows.push({ line, date: row.date, description: typeof row.description === "string" ? row.description : "", amountPence: row.amountPence });
  });
  return parsed;
}

/** Decides, line by line, what an import of the parsed file would do. Writes nothing. */
async function analyse(context: StatementContext, input: StatementImportInput, parsed: ParsedStatement) {
  const account = typeof input?.accountId === "string" ? await context.money.findAccount(input.accountId, context.businessId) : null;
  if (!account) throw new MoneyError(MONEY_ERROR_CODES.MONEY_ACCOUNT_NOT_FOUND);
  if (!account.isActive) throw new MoneyError(MONEY_ERROR_CODES.MONEY_ACCOUNT_INACTIVE);

  const years = await context.money.listYears(context.businessId);
  const errors: StatementLineError[] = [...parsed.errors];
  const rejected: StatementLineError[] = [];
  const inOpenYear: typeof parsed.rows = [];
  for (const row of parsed.rows) {
    const open = years.some((year) => year.status === "open" && year.startDate <= row.date && row.date <= year.endDate);
    if (!open) {
      errors.push({ line: row.line, reason: "OUTSIDE_OPEN_YEAR" });
      continue;
    }
    // A line in a locked period is rejected and listed, never written.
    if (await context.ledger?.isLocked(context.businessId, row.date)) {
      rejected.push({ line: row.line, reason: "PERIOD_LOCKED" });
      continue;
    }
    inOpenYear.push(row);
  }
  errors.sort((left, right) => left.line - right.line);
  rejected.sort((left, right) => left.line - right.line);

  const existing = await allMovements(context, account.id);
  const imported = new Set(existing.filter((movement) => movement.origin === "statement").map((movement) => movement.sourceRef));
  // One payment is one bank line: an invoice of several categories wrote a movement for each, and only all of them together answer it.
  const payments = new Map<string, { movement: Movement; parts: Movement[]; order: number; pence: number; answered: ReturnType<typeof answeredLine> }>();
  existing.filter((movement) => movement.origin !== "statement").forEach((movement, order) => {
    const answered = answeredLine(movement);
    const key = movement.sourceInvoiceId === null ? movement.id : JSON.stringify([movement.sourceInvoiceId, movement.movementDate, answered?.sourceRef ?? null]);
    const payment = payments.get(key) ?? { movement, parts: [], order, pence: 0, answered };
    payment.parts.push(movement);
    payment.pence += parsePounds(movement.amount);
    payments.set(key, payment);
  });
  const candidates = [...payments.values()];
  const taken = new Set<string>();
  const occurrences = new Map<string, number>();
  // A PDF's lines carry their own prefix, so each format can be matched against the other's (LH-080).
  const prefix = input?.rows !== undefined ? "stmt-pdf:" : "stmt:";
  const keyed = inOpenYear.map((row) => {
    const description = normaliseDescription(row.description);
    const key = JSON.stringify([row.date, row.amountPence, description]);
    const occurrence = occurrences.get(key) ?? 0;
    occurrences.set(key, occurrence + 1);
    return { ...row, sourceRef: `${prefix}${createHash("sha256").update([account.id, row.date, row.amountPence, description, occurrence].join("|")).digest("hex")}` };
  });
  // Lines the other format brought in (a PDF against a CSV of the same days) are worded their own way: they count by day and
  // amount, once each. Lines of the same format match word for word only, as before, so two CSVs that share a day lose nothing.
  const sameDay = new Map<string, number>();
  const dayKey = (date: string, pence: number) => `${date}|${pence}`;
  for (const movement of existing) {
    if (movement.origin !== "statement" || !movement.sourceRef || movement.sourceRef.startsWith(prefix)) continue;
    const key = dayKey(movement.movementDate, parsePounds(movement.amount));
    sameDay.set(key, (sameDay.get(key) ?? 0) + 1);
  }
  const takeSameDay = (row: { date: string; amountPence: number }) => {
    const key = dayKey(row.date, row.amountPence);
    const left = sameDay.get(key) ?? 0;
    if (left > 0) sameDay.set(key, left - 1);
    return left > 0;
  };
  const rows = keyed.map((row) => {
    if (imported.has(row.sourceRef) || takeSameDay(row)) return { ...row, outcome: "already_imported" as StatementOutcome, answeredBy: [] as Movement[] };
    // The movement that answered this very line before; or, closest date first and then oldest created, one that answered none,
    // or only the other format's line of this same day.
    let best: (typeof candidates)[number] | null = null;
    for (const candidate of candidates) {
      if (candidate.pence !== row.amountPence || taken.has(candidate.movement.id) || days(candidate.movement.movementDate, row.date) > MATCH_WINDOW_DAYS) continue;
      if (candidate.answered?.sourceRef === row.sourceRef) { best = candidate; break; }
      if (candidate.answered && (candidate.answered.sourceRef.startsWith(prefix) || candidate.answered.date !== row.date)) continue;
      const distance = days(candidate.movement.movementDate, row.date);
      const bestDistance = best ? days(best.movement.movementDate, row.date) : Infinity;
      if (!best || distance < bestDistance || (distance === bestDistance && (candidate.movement.createdAt < best.movement.createdAt || (candidate.movement.createdAt === best.movement.createdAt && candidate.order < best.order)))) best = candidate;
    }
    if (best) taken.add(best.movement.id);
    return { ...row, outcome: (best ? "already_recorded" : "new") as StatementOutcome, answeredBy: best && !best.answered ? best.parts : [] };
  });

  const alsoIn = rows.some((row) => row.outcome === "new") ? await otherAccountWith(context, account.id, prefix, inOpenYear) : null;

  const count = (outcome: StatementOutcome) => rows.filter((row) => row.outcome === outcome).length;
  const { zero, notSterling, notCompleted } = parsed.skipped;
  const counts: StatementCounts = {
    total: parsed.rows.length + parsed.errors.length + zero + notSterling + notCompleted,
    toImport: count("new"),
    alreadyImported: count("already_imported"),
    alreadyRecorded: count("already_recorded"),
    skipped: parsed.skipped,
  };
  return { account, rows, errors, rejected, counts, alsoIn };
}

/** How many lines have to be somewhere else before it says something: word for word, or by day and amount when the other came from the other format. */
const SAME_FILE_LINES = 2;
const SAME_DAYS_LINES = 4;

/** The other account whose statements have every one of these lines, or null. */
async function otherAccountWith(context: StatementContext, accountId: string, prefix: string, rows: ReadonlyArray<{ date: string; amountPence: number; description: string }>): Promise<{ id: string; name: string } | null> {
  if (rows.length < SAME_FILE_LINES) return null;
  const lines = (await allMovements(context)).filter((movement) => movement.origin === "statement" && movement.moneyAccountId !== accountId);
  const hasAll = (kept: Movement[], keyOfMovement: (movement: Movement) => string, keyOfRow: (row: (typeof rows)[number]) => string) => {
    const left = new Map<string, number>();
    for (const movement of kept) left.set(keyOfMovement(movement), (left.get(keyOfMovement(movement)) ?? 0) + 1);
    return rows.every((row) => { const count = left.get(keyOfRow(row)) ?? 0; left.set(keyOfRow(row), count - 1); return count > 0; });
  };
  const worded = (date: string, pence: number, text: string) => `${date}|${pence}|${(normaliseDescription(text).slice(0, 200).trim() || normaliseDescription(STATEMENT_DEFAULT_NARRATIVE))}`;
  for (const account of await context.money.listAccounts(context.businessId)) {
    const kept = lines.filter((movement) => movement.moneyAccountId === account.id);
    if (hasAll(kept, (movement) => worded(movement.movementDate, parsePounds(movement.amount), movement.narrative), (row) => worded(row.date, row.amountPence, row.description))
      || (rows.length >= SAME_DAYS_LINES && hasAll(kept.filter((movement) => !movement.sourceRef?.startsWith(prefix)), (movement) => `${movement.movementDate}|${parsePounds(movement.amount)}`, (row) => `${row.date}|${row.amountPence}`))) return { id: account.id, name: account.name };
  }
  return null;
}

/**
 * Whether the account may have a line from before: one of the same day and amount, however it is worded, or an imported
 * statement that covers its day. It looks at the books only, so two equal payments of one day in one statement are two.
 */
async function inBooksAlready(context: StatementContext, accountId: string): Promise<(row: { date: string; amountPence: number }) => boolean> {
  const dayAndAmount = new Set((await allMovements(context, accountId)).map((movement) => `${movement.movementDate}|${parsePounds(movement.amount)}`));
  const periods = await context.bank.listStatementPeriods(context.businessId, accountId);
  return ({ date, amountPence }) => dayAndAmount.has(`${date}|${amountPence}`) || periods.some((period) => period.periodStart <= date && date <= period.periodEnd);
}

const ISO = /^\d{4}-\d{2}-\d{2}$/;
const validDate = (value: unknown): value is string => typeof value === "string" && ISO.test(value) && !Number.isNaN(Date.parse(`${value}T00:00:00Z`)) && new Date(`${value}T00:00:00Z`).toISOString().startsWith(value);

/** The dates and balances the file covers: what the owner stated, else the first and last line and its balance column. Null for a file with no dates. */
function statementPeriodOf(input: StatementImportInput, parsed: ParsedStatement): StatementPeriodSummary | null {
  const given = input?.period;
  const dates = parsed.rows.map((row) => row.date).sort();
  const start = given?.start ?? dates[0];
  const end = given?.end ?? dates[dates.length - 1];
  if (start === undefined || end === undefined) return null;
  if (!validDate(start) || !validDate(end) || end < start) throw new StatementImportError(STATEMENT_IMPORT_ERROR_CODES.INVALID_PERIOD);
  for (const balance of [given?.openingPence, given?.closingPence]) {
    if (balance !== undefined && balance !== null && !Number.isSafeInteger(balance)) throw new StatementImportError(STATEMENT_IMPORT_ERROR_CODES.INVALID_PERIOD);
  }
  if (dates.some((date) => date < start || date > end)) throw new StatementImportError(STATEMENT_IMPORT_ERROR_CODES.LINES_OUTSIDE_PERIOD);
  return { start, end, openingPence: given?.openingPence ?? parsed.balances?.openingPence ?? null, closingPence: given?.closingPence ?? parsed.balances?.closingPence ?? null };
}

const EVERYDAY: readonly HeadingGroup[] = ["income", "cost_of_sales", "expenses"];
/** Whether the line says it is the GST the business settles, or a loan coming in. */
async function saysControl(context: StatementContext, row: { date: string; description: string; amountPence: number }): Promise<boolean> {
  const says = plainlyControl(row.description, row.amountPence);
  return says === "loan_in" || (says === "gst" && context.profile !== undefined && await settlesGst(context.profile, context.businessId, row.date));
}

/**
 * The first active rule (highest priority first) whose conditions the line meets and whose heading can still be used. None for
 * a line that says it is GST or a loan when the rule would make it income or a cost: before those had a place of their own,
 * the nearest category was all there was, and it kept a rule.
 */
async function ruleFor(context: StatementContext, rules: CodingRule[], accountId: string, row: { date: string; description: string; amountPence: number }): Promise<CodingRule | null> {
  const text = normaliseDescription(row.description);
  for (const rule of rules) {
    if (!rule.isActive || rule.headingId === null) continue;
    if (!text.includes(normaliseDescription(rule.descriptionContains))) continue;
    if (rule.direction === "in" && row.amountPence <= 0) continue;
    if (rule.direction === "out" && row.amountPence >= 0) continue;
    if (rule.moneyAccountId !== null && rule.moneyAccountId !== accountId) continue;
    const heading = await context.headings.findById(rule.headingId, context.businessId);
    if (heading?.isActive && heading.blockedReason === null) return EVERYDAY.includes(heading.group) && await saysControl(context, row) ? null : rule;
  }
  return null;
}

export async function previewStatement(businessId: BusinessId, input: StatementImportInput, actor: OnboardingActor, dependencies: StatementDependencies = {}): Promise<StatementPreview> {
  const context = await authorize(businessId, actor, dependencies, "edit_finance");
  return guard(async () => {
    const parsed = parse(input);
    const { account, rows, errors, rejected, counts, alsoIn } = await analyse(context, input, parsed);
    const period = statementPeriodOf(input, parsed);
    const opens = period !== null && await openingOffered(context, context.businessId, account.id, period) !== null;
    return {
      headers: parsed.headers,
      mapping: parsed.mapping,
      dateFormat: parsed.dateFormat,
      needsDateFormat: parsed.needsDateFormat,
      rows: rows.slice(0, PREVIEW_ROWS).map(({ line, date, description, amountPence, outcome }) => ({ line, date, description, amountPence, outcome })),
      counts,
      errors,
      rejected,
      period,
      opening: opens ? { date: period.start, pence: period.openingPence! } : null,
      alsoIn,
    };
  });
}

/**
 * Imports every new line as a statement movement under one statement period.
 * Lines in a locked period are left out and returned as `rejected`; any other bad line stops the import.
 * A saved rule codes the lines it matches and the movement keeps the rule's id. A line that may pay an invoice, or anything
 * else still open, waits for the person instead: its cost is in the books already, and the rule would add it again.
 */
export async function importStatement(businessId: BusinessId, input: StatementImportInput, actor: OnboardingActor, dependencies: StatementDependencies = {}, steps: StatementImportSteps = {}): Promise<StatementImportResult> {
  const context = { ...await authorize(businessId, actor, dependencies, "edit_finance"), byReader: steps.byReader === true };
  return guard(async () => {
    const parsed = parse(input);
    if (!parsed.mapping && input?.rows === undefined) throw new StatementImportError(STATEMENT_IMPORT_ERROR_CODES.COLUMNS_REQUIRED);
    if (parsed.needsDateFormat) throw new StatementImportError(STATEMENT_IMPORT_ERROR_CODES.DATE_FORMAT_REQUIRED);
    const result = await context.money.transaction(() => context.bank.transaction(async () => {
      // One import of the business at a time: no index refuses a line twice, so a second import of the same lines (two
      // statements that overlap, read at the same moment) must see the first one's before it looks for duplicates.
      await context.money.lockYears(context.businessId);
      await steps.before?.();
      const { account, rows, errors, rejected, counts, alsoIn } = await analyse(context, input, parsed);
      if (errors.length > 0) throw new StatementImportError(STATEMENT_IMPORT_ERROR_CODES.STATEMENT_HAS_ERRORS, errors);
      if (alsoIn && input.inBoth !== true) throw new StatementImportError(STATEMENT_IMPORT_ERROR_CODES.IN_ANOTHER_ACCOUNT);
      if (input.wholeOrNothing === true) {
        const known = await inBooksAlready(context, account.id);
        const leftOut: RefusedStatementLine[] = [...rejected, ...rows.flatMap((row): RefusedStatementLine[] =>
          row.outcome !== "new" ? [{ line: row.line, reason: "ALREADY_IN_BOOKS" }] : known(row) ? [{ line: row.line, reason: "MAY_BE_IN_BOOKS" }] : [])];
        if (leftOut.length > 0) throw new StatementImportError(STATEMENT_IMPORT_ERROR_CODES.STATEMENT_HAS_ERRORS, leftOut);
      }
      const fresh = rows.filter((row) => row.outcome === "new");

      const range = statementPeriodOf(input, parsed);
      const now = new Date().toISOString();
      const before = await context.bank.listStatementPeriods(context.businessId, account.id);
      let period: StatementPeriod | null = null;
      if (range) {
        const stored = before.find((candidate) => candidate.periodStart === range.start && candidate.periodEnd === range.end);
        if (stored) {
          // The same range again keeps its period; balances the file now shows fill the gaps, and a reconciled period is left alone.
          const openingPence = stored.openingPence ?? range.openingPence;
          const closingPence = stored.closingPence ?? range.closingPence;
          period = stored.status === "open" && (openingPence !== stored.openingPence || closingPence !== stored.closingPence)
            ? await context.bank.updateStatementPeriod({ ...stored, openingPence, closingPence, updatedAt: now })
            : stored;
        } else {
          period = await context.bank.createStatementPeriod({
            id: newBankId(), businessId: context.businessId, moneyAccountId: account.id, periodStart: range.start, periodEnd: range.end,
            openingPence: range.openingPence, closingPence: range.closingPence, noActivity: false, status: "open", reconciledAt: null, reconciledBy: null,
            documentId: null, sourceFileName: input.period?.fileName ?? null, createdBy: context.actorId, createdAt: now, updatedAt: now,
          });
        }
      }

      // A file downloaded before its last day was over has the balance of that moment: the next one, with the rest of the day, has the day's.
      for (const earlier of range && range.openingPence !== null ? before : []) {
        const later = fresh.filter((row) => row.date === earlier.periodEnd).reduce((sum, row) => sum + row.amountPence, 0);
        if (later === 0 || earlier.id === period?.id || earlier.status !== "open" || earlier.documentId !== null || earlier.closingPence === null) continue;
        const closingPence = range!.openingPence! + rows.filter((row) => row.date <= earlier.periodEnd).reduce((sum, row) => sum + row.amountPence, 0);
        if (closingPence === earlier.closingPence + later) await context.bank.updateStatementPeriod({ ...earlier, closingPence, updatedAt: now });
      }

      const rules = await context.bank.listRules(context.businessId);
      let codedByRules = 0;
      let open: OpenItem[] | null = null;
      const openItems = async () => (open ??= await openItemsOf(context.businessId, await (dependencies.sources ? dependencies.sources() : import("../registry").then((module) => module.registry.openItemSources))));
      const inputs = [];
      for (const row of fresh) {
        const matching = await ruleFor(context, rules, account.id, row);
        // Only what this line could pay: money out pays what the business owes, money in what it is owed.
        const payable = matching ? (await openItems()).filter((item) => Math.sign(item.outstandingPence) === Math.sign(row.amountPence)) : [];
        const mayPay = payable.length > 0 && mayPayOpenItem({ movementDate: row.date, amount: formatPence(row.amountPence), narrative: row.description }, payable, await payrollOfHeading(context.businessId, matching!.headingId, dependencies.chart));
        const rule = mayPay ? null : matching;
        if (rule) codedByRules += 1;
        inputs.push({
          accountId: account.id,
          date: row.date,
          narrative: row.description.replace(/\s+/g, " ").trim().slice(0, 200).trim() || STATEMENT_DEFAULT_NARRATIVE,
          headingId: rule?.headingId ?? null,
          amount: formatPence(row.amountPence),
          origin: "statement" as const,
          sourceRef: row.sourceRef,
          statementPeriodId: period?.id ?? null,
          codedByRuleId: rule?.id ?? null,
        });
      }
      const created = await createMovementsInTransaction(context, inputs);
      // Not a change of the movement: its version and its history stay as they were.
      for (const { answeredBy, date, sourceRef } of rows) {
        for (const movement of answeredBy) await context.money.updateMovement({ ...movement, sourceRef: `${movement.sourceRef ? `${movement.sourceRef} ` : ""}answered:${date}:${sourceRef}` }, context.businessId);
      }
      const waitingMovementIds = created.filter((movement) => movement.headingId === null).map((movement) => movement.id);
      const { zero, notSterling, notCompleted } = counts.skipped;
      await appendAudit(context, {
        type: "statement_imported",
        entityId: account.id,
        metadata: { imported: fresh.length, alreadyImported: counts.alreadyImported, alreadyRecorded: counts.alreadyRecorded, skipped: zero + notSterling + notCompleted, rejected: rejected.length, statementPeriodId: period?.id ?? null },
      });
      const books = { money: context.money, bank: context.bank, ledger: context.ledger, events: () => context.tenancy.transaction((tenancy) => tenancy.listAuditEvents(context.businessId)), audit: (event: AuditEntry) => appendAudit(context, event) };
      await followEarlierStatement(books, context.businessId, account.id);
      if (input.setOpening === true && period) await openFromStatement(books, context.businessId, account.id, period);
      await steps.after?.({ imported: fresh.length, rejected, statementPeriodId: period?.id ?? "" });
      return {
        accountId: account.id,
        imported: fresh.length,
        counts,
        rejected,
        statementPeriodId: period?.id ?? "",
        fileAlreadyImported: rows.length > 0 && counts.alreadyImported === rows.length,
        codedByRules,
        waitingMovementIds,
      };
    }));
    await emit({ kind: "statement_imported", businessId: context.businessId, accountId: result.accountId, statementPeriodId: result.statementPeriodId }, context.actorId, { tenancy: context.tenancy });
    return { imported: result.imported, counts: result.counts, rejected: result.rejected, statementPeriodId: result.statementPeriodId, fileAlreadyImported: result.fileAlreadyImported, codedByRules: result.codedByRules, waitingMovementIds: result.waitingMovementIds };
  });
}

// ---------------------------------------------------------------- the "to code" tray

/** The open year's statement lines still waiting for a code, with a suggested heading each. */
export async function listUncodedStatementMovements(businessId: BusinessId, yearId: string, actor: OnboardingActor, dependencies: StatementDependencies = {}): Promise<TrayMovement[]> {
  const context = await authorize(businessId, actor, dependencies, "read_finance");
  return guard(async () => {
    const year = typeof yearId === "string" ? await context.money.findYear(yearId, context.businessId) : null;
    if (!year) throw new MoneyError(MONEY_ERROR_CODES.FINANCIAL_YEAR_NOT_FOUND);
    // A line the owner marked as their own money or a loan repayment, or that settles an invoice, is not waiting for a code.
    const allocated = new Set((await context.bank.listAllocations(context.businessId)).map((entry) => entry.movementId));
    const waiting = (await context.money.listMovements(context.businessId, year.id))
      .filter((movement) => movement.origin === "statement" && movement.headingId === null && (movement.kind ?? "ordinary") === "ordinary" && !allocated.has(movement.id));
    if (waiting.length === 0) return [];
    const neutral = STATEMENT_DEFAULT_NARRATIVE.toLowerCase();
    // LH-082: a category only the reader decided is not suggested for the next line; one a person or a rule gave is.
    const byReaderOnly = await onlyReaderDecided(context.tenancy, context.businessId);
    const latest = new Map<string, Movement>();
    for (const movement of await allMovements(context)) {
      const key = movement.narrative.trim().toLowerCase();
      if (movement.headingId === null || key === neutral || byReaderOnly(movement)) continue;
      const current = latest.get(key);
      if (!current || movement.updatedAt > current.updatedAt || (movement.updatedAt === current.updatedAt && movement.createdAt >= current.createdAt)) latest.set(key, movement);
    }
    const usable = new Map<string, boolean>();
    const suggestion = async (narrative: string) => {
      const headingId = latest.get(narrative.trim().toLowerCase())?.headingId ?? null;
      if (headingId === null) return null;
      if (!usable.has(headingId)) {
        const heading = await context.headings.findById(headingId, context.businessId);
        usable.set(headingId, Boolean(heading?.isActive && heading.blockedReason === null));
      }
      return usable.get(headingId) ? headingId : null;
    };
    const rows: TrayMovement[] = [];
    for (const movement of waiting) rows.push({ ...movement, suggestedHeadingId: await suggestion(movement.narrative) });
    return rows;
  });
}

/** Now, or just after `previous`: every change of a line gets a version of its own, whatever the clock does. */
const versionAfter = (previous: string) => new Date(Math.max(Date.now(), Date.parse(previous) + 1)).toISOString();

/** What only the reader's automatic filing asks (LH-082), inside the transaction that writes it. */
export interface WaitingLineCoding {
  /** The line's updatedAt when the reader was asked about it: a line changed since is left alone. */
  updatedAt: string;
  /** Asked last, before the write, about the line as it stands: whether it may still be filed without a person. */
  stillAllowed: (line: Movement) => Promise<boolean>;
  /** Written with the coding's own audit, or neither is and the line stays as it was. */
  audit: (saved: Movement) => { type: string; metadata: Record<string, unknown> };
}

async function changeStatementMovement(businessId: BusinessId, movementId: string, actor: OnboardingActor, dependencies: StatementDependencies, change: (context: StatementContext, movement: Movement) => Promise<{ movement: Movement; auditType: string }>, waiting?: WaitingLineCoding): Promise<Movement> {
  const context = { ...await authorize(businessId, actor, dependencies, "edit_finance"), byReader: waiting !== undefined };
  return guard(() => context.money.transaction(async () => {
    // An invoice approved at this very moment would not see this line filed, nor this line the invoice open: one at a time.
    if (waiting) await context.money.lockYears(context.businessId);
    // In the turn of whoever matches lines: what the line pays is read, and must not change before the write.
    return context.bank.settling(context.businessId, async () => {
      await dependencies.stillWaits?.();
      const find = waiting ? context.money.lockMovement : context.money.findMovement;
      const current = typeof movementId === "string" ? await find.call(context.money, movementId, context.businessId) : null;
      if (!current || current.deletedAt !== null) throw new MoneyError(MONEY_ERROR_CODES.MOVEMENT_NOT_FOUND);
      // A line that is one leg of a transfer (LH-081) changes only by undoing the transfer.
      if (current.origin !== "statement" || current.transferGroupId !== null) throw new MoneyError(MONEY_ERROR_CODES.MOVEMENT_ORIGIN_NOT_EDITABLE);
      if ((await context.money.findYear(current.financialYearId, context.businessId))?.status !== "open") throw new MoneyError(MONEY_ERROR_CODES.FINANCIAL_YEAR_CLOSED);
      await assertMovementDateOpen(context, current.movementDate);
      if (waiting) {
        const waits = current.updatedAt === waiting.updatedAt && current.headingId === null && (current.kind ?? "ordinary") === "ordinary"
          && (await context.bank.listAllocationsForMovement(context.businessId, current.id)).length === 0;
        if (!waits || !(await waiting.stillAllowed(current))) throw new MoneyError(MONEY_ERROR_CODES.MONEY_REPOSITORY_CONFLICT);
      }
      const { movement, auditType } = await change(context, current);
      const saved = await context.money.updateMovement({ ...movement, updatedAt: versionAfter(current.updatedAt) }, context.businessId);
      await appendAudit(context,
        { type: auditType, entityId: saved.id, metadata: { headingId: saved.headingId, financialYearId: saved.financialYearId, moneyAccountId: saved.moneyAccountId } },
        ...(waiting ? [{ entityId: saved.id, ...waiting.audit(saved) }] : []));
      return saved;
    });
  }).then(async (saved) => {
    await emit({ kind: saved.deletedAt === null ? "movement_saved" : "movement_deleted", businessId: context.businessId, movementId: saved.id }, context.actorId, { tenancy: context.tenancy });
    return saved;
  }));
}

/**
 * Sets (or, with null, clears) the code of a statement line. It stays a statement line either way. With `waiting`, only if
 * the line still waits exactly as described; otherwise it is refused (MONEY_REPOSITORY_CONFLICT) and nothing is written.
 */
export async function codeStatementMovement(businessId: BusinessId, movementId: string, headingId: string | null, actor: OnboardingActor, dependencies: StatementDependencies = {}, waiting?: WaitingLineCoding): Promise<Movement> {
  return changeStatementMovement(businessId, movementId, actor, dependencies, async (context, movement) => {
    if (headingId !== null) {
      const heading = typeof headingId === "string" && headingId ? await context.headings.findById(headingId, context.businessId) : null;
      if (!heading) throw new MoneyError(MONEY_ERROR_CODES.HEADING_NOT_FOUND);
      if (!heading.isActive || heading.blockedReason !== null) throw new MoneyError(MONEY_ERROR_CODES.HEADING_NOT_USABLE);
      // What it pays took all of it since the person looked: a category would be a second place for the same money.
      // Nor for the owner's own money or a loan, which have no category.
      if ((movement.kind ?? "ordinary") !== "ordinary" || (movement.headingId === null && (await leftToPlace(context, context.businessId, movement)) === 0)) throw new MoneyError(MONEY_ERROR_CODES.MONEY_REPOSITORY_CONFLICT);
    }
    // Coded by hand: whichever rule coded it before no longer stands behind the heading.
    return { movement: { ...movement, headingId, codedByRuleId: null }, auditType: "statement_movement_coded" };
  }, waiting);
}

/** Soft-deletes a statement line imported by mistake. */
export async function deleteStatementMovement(businessId: BusinessId, movementId: string, actor: OnboardingActor, dependencies: MoneyDependencies = {}): Promise<Movement> {
  return changeStatementMovement(businessId, movementId, actor, dependencies, async (_context, movement) => ({ movement: { ...movement, deletedAt: new Date().toISOString() }, auditType: "statement_movement_deleted" }));
}
