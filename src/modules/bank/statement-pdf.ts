import { randomUUID } from "node:crypto";

import { MONEY_ERROR_CODES, MoneyError, type MoneyAccount } from "../accounting/money-repository";
import { createMoneyAccount } from "../accounting/money-service";
import { importStatement } from "../accounting/statement-import-service";
import { readingResult, type ReadingResult } from "../accounting/statement-reading";
import { MAX_READ_PAGES, StatementAiUnavailableError, type StatementAi } from "../ai/statement-ai-contract";
import { createDocument, defaultDocumentRepository, defaultStorage, type DocumentRepository, type OtherDocumentType } from "../documents/document-service";
import type { ValidatedUpload } from "../documents/file-validation";
import { countPdfPages } from "../documents/pdf-pages";
import type { StorageAdapter } from "../documents/storage-adapter";
import { decryptIdentifier, encryptIdentifier, maskIdentifier } from "../security/identifier-crypto";
import { createStatementReadingRateLimiter, type RateLimiter } from "../security/rate-limit";
import { sharedMemory } from "../shared/shared-memory";
import { defaultOnboardingRepository, type OnboardingActor } from "../tenancy/business-service";
import type { StatementReadingOutput, StatementWarningCode } from "../worker/contract";
import { STATEMENT_TTL_MS, WorkerJobConflictError, type WorkerJob, type WorkerJobOutcome, type WorkerQueue } from "../worker/queue";
import type { BusinessId } from "../tenancy/types";
import { BANK_ERROR_CODES, BankError, appendAudit, authorizeBank, type BankContext, type BankDependencies } from "./context";
import { createMemoryAccountDetailsRepository, type AccountDetailsRepository } from "./account-details";
import { createMemoryStatementReadingRepository, type ReadingCorrection, type ReadingStatus, type StatementReadingRecord, type StatementReadingRepository } from "./reading-repository";

/** Reads of one PDF, a restart after the server stopped included. */
export const READING_ATTEMPTS = 3;
/** A confirmation cut off by a server stop can be started again after this long. */
const CONFIRM_STALE_MS = 5 * 60_000;
/** The PDF is kept as a stored paper of its own type, never read as a purchase invoice. */
const STATEMENT_DOCUMENT: OtherDocumentType = "bank_statement";

export interface StatementPdfDependencies extends BankDependencies {
  /** The statement AI; null or missing means off. */
  ai?: StatementAi | null;
  readings?: StatementReadingRepository;
  accountDetails?: AccountDetailsRepository;
  documentRepository?: DocumentRepository;
  storage?: StorageAdapter;
  /** Caps reads per business; the default is the 10-a-day limiter. Every attempt counts. */
  readLimiter?: RateLimiter;
  /** Runs a read after the request has answered; tests pass one they can wait on. */
  background?: (work: () => Promise<void>) => void;
  /** LH-082: the local reader's queue. With it, a statement is read by the reader through the queue and `ai` is not used. */
  workerQueue?: WorkerQueue | null;
}

/** LH-082: where a reading by the local reader stands. */
export interface StatementReadingProgress {
  state: "queued" | "reading";
  page: number | null;
  pages: number | null;
  readerOnline: boolean;
}

/** LH-082: a line (or a page, with `line` null) the local reader found doubtful. Lines count from 1, as the rows do. */
export interface StatementReadingWarning {
  page: number;
  line: number | null;
  code: StatementWarningCode;
}

/** What the screen shows of a reading: never the account number, only its mask. */
export interface StatementReadingView {
  id: string;
  status: ReadingStatus;
  /**
   * A fixed code ("refused", "cut_off", "unavailable", "attempts", "limit", "reader_off", and with the local reader
   * "reader_offline" and "unreadable"), never the statement's content.
   */
  failure: string | null;
  /** The warnings are the lines to check by hand; they do not stop a reading that ties from being confirmed. */
  proposal: (Omit<ReadingResult, "accountNumber"> & { accountNumberMasked: string; warnings: StatementReadingWarning[] }) | null;
  /** The account that already has the statement's number, chosen for the owner; null when none has it. */
  matchedAccountId: string | null;
  /** The lines the owner corrected, with what the reader had copied. */
  corrections: Array<Pick<ReadingCorrection, "page" | "line" | "field" | "from" | "to">>;
  /** LH-082: only with the local reader's queue while the reading is "reading"; null otherwise. */
  progress: StatementReadingProgress | null;
}

const readingsOf = (dependencies: StatementPdfDependencies) => dependencies.readings ?? sharedMemory("statementReadings", createMemoryStatementReadingRepository);
const detailsOf = (dependencies: StatementPdfDependencies) => dependencies.accountDetails ?? sharedMemory("accountDetails", createMemoryAccountDetailsRepository);
const documentsOf = (dependencies: StatementPdfDependencies) => dependencies.documentRepository ?? defaultDocumentRepository();
const storageOf = (dependencies: StatementPdfDependencies) => dependencies.storage ?? defaultStorage();
// ponytail: one app process (production runs one container), so a read not running here was cut off by a restart.
// With several processes, restart only once started_at is older than the read timeout. Keyed by attempt, so an old
// attempt that ends late does not hide the one still running.
const running = () => sharedMemory("statementReadsRunning", () => new Set<string>());
const attemptKey = (record: StatementReadingRecord) => `${record.id}#${record.attempts}`;

/** The server stopped: whatever this process was reading is gone. For tests. */
export function forgetRunningStatementReads(): void {
  running().clear();
}

function schedule(dependencies: StatementPdfDependencies, work: () => Promise<void>) {
  // Only the error's name: a failure here must not put the statement in the logs.
  const guarded = () => work().catch((error: unknown) => console.warn("statement reading could not be saved", (error as Error)?.name ?? "error"));
  (dependencies.background ?? ((task) => void task()))(guarded);
}

function failureOf(error: unknown): string {
  if (!(error instanceof StatementAiUnavailableError)) return "unavailable";
  return error.reason === "refusal" ? "refused" : error.reason === "max_tokens" ? "cut_off" : "unavailable";
}

/** The reader's warnings, by row number; a line the owner has corrected is checked, so its warning goes. */
function warningsOf(record: StatementReadingRecord): StatementReadingWarning[] {
  return (record.reading?.warnings ?? [])
    .map((warning) => ({ page: warning.page, line: warning.line === null ? null : warning.line + 1, code: warning.code }))
    .filter((warning) => warning.line === null || !record.corrections.some((entry) => entry.page === warning.page && entry.line === warning.line));
}

export function readingView(record: StatementReadingRecord, matchedAccountId: string | null = null, progress: StatementReadingProgress | null = null): StatementReadingView {
  const corrections = record.corrections.map(({ page, line, field, from, to }) => ({ page, line, field, from, to }));
  if (!record.reading) return { id: record.id, status: record.status, failure: record.failure, proposal: null, matchedAccountId: null, corrections, progress };
  const result = readingResult(record.reading);
  // Field by field: the screen gets the mask of the account number and nothing else of it.
  const proposal = {
    bankName: result.bankName,
    accountNumberMasked: record.accountNumberEncrypted ? maskIdentifier(decryptIdentifier(record.accountNumberEncrypted)) : "",
    periodStart: result.periodStart, periodEnd: result.periodEnd, openingPence: result.openingPence, closingPence: result.closingPence,
    rows: result.rows, problems: result.problems, ok: result.ok, warnings: warningsOf(record),
  };
  return { id: record.id, status: record.status, failure: record.failure, proposal, matchedAccountId, corrections, progress };
}

const numberOf = (encrypted: string | null) => (encrypted ? decryptIdentifier(encrypted) : "");
/** Every write moves updated_at forward, even within one millisecond: it is the version the next writer checks. */
const after = (record: StatementReadingRecord) => new Date(Math.max(Date.now(), Date.parse(record.updatedAt) + 1)).toISOString();

/** Numbers as printed differ in spaces and separators, and an IBAN ends with the sort code and account number it holds. */
function sameAccountNumber(left: string, right: string): boolean {
  const [a, b] = [left, right].map((number) => number.replace(/[^0-9A-Za-z]/g, "").toUpperCase());
  if (!a || !b) return false;
  const [short, long] = a.length <= b.length ? [a, b] : [b, a];
  return short === long || (short.length >= 14 && long.endsWith(short));
}

/** The account of the business that already holds this number, decrypted in code: an encrypted number cannot be searched. */
async function holderOf(context: BankContext, dependencies: StatementPdfDependencies, number: string) {
  if (!number) return undefined;
  return (await detailsOf(dependencies).list(context.businessId)).find((entry) => sameAccountNumber(numberOf(entry.accountNumberEncrypted), number));
}

const viewWithMatch = async (context: BankContext, dependencies: StatementPdfDependencies, record: StatementReadingRecord, queue: WorkerQueue | null = null) =>
  readingView(
    record,
    record.status === "ready" ? (await holderOf(context, dependencies, numberOf(record.accountNumberEncrypted)))?.accountId ?? null : null,
    queue && record.status === "reading" ? await queued(queue, record) : null,
  );

/** One read of the claimed attempt; its result is saved only while that attempt is still the reading's latest. */
async function read(context: BankContext, dependencies: StatementPdfDependencies, ai: StatementAi, claimed: StatementReadingRecord): Promise<void> {
  try {
    let next: StatementReadingRecord;
    try {
      const document = await documentsOf(dependencies).findById(claimed.documentId);
      if (!document) throw new Error("statement PDF missing");
      const pdf = new Uint8Array(await new Response(await storageOf(dependencies).get(document.privateObjectKey)).arrayBuffer());
      const reading = await ai.readStatement({ pdf });
      const number = reading.accountNumber.replace(/\s+/g, "");
      next = { ...claimed, status: "ready", reading: { ...reading, accountNumber: "" }, accountNumberEncrypted: number ? encryptIdentifier(number) : null, failure: null, updatedAt: after(claimed) };
    } catch (error) {
      // Only the reason (a stop reason or an HTTP status), never the statement.
      console.warn("statement reading gave nothing", error instanceof StatementAiUnavailableError ? error.reason : (error as Error)?.name ?? "error");
      next = { ...claimed, status: "failed", failure: failureOf(error), updatedAt: after(claimed) };
    }
    const saved = await readingsOf(dependencies).update(next, claimed);
    if (saved?.status === "ready") {
      const lines = saved.reading!.pages.reduce((total, page) => total + page.lines.length, 0);
      await appendAudit(context, { type: "statement_read", entityId: saved.id, metadata: { lines } });
    }
  } finally {
    running().delete(attemptKey(claimed));
  }
}

/**
 * LH-080: keeps the statement PDF and starts reading it after the request answers. The same file already read, being read
 * or confirmed is not read again; every read counts towards the business's daily limit.
 */
export async function startStatementReading(businessId: BusinessId, upload: ValidatedUpload, actor: OnboardingActor, dependencies: StatementPdfDependencies = {}): Promise<StatementReadingView> {
  const context = await authorizeBank(businessId, actor, dependencies, "edit_finance");
  const queue = dependencies.workerQueue ?? null;
  const ai = dependencies.ai ?? null;
  if (!ai && !queue) throw new BankError(BANK_ERROR_CODES.READER_OFF);
  if (upload?.originalMimeType !== "application/pdf") throw new BankError(BANK_ERROR_CODES.DOCUMENT_NOT_PDF);
  const pages = countPdfPages(upload.data);
  if (pages === null || pages < 1 || pages > MAX_READ_PAGES) throw new BankError(BANK_ERROR_CODES.PDF_PAGES);
  const readings = readingsOf(dependencies);
  const live = await readings.findLiveByHash(context.businessId, upload.checksum);
  if (live) return viewWithMatch(context, dependencies, live, queue);
  // The same file was read before and then discarded: what was read, with its corrections, comes back without a new read.
  const earlier = await readings.findLatestByHash(context.businessId, upload.checksum);
  if (earlier?.reading) {
    const now = new Date().toISOString();
    const again = await createOrLive(context, readings, upload.checksum, {
      ...earlier, id: randomUUID(), status: "ready", attempts: 0, failure: null, moneyAccountId: null, statementPeriodId: null, createdBy: context.actorId,
      startedAt: null, createdAt: now, updatedAt: now,
    });
    return viewWithMatch(context, dependencies, again);
  }
  if (!(await (dependencies.readLimiter ?? createStatementReadingRateLimiter()).limit(context.businessId)).success) throw new BankError(BANK_ERROR_CODES.READING_LIMIT);

  // The same bytes uploaded before (a reading that failed or was discarded) keep their document.
  const documents = documentsOf(dependencies);
  const document = (await documents.findByChecksum?.(context.businessId, upload.checksum))
    ?? (await createDocument({ businessId: context.businessId, upload, other: { type: STATEMENT_DOCUMENT, year: new Date().getUTCFullYear() } }, actor, {
      tenancyRepository: context.tenancy, documentRepository: documents, storage: storageOf(dependencies),
    }));
  const now = new Date().toISOString();
  const id = randomUUID();
  // With the queue the reader counts its own attempts: none is spent until it takes the job.
  const record = await createOrLive(context, readings, upload.checksum, {
    id, businessId: context.businessId, documentId: document.id, sha256: upload.checksum, status: "reading", attempts: queue ? 0 : 1, reading: null,
    accountNumberEncrypted: null, corrections: [], failure: null, moneyAccountId: null, statementPeriodId: null, createdBy: context.actorId,
    startedAt: queue ? null : now, createdAt: now, updatedAt: now,
  });
  // Another request created the reading of this file first: it is already being read.
  if (record.id !== id) return viewWithMatch(context, dependencies, record, queue);
  if (queue) return readingView(record, null, await queued(queue, record));
  running().add(attemptKey(record));
  schedule(dependencies, () => read(context, dependencies, ai!, record));
  return readingView(record);
}

/** LH-082: puts the reading in the reader's queue, unless a job for it is already there, and says where it stands. */
async function queued(queue: WorkerQueue, record: StatementReadingRecord): Promise<StatementReadingProgress> {
  let job = await queue.activeFor("statement_read", record.id);
  if (!job) {
    try {
      job = await queue.enqueue({ businessId: record.businessId, kind: "statement_read", subjectId: record.id, ttlMs: STATEMENT_TTL_MS });
    } catch (error) {
      if (!(error instanceof WorkerJobConflictError)) throw error;
      job = await queue.activeFor("statement_read", record.id);
    }
  }
  return {
    state: job?.status === "claimed" ? "reading" : "queued",
    page: job?.status === "claimed" ? job.progressPage : null,
    pages: job?.status === "claimed" ? job.progressPages : null,
    readerOnline: await queue.online(),
  };
}

/** Creates the reading; when the same file was sent twice at once, the other request's live reading answers both. */
async function createOrLive(context: BankContext, readings: StatementReadingRepository, sha256: string, record: StatementReadingRecord): Promise<StatementReadingRecord> {
  try {
    return await readings.create(record);
  } catch (error) {
    const other = await readings.findLiveByHash(context.businessId, sha256);
    if (other) return other;
    throw error;
  }
}

/**
 * The reading as it stands. One the server stopped in the middle of is started again here, up to three attempts in all; a
 * confirmation it stopped in the middle of is ready to confirm again, since importing the same lines twice adds nothing.
 */
export async function getStatementReading(businessId: BusinessId, readingId: string, actor: OnboardingActor, dependencies: StatementPdfDependencies = {}): Promise<StatementReadingView> {
  const context = await authorizeBank(businessId, actor, dependencies, "edit_finance");
  const readings = readingsOf(dependencies);
  let record = typeof readingId === "string" ? await readings.find(context.businessId, readingId) : null;
  if (!record) throw new BankError(BANK_ERROR_CODES.READING_NOT_FOUND);
  if (record.status === "confirming" && Date.now() - Date.parse(record.updatedAt) > CONFIRM_STALE_MS) {
    record = (await readings.update({ ...record, status: "ready", updatedAt: after(record) }, record)) ?? (await readings.find(context.businessId, record.id))!;
  }
  const queue = dependencies.workerQueue ?? null;
  if (queue && record.status === "reading") {
    // Ends the jobs whose lease or day ran out, which may settle this reading; a reading left without a job is queued again.
    await queue.sweep();
    record = (await readings.find(context.businessId, record.id)) ?? record;
    return viewWithMatch(context, dependencies, record, queue);
  }
  if (record.status !== "reading" || running().has(attemptKey(record))) return viewWithMatch(context, dependencies, record);

  const ai = dependencies.ai ?? null;
  const now = new Date().toISOString();
  const stop = !ai ? "reader_off"
    : record.attempts >= READING_ATTEMPTS ? "attempts"
    : !(await (dependencies.readLimiter ?? createStatementReadingRateLimiter()).limit(context.businessId)).success ? "limit"
    : null;
  const next = stop ? { ...record, status: "failed" as const, failure: stop, updatedAt: after(record) } : { ...record, attempts: record.attempts + 1, startedAt: now, updatedAt: after(record) };
  const saved = await readings.update(next, record);
  // Another request moved it first: show what it holds now.
  if (!saved) return readingView((await readings.find(context.businessId, record.id))!);
  if (!stop) {
    running().add(attemptKey(saved));
    schedule(dependencies, () => read(context, dependencies, ai!, saved));
  }
  return readingView(saved);
}

export type ReadingAccountChoice = { accountId: string } | { newAccountName: string };

export interface ConfirmedReading {
  reading: StatementReadingView;
  accountId: string;
  /** The owner asked for a new account and it was made here. */
  accountCreated: boolean;
  statementPeriodId: string;
  imported: number;
  /** Lines left out because their period is locked, as the CSV import leaves them out. */
  rejected: Array<{ page: number; line: number; date: string }>;
}

/** The chosen account, or a new one; it gets the bank's name and number when it has none, and never another account's number. */
async function accountFor(context: BankContext, dependencies: StatementPdfDependencies, actor: OnboardingActor, choice: ReadingAccountChoice, record: StatementReadingRecord, bankName: string): Promise<{ account: MoneyAccount; created: boolean }> {
  const details = detailsOf(dependencies);
  const number = numberOf(record.accountNumberEncrypted);
  const holder = await holderOf(context, dependencies, number);
  let account: MoneyAccount;
  if ("accountId" in choice) {
    const found = await context.money.findAccount(choice.accountId, context.businessId);
    if (!found) throw new BankError(BANK_ERROR_CODES.ACCOUNT_NOT_FOUND);
    if (found.kind !== "bank") throw new BankError(BANK_ERROR_CODES.ACCOUNT_NOT_BANK);
    if (!found.isActive) throw new MoneyError(MONEY_ERROR_CODES.MONEY_ACCOUNT_INACTIVE);
    const own = (await details.list(context.businessId)).find((entry) => entry.accountId === found.id);
    const ownNumber = numberOf(own?.accountNumberEncrypted ?? null);
    if ((holder && holder.accountId !== found.id) || (number && ownNumber && !sameAccountNumber(ownNumber, number))) {
      throw new BankError(BANK_ERROR_CODES.ACCOUNT_NUMBER_MISMATCH);
    }
    account = found;
  } else {
    if (holder) throw new BankError(BANK_ERROR_CODES.ACCOUNT_NUMBER_MISMATCH);
    account = await createMoneyAccount(context.businessId, { name: choice.newAccountName, kind: "bank" }, actor, dependencies);
  }
  const own = (await details.list(context.businessId)).find((entry) => entry.accountId === account.id);
  const next = { accountId: account.id, bankName: own?.bankName ?? (bankName.slice(0, 120) || null), accountNumberEncrypted: own?.accountNumberEncrypted ?? record.accountNumberEncrypted };
  if (next.bankName !== (own?.bankName ?? null) || next.accountNumberEncrypted !== (own?.accountNumberEncrypted ?? null)) await details.set(context.businessId, next);
  return { account, created: !("accountId" in choice) };
}

/**
 * LH-080: imports a reading that passes D9 into the chosen account (filling in its bank details) or a new one, through the
 * same import as a CSV: duplicates, closed years, rules and the tray. The PDF becomes the statement period's evidence.
 * Only one confirmation runs at a time; one that fails leaves the reading ready again.
 */
export async function confirmStatementReading(businessId: BusinessId, readingId: string, choice: unknown, actor: OnboardingActor, dependencies: StatementPdfDependencies = {}): Promise<ConfirmedReading> {
  const context = await authorizeBank(businessId, actor, dependencies, "edit_finance");
  const given = choice as { accountId?: unknown; newAccountName?: unknown } | null;
  const name = typeof given?.newAccountName === "string" ? given.newAccountName.trim() : null;
  const picked: ReadingAccountChoice | null = typeof given?.accountId === "string" && name === null ? { accountId: given.accountId }
    : name && given?.accountId === undefined ? { newAccountName: name }
    : null;
  if (!picked) throw new BankError(BANK_ERROR_CODES.INVALID_CHOICE);
  const readings = readingsOf(dependencies);
  const record = typeof readingId === "string" ? await readings.find(context.businessId, readingId) : null;
  if (!record) throw new BankError(BANK_ERROR_CODES.READING_NOT_FOUND);
  if (record.status !== "ready" || !record.reading) throw new BankError(BANK_ERROR_CODES.READING_NOT_READY);
  const result = readingResult(record.reading);
  if (!result.ok || ((!result.periodStart || !result.periodEnd) && result.rows.length === 0)) throw new BankError(BANK_ERROR_CODES.READING_DOES_NOT_TIE);
  const years = await context.money.listYears(context.businessId);
  if (result.rows.some((row) => !years.some((year) => year.status === "open" && year.startDate <= row.date && row.date <= year.endDate))) {
    throw new BankError(BANK_ERROR_CODES.READING_OUTSIDE_OPEN_YEAR);
  }

  const held = await readings.update({ ...record, status: "confirming", updatedAt: after(record) }, record);
  if (!held) throw new BankError(BANK_ERROR_CODES.READING_NOT_READY);
  try {
    const { account, created } = await accountFor(context, dependencies, actor, picked, held, result.bankName);
    const document = await documentsOf(dependencies).findById(held.documentId);
    const imported = await importStatement(context.businessId, {
      accountId: account.id,
      rows: result.rows.map(({ date, description, amountPence }) => ({ date, description, amountPence })),
      period: { start: result.periodStart ?? undefined, end: result.periodEnd ?? undefined, openingPence: result.openingPence, closingPence: result.closingPence, fileName: document?.originalFileName.slice(0, 200) ?? null },
    }, actor, dependencies);
    const period = await context.bank.findStatementPeriod(context.businessId, imported.statementPeriodId);
    if (!period) throw new BankError(BANK_ERROR_CODES.READING_DOES_NOT_TIE);
    if (period.documentId === null) await context.bank.updateStatementPeriod({ ...period, documentId: held.documentId, updatedAt: new Date().toISOString() });
    const confirmed = await readings.update({ ...held, status: "confirmed", moneyAccountId: account.id, statementPeriodId: period.id, updatedAt: after(held) }, held);
    if (!confirmed) throw new BankError(BANK_ERROR_CODES.READING_NOT_READY);
    await appendAudit(context, { type: "statement_reading_confirmed", entityId: confirmed.id, metadata: { imported: imported.imported, statementPeriodId: period.id } });
    // The import numbers the lines it was given, in order.
    const rejected = imported.rejected.map((entry) => result.rows[entry.line - 1]).filter((row) => row !== undefined).map(({ page, line, date }) => ({ page, line, date }));
    return { reading: readingView(confirmed, account.id), accountId: account.id, accountCreated: created, statementPeriodId: period.id, imported: imported.imported, rejected };
  } catch (error) {
    await readings.update({ ...held, status: "ready", updatedAt: after(held) }, held).catch(() => null);
    throw error;
  }
}

/** Drops a reading that is being read, ready or failed; its PDF stays with the documents. */
export async function discardStatementReading(businessId: BusinessId, readingId: string, actor: OnboardingActor, dependencies: StatementPdfDependencies = {}): Promise<StatementReadingView> {
  const context = await authorizeBank(businessId, actor, dependencies, "edit_finance");
  const readings = readingsOf(dependencies);
  const record = typeof readingId === "string" ? await readings.find(context.businessId, readingId) : null;
  if (!record) throw new BankError(BANK_ERROR_CODES.READING_NOT_FOUND);
  const saved = ["reading", "ready", "failed"].includes(record.status) ? await readings.update({ ...record, status: "discarded", updatedAt: after(record) }, record) : null;
  if (!saved) throw new BankError(BANK_ERROR_CODES.READING_NOT_READY);
  // A result the reader delivers later finds the job gone and the reading no longer "reading": nothing comes back.
  await dependencies.workerQueue?.cancel("statement_read", saved.id);
  await appendAudit(context, { type: "statement_reading_discarded", entityId: saved.id, metadata: {} });
  return readingView(saved);
}

const CORRECTABLE = { date: "date", description: "description", amount: "amount" } as const;

/** The owner fixes one line the reader copied wrong (date, description or amount); D9 runs again on the corrected reading. */
export async function correctStatementReading(businessId: BusinessId, readingId: string, correction: unknown, actor: OnboardingActor, dependencies: StatementPdfDependencies = {}): Promise<StatementReadingView> {
  const context = await authorizeBank(businessId, actor, dependencies, "edit_finance");
  const given = correction as { page?: unknown; line?: unknown; field?: unknown; value?: unknown } | null;
  const field = typeof given?.field === "string" && Object.hasOwn(CORRECTABLE, given.field) ? CORRECTABLE[given.field as keyof typeof CORRECTABLE] : null;
  if (!field || !Number.isSafeInteger(given?.page) || !Number.isSafeInteger(given?.line) || typeof given?.value !== "string" || given.value.length > 500) {
    throw new BankError(BANK_ERROR_CODES.INVALID_CORRECTION);
  }
  const readings = readingsOf(dependencies);
  const record = typeof readingId === "string" ? await readings.find(context.businessId, readingId) : null;
  if (!record) throw new BankError(BANK_ERROR_CODES.READING_NOT_FOUND);
  if (record.status !== "ready" || !record.reading) throw new BankError(BANK_ERROR_CODES.READING_NOT_READY);
  const reading = structuredClone(record.reading);
  const line = reading.pages.find((page) => page.page === given.page)?.lines[(given.line as number) - 1];
  if (!line) throw new BankError(BANK_ERROR_CODES.INVALID_CORRECTION);
  const to = given.value.trim();
  if (line[field] === to) return readingView(record);
  const at = new Date().toISOString();
  const entry: ReadingCorrection = { page: given.page as number, line: given.line as number, field, from: line[field], to, by: context.actorId, at };
  line[field] = to;
  const saved = await readings.update({ ...record, reading, corrections: [...record.corrections, entry], updatedAt: after(record) }, record);
  if (!saved) throw new BankError(BANK_ERROR_CODES.READING_NOT_READY);
  // Which line and field only: the values stay in the reading.
  await appendAudit(context, { type: "statement_reading_corrected", entityId: saved.id, metadata: { page: entry.page, line: entry.line, field } });
  return viewWithMatch(context, dependencies, saved);
}

/** LH-082: the reader's failure as the screen's fixed code. */
function workerFailureOf(failure: string): string {
  if (failure === "refused" || failure === "cut_off" || failure === "attempts") return failure;
  if (failure === "worker_offline" || failure === "expired") return "reader_offline";
  // The page cannot be made out: the owner is told to bring a sharper copy, and nothing of the statement goes with it.
  if (failure === "unreadable") return "unreadable";
  return "unavailable";
}

/**
 * LH-082: what a statement_read job's end does to its reading, before the queue closes the job. A reading no longer
 * "reading" (discarded, say) is left as it is. A write that fails throws, so the job stays taken and the result is not lost.
 */
export async function settleStatementReading(job: WorkerJob, outcome: WorkerJobOutcome, dependencies: StatementPdfDependencies = {}): Promise<void> {
  if (job.kind !== "statement_read") return;
  const readings = readingsOf(dependencies);
  const record = await readings.find(job.businessId as BusinessId, job.subjectId);
  if (record?.status !== "reading") return;
  const attempts = Math.max(1, job.attempts);
  let next: StatementReadingRecord;
  if (outcome.ok) {
    // The queue has checked the output against the contract.
    const output = outcome.output as StatementReadingOutput;
    const number = output.accountNumber.replace(/\s+/g, "");
    next = { ...record, status: "ready", attempts, reading: { ...output, accountNumber: "" }, accountNumberEncrypted: number ? encryptIdentifier(number) : null, failure: null, updatedAt: after(record) };
  } else {
    // Only the code, never the statement.
    console.warn("statement reading gave nothing", outcome.failure);
    next = { ...record, status: "failed", attempts, failure: workerFailureOf(outcome.failure), updatedAt: after(record) };
  }
  const saved = await readings.update(next, record);
  if (!saved) {
    // Moved on meanwhile: when it is still being read, the job must not end without it.
    if ((await readings.find(record.businessId, record.id))?.status === "reading") throw new Error("statement reading moved while settling");
    return;
  }
  if (saved.status === "ready") {
    const lines = saved.reading!.pages.reduce((total, page) => total + page.lines.length, 0);
    const tenancy = dependencies.tenancyRepository ?? defaultOnboardingRepository;
    await appendAudit({ tenancy, businessId: saved.businessId, actorId: saved.createdBy }, { type: "statement_read", entityId: saved.id, metadata: { lines } });
  }
}
