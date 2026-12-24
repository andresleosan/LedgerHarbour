import type { StatementReadingRepository } from "../bank/reading-repository";
import type { BankRepository } from "../bank/repository";
import type { MoneyRepository } from "../accounting/money-repository";
import type { FilingRepository } from "../filings/repository";
import type { InvoiceRepository } from "../invoices/invoice-service";
import type { DocumentId } from "../invoices/ocr-provider";
import type { JobRepository } from "../jobs/job-service";
import type { LedgerStore } from "../ledger/contract";
import { liveEntries } from "../ledger/live-entries";
import { requireCapability } from "../permissions/authorize";
import type { ProfileRepository } from "../profile/repository";
import { requireBusinessOperational } from "../tenancy/business-lifecycle-service";
import { resolveOnboardingActor, type OnboardingActor, type OnboardingRepository } from "../tenancy/business-service";
import { createTenantContext } from "../tenancy/tenant-context";
import type { WorkerQueue } from "../worker/queue";
import type { YearEndRepository } from "../yearend/repository";
import { DOCUMENT_ERROR_CODES, DocumentError, mapBoundaryError, type Document, type DocumentRepository } from "./document-service";

/** What in the books rests on a paper, as the screen names it. */
export const DOCUMENT_USES = ["invoice", "statement", "loan", "distribution", "filing", "year_end", "ledger"] as const;
export type DocumentUse = (typeof DOCUMENT_USES)[number];

/** The paper holds something up: it stays, and the answer says what and, for an invoice, which one. */
export class DocumentHeldError extends Error {
  readonly name = "DocumentHeldError";
  readonly code = DOCUMENT_ERROR_CODES.IN_USE;
  constructor(readonly use: DocumentUse, readonly invoiceId: string | null = null) {
    super("This document supports something in the books and cannot be deleted.");
  }
}

export interface RemoveDocumentDependencies {
  tenancyRepository: OnboardingRepository;
  documentRepository: DocumentRepository;
  invoices: InvoiceRepository;
  jobs: JobRepository;
  money: MoneyRepository;
  bank: Pick<BankRepository, "listStatementPeriods" | "listLoans">;
  readings: StatementReadingRepository;
  ledger: Pick<LedgerStore, "listEntries">;
  filings: Pick<FilingRepository, "listDistributions" | "listPackOutlines">;
  obligations: Pick<ProfileRepository, "listPeriods">;
  yearEnd: Pick<YearEndRepository, "listAnswers">;
  workerQueue: Pick<WorkerQueue, "cancel">;
  transaction?: <T>(operation: (tenancyRepository: OnboardingRepository) => Promise<T>) => Promise<T>;
}

/** An invoice that was ever approved keeps its paper, voided or not: its entries and their reversal point at it. */
async function refuseIfInvoiceApproved(documentId: string, invoices: InvoiceRepository) {
  const invoice = await invoices.findByDocumentId(documentId as DocumentId);
  if (invoice?.reviewState === "approved") throw new DocumentHeldError("invoice", invoice.id);
  return invoice;
}

/** Everything else that can point at a paper. One whose approval was undone leaves only entries that cancel each other. */
async function refuseIfHeld(document: Document, deps: RemoveDocumentDependencies, tenancy: OnboardingRepository): Promise<void> {
  const { businessId, id } = document;
  const held = (use: DocumentUse): never => { throw new DocumentHeldError(use); };
  await refuseIfInvoiceApproved(id, deps.invoices);
  const reading = document.checksum ? await deps.readings.findLiveByHash(businessId, document.checksum) : null;
  if (reading?.status === "confirming" || reading?.status === "confirmed" || (await deps.bank.listStatementPeriods(businessId)).some((period) => period.documentId === id)) held("statement");
  if ((await deps.bank.listLoans(businessId)).some((loan) => loan.documentId === id)) held("loan");
  if ((await deps.obligations.listPeriods(businessId, { from: "0001-01-01", to: "9999-12-31" })).some((period) => period.filedDocumentId === id || period.paidDocumentId === id)) held("filing");
  // The opening position's evidence and the papers a return asks for are kept inside the year's answers.
  for (const year of await deps.money.listYears(businessId)) {
    if ((await deps.yearEnd.listAnswers(businessId, year.id)).some((answer) => JSON.stringify(answer.answer ?? null).includes(id))) held("year_end");
  }
  // One the owner took back to correct had been in the books: its entries, and the ones that cancel them, still point at the paper.
  const reopened = await deps.invoices.findByDocumentId(id as DocumentId);
  if (reopened && (await tenancy.listAuditEvents(businessId)).some((event) => event.type === "invoice_reopened" && event.entityId === reopened.id)) held("ledger");
  if (liveEntries(await deps.ledger.listEntries(businessId, {})).some((entry) => entry.documentId === id)) held("ledger");
}

/**
 * «Borrar este papel»: a paper uploaded by mistake leaves every list and nobody can open it again, with what was read on it.
 * Its reading is stopped, and a result that comes late finds no paper to write on. The stored file stays where it is until its
 * ten years are over (CTL-4, terms of use §5): nothing in the app removes a document before.
 */
export async function removeDocument(documentId: string, actor: OnboardingActor, deps: RemoveDocumentDependencies): Promise<void> {
  const { tenancyRepository, documentRepository, invoices, money, readings } = deps;
  const document = typeof documentId === "string" ? await documentRepository.findById(documentId) : null;
  if (!document) throw new DocumentError(DOCUMENT_ERROR_CODES.DOCUMENT_NOT_FOUND);
  const { businessId } = document;
  const actorId = await resolveOnboardingActor(tenancyRepository, actor);
  try {
    requireCapability(await createTenantContext(tenancyRepository).requireBusinessAccess(actorId, businessId), "edit_finance");
    await requireBusinessOperational(tenancyRepository, businessId);
  } catch (error) {
    throw mapBoundaryError(error);
  }
  // Asked outside the transaction: these two are read on their own connection.
  if ((await deps.filings.listDistributions(businessId)).some((distribution) => distribution.voucherDocumentId === documentId)) throw new DocumentHeldError("distribution");
  if ((await deps.filings.listPackOutlines(businessId)).some((pack) => pack.status !== "invalid" && pack.evidenceIds.includes(documentId))) throw new DocumentHeldError("filing");

  let readingId: string | null = null;
  // The PostgreSQL tenancy transaction only passes through the error types it knows.
  let refusal: unknown;
  const take = async (tenancy: OnboardingRepository): Promise<void> => {
    await refuseIfHeld(document, deps, tenancy);
    if (!(await documentRepository.remove(documentId))) return;
    const at = new Date().toISOString();
    // Looked at again now that the paper is held: a reading may have written its invoice, or somebody approved it, just before.
    const invoice = await refuseIfInvoiceApproved(documentId, invoices);
    if (invoice && !invoice.voidedAt) await invoices.updateIfUnchanged({ ...invoice, voidedAt: at, updatedAt: at }, invoice.reviewState, invoice.updatedAt);
    const reading = document.checksum ? await readings.findLiveByHash(businessId, document.checksum) : null;
    if (reading) {
      const discarded = reading.status === "reading" || reading.status === "ready"
        ? await readings.update({ ...reading, status: "discarded", updatedAt: new Date(Math.max(Date.now(), Date.parse(reading.updatedAt) + 1)).toISOString() }, reading) : null;
      // It is being confirmed at this very moment: its lines go into the bank.
      if (!discarded) throw new DocumentHeldError("statement");
      readingId = reading.id;
    }
    const job = await deps.jobs.findByDocumentId(documentId as DocumentId);
    if (job && (job.status === "queued" || job.status === "processing")) await deps.jobs.update({ ...job, status: "failed", errorSummary: "reader:cancelled", updatedAt: at });
    await tenancy.appendAuditEvent({ businessId, actorId, type: "document_removed", entityId: documentId, metadata: {} });
  };
  const told = (tenancy: OnboardingRepository) => take(tenancy).catch((error: unknown) => { refusal = error; throw error; });
  try {
    await money.transaction(async () => {
      // One at a time with the approvals and the statement imports.
      await money.lockYears(businessId);
      if (deps.transaction) return deps.transaction(told);
      return invoices.transaction(() => tenancyRepository.transaction(told));
    });
  } catch (error) {
    throw refusal ?? error;
  }
  // The reader is told last: if this is lost, its answer still finds no paper.
  await deps.workerQueue.cancel("invoice_read", documentId).catch(() => undefined);
  if (readingId) await deps.workerQueue.cancel("statement_read", readingId).catch(() => undefined);
}
