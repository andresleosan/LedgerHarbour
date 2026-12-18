import { randomUUID } from "node:crypto";

import { readingResult, type ReadingResult } from "../accounting/statement-reading";
import { MAX_READ_PAGES, StatementAiUnavailableError, type StatementAi } from "../ai/statement-ai-contract";
import { createDocument, defaultDocumentRepository, defaultStorage, type DocumentRepository } from "../documents/document-service";
import type { ValidatedUpload } from "../documents/file-validation";
import { countPdfPages } from "../documents/pdf-pages";
import type { StorageAdapter } from "../documents/storage-adapter";
import { decryptIdentifier, encryptIdentifier, maskIdentifier } from "../security/identifier-crypto";
import { createStatementReadingRateLimiter, type RateLimiter } from "../security/rate-limit";
import { sharedMemory } from "../shared/shared-memory";
import type { OnboardingActor } from "../tenancy/business-service";
import type { BusinessId } from "../tenancy/types";
import { BANK_ERROR_CODES, BankError, appendAudit, authorizeBank, type BankContext, type BankDependencies } from "./context";
import { createMemoryStatementReadingRepository, type ReadingStatus, type StatementReadingRecord, type StatementReadingRepository } from "./reading-repository";

/** Reads of one PDF, a restart after the server stopped included. */
export const READING_ATTEMPTS = 3;

export interface StatementPdfDependencies extends BankDependencies {
  /** The statement AI; null or missing means off. */
  ai?: StatementAi | null;
  readings?: StatementReadingRepository;
  documentRepository?: DocumentRepository;
  storage?: StorageAdapter;
  /** Caps reads per business; the default is the 10-a-day limiter. Every attempt counts. */
  readLimiter?: RateLimiter;
  /** Runs a read after the request has answered; tests pass one they can wait on. */
  background?: (work: () => Promise<void>) => void;
}

/** What the screen shows of a reading: never the account number, only its mask. */
export interface StatementReadingView {
  id: string;
  status: ReadingStatus;
  /** A fixed code ("refused", "cut_off", "unavailable", "attempts", "limit", "reader_off"), never the statement's content. */
  failure: string | null;
  proposal: (Omit<ReadingResult, "accountNumber"> & { accountNumberMasked: string }) | null;
}

const readingsOf = (dependencies: StatementPdfDependencies) => dependencies.readings ?? sharedMemory("statementReadings", createMemoryStatementReadingRepository);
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

export function readingView(record: StatementReadingRecord): StatementReadingView {
  if (!record.reading) return { id: record.id, status: record.status, failure: record.failure, proposal: null };
  const result = readingResult(record.reading);
  // Field by field: the screen gets the mask of the account number and nothing else of it.
  const proposal = {
    bankName: result.bankName,
    accountNumberMasked: record.accountNumberEncrypted ? maskIdentifier(decryptIdentifier(record.accountNumberEncrypted)) : "",
    periodStart: result.periodStart, periodEnd: result.periodEnd, openingPence: result.openingPence, closingPence: result.closingPence,
    rows: result.rows, problems: result.problems, ok: result.ok,
  };
  return { id: record.id, status: record.status, failure: record.failure, proposal };
}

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
      next = { ...claimed, status: "ready", reading: { ...reading, accountNumber: "" }, accountNumberEncrypted: number ? encryptIdentifier(number) : null, failure: null, updatedAt: new Date().toISOString() };
    } catch (error) {
      // Only the reason (a stop reason or an HTTP status), never the statement.
      console.warn("statement reading gave nothing", error instanceof StatementAiUnavailableError ? error.reason : (error as Error)?.name ?? "error");
      next = { ...claimed, status: "failed", failure: failureOf(error), updatedAt: new Date().toISOString() };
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
  const ai = dependencies.ai ?? null;
  if (!ai) throw new BankError(BANK_ERROR_CODES.READER_OFF);
  if (upload?.originalMimeType !== "application/pdf") throw new BankError(BANK_ERROR_CODES.DOCUMENT_NOT_PDF);
  const pages = countPdfPages(upload.data);
  if (pages === null || pages < 1 || pages > MAX_READ_PAGES) throw new BankError(BANK_ERROR_CODES.PDF_PAGES);
  const readings = readingsOf(dependencies);
  const live = await readings.findLiveByHash(context.businessId, upload.checksum);
  if (live) return readingView(live);
  if (!(await (dependencies.readLimiter ?? createStatementReadingRateLimiter()).limit(context.businessId)).success) throw new BankError(BANK_ERROR_CODES.READING_LIMIT);

  // The same bytes uploaded before (a reading that failed or was discarded) keep their document.
  const documents = documentsOf(dependencies);
  const document = (await documents.findByChecksum?.(context.businessId, upload.checksum))
    ?? (await createDocument({ businessId: context.businessId, upload, other: { type: "bank_statement", year: new Date().getUTCFullYear() } }, actor, {
      tenancyRepository: context.tenancy, documentRepository: documents, storage: storageOf(dependencies),
    }));
  const now = new Date().toISOString();
  let record: StatementReadingRecord;
  try {
    record = await readings.create({
      id: randomUUID(), businessId: context.businessId, documentId: document.id, sha256: upload.checksum, status: "reading", attempts: 1, reading: null,
      accountNumberEncrypted: null, corrections: [], failure: null, moneyAccountId: null, statementPeriodId: null, createdBy: context.actorId,
      startedAt: now, createdAt: now, updatedAt: now,
    });
  } catch (error) {
    // The same file sent twice at once: the other request's reading answers both.
    const other = await readings.findLiveByHash(context.businessId, upload.checksum);
    if (other) return readingView(other);
    throw error;
  }
  running().add(attemptKey(record));
  schedule(dependencies, () => read(context, dependencies, ai, record));
  return readingView(record);
}

/** The reading as it stands. One the server stopped in the middle of is started again here, up to three attempts in all. */
export async function getStatementReading(businessId: BusinessId, readingId: string, actor: OnboardingActor, dependencies: StatementPdfDependencies = {}): Promise<StatementReadingView> {
  const context = await authorizeBank(businessId, actor, dependencies, "edit_finance");
  const readings = readingsOf(dependencies);
  const record = typeof readingId === "string" ? await readings.find(context.businessId, readingId) : null;
  if (!record) throw new BankError(BANK_ERROR_CODES.READING_NOT_FOUND);
  if (record.status !== "reading" || running().has(attemptKey(record))) return readingView(record);

  const ai = dependencies.ai ?? null;
  const now = new Date().toISOString();
  const stop = !ai ? "reader_off"
    : record.attempts >= READING_ATTEMPTS ? "attempts"
    : !(await (dependencies.readLimiter ?? createStatementReadingRateLimiter()).limit(context.businessId)).success ? "limit"
    : null;
  const next = stop ? { ...record, status: "failed" as const, failure: stop, updatedAt: now } : { ...record, attempts: record.attempts + 1, startedAt: now, updatedAt: now };
  const saved = await readings.update(next, record);
  // Another request moved it first: show what it holds now.
  if (!saved) return readingView((await readings.find(context.businessId, record.id))!);
  if (!stop) {
    running().add(attemptKey(saved));
    schedule(dependencies, () => read(context, dependencies, ai!, saved));
  }
  return readingView(saved);
}
