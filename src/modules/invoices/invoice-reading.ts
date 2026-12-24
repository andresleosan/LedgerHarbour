import { OCR_TOTAL_BUDGET_MS } from "../worker/contract";
import { workerCanPrepare } from "../worker/input";
import { WorkerJobConflictError, type WorkerJob, type WorkerJobOutcome, type WorkerQueue } from "../worker/queue";
import type { InvoiceReading, LineProposalOutput } from "../worker/contract";
import type { Document, DocumentRepository } from "../documents/document-service";
import type { StorageAdapter } from "../documents/storage-adapter";
import { MAX_RETRY_COUNT, type Job, type JobRepository } from "../jobs/job-service";
import { requireCapability } from "../permissions/authorize";
import { resolveOnboardingActor, type OnboardingActor, type OnboardingRepository } from "../tenancy/business-service";
import { BusinessLifecycleError, requireBusinessOperational } from "../tenancy/business-lifecycle-service";
import { createTenantContext } from "../tenancy/tenant-context";
import type { BusinessId, UserId } from "../tenancy/types";
import {
  approveReaderInvoice, codingCoversTotal, createInvoiceFromOcr, InvoiceError, requiredFieldsPresent, resolvePurchases, setDocumentState,
  type Invoice, type InvoiceDependencies, type InvoiceRepository,
} from "./invoice-service";
import { resolveDefaultMoneyRepository } from "../accounting/money-repository";
import { resolveDefaultLedgerStore } from "../ledger/memory-ledger-store";
import { resolveInvoiceCodingRepository, supplierKey } from "./invoice-coding-repository";
import { survivingContact } from "../purchases/repository";
import type { ProfileRepository } from "../profile/repository";
import type { WorkerStatementAi } from "../ai/worker-statement-ai";
import { parsePounds } from "../accounting/money";
import { categoryQuestion, keepProposedCategory, PURCHASE_GROUPS } from "./category-suggestion";
import { resolveDefaultHeadingRepository, type AccountHeading, type HeadingGroup } from "../accounting/heading-service";
import type { ChartReader } from "../ledger/contract";
import type { PurchasesRepository } from "../purchases/repository";
import type { RateLimiter } from "../security/rate-limit";
import { businessAutoAccepts } from "../worker/auto-accept";
import { AUTO_CLASSIFY_MAX_PENCE, AUTO_PROPOSAL_TTL_MS, autoInvoicePayload, autoInvoiceSubject, isAutoInvoice, type AutoInvoicePayload } from "../worker/auto-proposal";
import { IMAGE_FORMATS } from "./local-ocr-provider";
import type { DocumentId } from "./ocr-provider";
import { basicReaderAvailable } from "./tool-probe";
import { bankFor } from "../bank/payment-lines";
import { paymentMayBeFiled, possibleDuplicate, supplierKnown, unusualTotal } from "./reader-doubts";
import { isInPounds, isUnpaidInvoice, twoReadersAgree, valuesProven } from "./reader-paper";
import { readersLeftDoubt } from "./reader-choices";
import { pdfTextLayer } from "../documents/statement-detect";
import { readingShowsForeignCurrency, textShowsForeignCurrency, withoutCurrency } from "./printed-currency";
import { ocrResultFromReading } from "./reader-result";

/**
 * LH-082: an invoice read by the local reader without the owner's request waiting for it.
 *
 * With OCR_PROVIDER=worker and the reader on, «process» puts the paper in the reader's queue and answers at once; the
 * screen asks GET /api/documents/{id}/reading until the paper is ready or could not be read. The reader takes 1-3
 * minutes for a photo, far more than a request may wait. When the reader delivers, settleInvoiceReading writes the
 * invoice (worker/settle.ts); when it is off, expires or gives up, the paper is marked failed with a fixed reason, and the
 * owner tries again, fills it in by hand or uses the basic reader (Tesseract) if this machine has it.
 *
 * With any other OCR_PROVIDER nothing here runs: «process» reads as it always did.
 */

/**
 * How long a queued invoice may wait for the reader, all attempts included: a day unless configured, like a statement. The
 * reader's PC sleeps at night, and two models read each paper (40-90 s) one at a time, so a big batch takes over an hour.
 */
export const INVOICE_READ_TIMEOUT_DEFAULT_SECONDS = 24 * 60 * 60;
const TIMEOUT_MIN_SECONDS = 10;
const TIMEOUT_MAX_SECONDS = 7 * 24 * 60 * 60;

/** A reader heard within this time is only asleep or loading its model: papers wait for it instead of going to the basic reader, which gets more wrong. */
export const READER_EXPECTED_BACK_MS = 24 * 60 * 60 * 1000;

/** INVOICE_READ_TIMEOUT_SECONDS (10 s to 7 days), or the default; anything else falls back to the default. */
export function invoiceReadTimeoutMs(env: Readonly<Record<string, string | undefined>> = process.env): number {
  const raw = env.INVOICE_READ_TIMEOUT_SECONDS?.trim();
  const seconds = raw && /^\d+$/.test(raw) ? Number(raw) : Number.NaN;
  const valid = Number.isInteger(seconds) && seconds >= TIMEOUT_MIN_SECONDS && seconds <= TIMEOUT_MAX_SECONDS;
  return (valid ? seconds : INVOICE_READ_TIMEOUT_DEFAULT_SECONDS) * 1000;
}

/** Whether invoices go through the local reader at all. */
export function invoicesUseReader(env: Readonly<Record<string, string | undefined>> = process.env): boolean {
  return env.OCR_PROVIDER === "worker";
}

/** Why a paper could not be read, as a fixed code the screen translates. Never the paper's content. */
export const INVOICE_READING_FAILURES = [
  /** The reader was off, or did not finish before the time ran out. */
  "reader_offline",
  /** The reader tried three times and failed each time. */
  "attempts",
  /** The reader could not make out the text. */
  "unreadable",
  /** The owner stopped the reading. */
  "cancelled",
  /** The reader was off and this machine has no basic reader (Tesseract, Poppler, ImageMagick) for this paper. */
  "basic_reader_missing",
  /** The photo needs ImageMagick to reach the reader (not a JPEG, or a JPEG of more than 50 megapixels) and this machine has none. */
  "photo_needs_converter",
  /** The reading was lost on the way (the app stopped while reading). */
  "lost",
  /** Anything else. */
  "unavailable",
] as const;
export type InvoiceReadingFailure = (typeof INVOICE_READING_FAILURES)[number];

/** The reader's failure (a WorkerFailure or a queue code) as the screen's code. */
export function invoiceFailureOf(failure: string): InvoiceReadingFailure {
  if (failure === "worker_offline" || failure === "expired") return "reader_offline";
  if (failure === "attempts" || failure === "unreadable" || failure === "cancelled") return failure;
  return "unavailable";
}

const SUMMARY_PREFIX = "reader:";

/** The reason kept on the OCR job (its error summary holds only this code). */
export function failureFromSummary(summary: string | null | undefined): InvoiceReadingFailure | null {
  if (!summary?.startsWith(SUMMARY_PREFIX)) return null;
  const code = summary.slice(SUMMARY_PREFIX.length);
  return (INVOICE_READING_FAILURES as readonly string[]).includes(code) ? code as InvoiceReadingFailure : null;
}

/** Failures that read nothing, so they do not spend one of the paper's three readings. */
const FREE_FAILURES: readonly InvoiceReadingFailure[] = ["reader_offline", "basic_reader_missing", "photo_needs_converter", "cancelled"];

export interface InvoiceReadingDependencies {
  tenancyRepository: OnboardingRepository;
  documentRepository: DocumentRepository;
  invoices: InvoiceRepository;
  jobs: JobRepository;
  storage: StorageAdapter;
  workerQueue: WorkerQueue;
}

/**
 * Marks the paper failed with its reason, so the owner can try again or fill it in by hand. With `from`, only a paper
 * still in that state is failed, in one conditional step: false (and nothing changed) when something else moved it first.
 */
export async function failInvoiceReading(
  job: Job | null,
  documentId: string,
  failure: InvoiceReadingFailure,
  dependencies: Pick<InvoiceReadingDependencies, "documentRepository" | "jobs">,
  from?: Document["status"],
): Promise<boolean> {
  if (from) {
    if (!(await dependencies.documentRepository.setStatusIf(documentId, from, "failed"))) return false;
  } else {
    await setDocumentState(dependencies.documentRepository, documentId as DocumentId, "failed");
  }
  if (!job) return true;
  const retryCount = FREE_FAILURES.includes(failure) ? job.retryCount : Math.min(MAX_RETRY_COUNT, job.retryCount + 1);
  await dependencies.jobs.update({ ...job, status: "failed", retryCount, errorSummary: `${SUMMARY_PREFIX}${failure}`, updatedAt: new Date().toISOString() });
  return true;
}

async function bytesOf(storage: StorageAdapter, key: string): Promise<Uint8Array> {
  return new Uint8Array(await new Response(await storage.get(key)).arrayBuffer());
}

/**
 * Starts the reading of a paper whose OCR job was just queued. "queued": it waits for the reader now and the request can
 * answer. "now": read it in this request (the reader has been silent for a day, or the paper is not one the reader takes)
 * with the basic reader. "photo_needs_converter": the paper is already marked failed with that reason.
 */
export async function startInvoiceReading(
  job: Job,
  document: Document,
  dependencies: InvoiceReadingDependencies,
  options: { canPrepare?: typeof workerCanPrepare } = {},
): Promise<"queued" | "now" | "photo_needs_converter"> {
  if (!invoicesUseReader() || !(await dependencies.workerQueue.heardWithin(READER_EXPECTED_BACK_MS))) return "now";
  const mimeType = document.originalMimeType;
  if (mimeType !== "application/pdf" && !IMAGE_FORMATS.has(mimeType)) return "now";
  const bytes = mimeType === "application/pdf" ? new Uint8Array() : await bytesOf(dependencies.storage, document.privateObjectKey);
  if (!(await (options.canPrepare ?? workerCanPrepare)(bytes, mimeType))) {
    await failInvoiceReading(job, document.id, "photo_needs_converter", dependencies);
    return "photo_needs_converter";
  }
  const processing = await dependencies.jobs.claim(job.id);
  // Another request took it first; the paper is being read already.
  if (!processing) return "queued";
  await setDocumentState(dependencies.documentRepository, document.id as DocumentId, "processing");
  try {
    await dependencies.workerQueue.enqueue({ businessId: document.businessId, kind: "invoice_read", subjectId: document.id, ttlMs: invoiceReadTimeoutMs() });
  } catch (error) {
    // A job for this paper is already waiting: it is the same reading.
    if (error instanceof WorkerJobConflictError) return "queued";
    await failInvoiceReading(processing, document.id, "unavailable", dependencies);
    throw error;
  }
  return "queued";
}

/**
 * LH-082: what an invoice_read job's end does to its paper, before the queue closes the job (the queue lets only one end
 * of a job get here). A paper no longer being read (the owner stopped it, or it was read another way) is left as it is: a
 * late answer brings nothing back. Every change to the paper is conditional on its state, so the owner's «stop» and this
 * end cannot both win: the paper leaves "processing" once, to "failed" or to "needs_review" before its invoice is written,
 * and from then on it can no longer be stopped. A write that fails throws, so the job stays taken and the answer is not lost.
 */
/** What settling an invoice reading uses: the reading's stores, and for an automatic entry the approval's own (runtime ones when absent). */
export type InvoiceSettleDependencies = Omit<InvoiceReadingDependencies, "storage" | "workerQueue"> & Partial<Pick<InvoiceReadingDependencies, "storage">>
  & Pick<InvoiceDependencies, "transaction" | "codings" | "headings" | "money" | "ledger" | "bank" | "purchases" | "profileReader">
  & {
    /** LH-082: the profile facts that hold the business's auto-accept choice; without them every invoice waits for a person. */
    readerSettings?: Pick<ProfileRepository, "listFacts"> | null;
    /** The local reader, asked for the category of a new supplier's invoice; without it that invoice waits for a person. */
    classifier?: WorkerStatementAi | null;
    /** The books' accounts behind the categories (see ownerJudges in ../bank/auto-classify.ts). */
    chart?: Pick<ChartReader, "listAccounts" | "accountForHeading">;
    /** Caps the questions asked by themselves to enter an invoice, per business; the default is the imported lines' own. */
    autoLimiter?: RateLimiter;
  };

/** A paper read with no currency that shows one that is not pounds, in what the reader copied or in the PDF's own text. A photo has no text to look at. */
async function showsForeignCurrency(reading: InvoiceReading, document: Document, storage: StorageAdapter | undefined): Promise<boolean> {
  if (!withoutCurrency(reading)) return false;
  if (readingShowsForeignCurrency(reading)) return true;
  if (!storage || !reading.textLayer || document.originalMimeType !== "application/pdf") return false;
  try {
    return textShowsForeignCurrency(await pdfTextLayer(await bytesOf(storage, document.privateObjectKey)));
  } catch (error) {
    // Only the error's name, never the paper.
    console.warn("currency not looked for in the paper", (error as Error)?.name ?? "error");
    return false;
  }
}

export async function settleInvoiceReading(job: WorkerJob, outcome: WorkerJobOutcome, dependencies: InvoiceSettleDependencies): Promise<void> {
  if (job.kind !== "invoice_read") return;
  const documents = dependencies.documentRepository;
  const document = await documents.findById(job.subjectId);
  if (!document || document.businessId !== job.businessId || document.documentType !== undefined) return;
  if (await dependencies.invoices.findByDocumentId(document.id as DocumentId)) return;
  const ocrJob = await dependencies.jobs.findByDocumentId(document.id as DocumentId);
  // The app stopped after taking the paper and before writing its invoice: nothing else leaves it to review without one while its OCR job goes on.
  if (document.status === "needs_review" && ocrJob?.status === "processing") await documents.setStatusIf(document.id, "needs_review", "processing");
  else if (document.status !== "processing") return;
  if (!outcome.ok) {
    // Only the code, never the paper.
    console.warn("local reader gave no invoice reading", outcome.failure);
    await failInvoiceReading(ocrJob, document.id, invoiceFailureOf(outcome.failure), dependencies, "processing");
    return;
  }
  try {
    await requireBusinessOperational(dependencies.tenancyRepository, document.businessId);
  } catch (error) {
    if (!(error instanceof BusinessLifecycleError)) throw error;
    await failInvoiceReading(ocrJob, document.id, "unavailable", dependencies, "processing");
    return;
  }
  const reading = outcome.output as InvoiceReading;
  const foreignCurrency = await showsForeignCurrency(reading, document, dependencies.storage);
  // Taken from the owner's hands before anything is written: when the owner stopped it first, this finds it moved.
  if (!(await documents.setStatusIf(document.id, "processing", "needs_review"))) return;
  // Said on the review only in a business that lets readings in by themselves: a photo no second reading confirmed, or one a reader did not finish.
  const unproven = ((reading.checks !== undefined && !valuesProven(reading)) || reading.crossCheck?.complete === false) && await businessAutoAccepts(document.businessId, dependencies.readerSettings);
  let invoiceState: "approved" | "needs_review";
  let invoice: Invoice;
  try {
    // The queue has checked the output against the contract.
    invoice = await createInvoiceFromOcr(document.businessId, document.id as DocumentId, { ...ocrResultFromReading(reading), ...(unproven ? { unproven } : {}), ...(foreignCurrency ? { foreignCurrency } : {}) }, invoiceDependenciesOf(dependencies));
    invoiceState = invoice.reviewState === "approved" ? "approved" : "needs_review";
  } catch (error) {
    // A reading the invoice rules refuse will be refused the same way next time.
    if (error instanceof InvoiceError) {
      await failInvoiceReading(ocrJob, document.id, "unavailable", dependencies, "needs_review");
      return;
    }
    // Given back as it was, so the job can be settled again.
    await documents.setStatusIf(document.id, "needs_review", "processing").catch(() => null);
    throw error;
  }
  if (invoiceState === "approved") await documents.setStatusIf(document.id, "needs_review", "approved");
  if (ocrJob) await dependencies.jobs.update({ ...ocrJob, status: "completed", errorSummary: null, updatedAt: new Date().toISOString() });
  if (invoiceState === "needs_review" && !(await autoApproveReaderInvoice(invoice, reading, document.uploaderId, dependencies))) {
    await proposeInvoiceCategory(invoice, reading, document.uploaderId, dependencies);
  }
}

function invoiceDependenciesOf(dependencies: InvoiceSettleDependencies): InvoiceDependencies {
  const { tenancyRepository, documentRepository, invoices, transaction, codings, headings, money, ledger, bank, purchases, profileReader } = dependencies;
  const given = { transaction, codings, headings, money, ledger, bank, purchases, profileReader };
  return { tenancyRepository, documentRepository, invoices, ...Object.fromEntries(Object.entries(given).filter(([, value]) => value !== undefined)) };
}

/** The reader's checks on the paper: the sums, and the values proven (see valuesProven). Absent means not verified. */
export function readerChecksPassed(reading: InvoiceReading): boolean {
  return reading.checks?.sums === true && valuesProven(reading);
}

/**
 * Why the reader may not enter this invoice by itself, as a code; null when it has no doubt left (AUT-4). Every check a
 * person's approval makes runs again inside the approval: these are the doubts only a person can settle. Only reads, so it
 * can also be asked inside the approval's transaction.
 */
async function autoApprovalBlock(invoice: Invoice, reading: InvoiceReading, dependencies: InvoiceSettleDependencies, input: InvoiceDependencies, supplier: "known" | "new" | "new_uncoded" = "known"): Promise<string | null> {
  // It would go in as an unpaid invoice, so the reader must have seen exactly that: an older reader, which does not say, waits.
  if (!isUnpaidInvoice(reading.paper)) return "paper_not_unpaid_invoice";
  if (!isInPounds(invoice.currencyReference) || invoice.readerCurrency) return "not_in_pounds";
  if (reading.warnings.length > 0 || (invoice.readerWarnings?.length ?? 0) > 0) return "reader_warning";
  if (readersLeftDoubt(reading.crossCheck) || readersLeftDoubt(invoice.readerCrossCheck)) return "readers_differ";
  if (!readerChecksPassed(reading)) return "checks_not_run";
  if (!requiredFieldsPresent(invoice)) return "field_missing";
  const { purchases, codings: runtimeCodings } = await resolvePurchases(input);
  const contact = purchases && invoice.contactId ? await survivingContact(purchases, invoice.businessId, invoice.contactId) : null;
  if (supplier === "known" ? !supplierKnown(contact) : !newSupplierMayEnter(invoice, reading) || contact?.defaultHeadingId) return "supplier_unknown";
  const codings = input.codings ?? runtimeCodings ?? resolveInvoiceCodingRepository(dependencies.invoices);
  if (supplier !== "new_uncoded" && !codingCoversTotal(await codings.list(invoice.businessId, invoice.id), invoice.total)) return "coding_missing";
  const money = input.money ?? resolveDefaultMoneyRepository();
  const years = await money.listYears(invoice.businessId);
  if (!years.some((year) => year.status === "open" && year.startDate <= invoice.invoiceDate! && invoice.invoiceDate! <= year.endDate)) return "outside_open_year";
  // An approval that moves no money does not ask the period, and the ledger would only refuse the invoice afterwards.
  if (await (input.ledger ?? resolveDefaultLedgerStore()).isLocked(invoice.businessId, invoice.invoiceDate!)) return "period_locked";
  if (await possibleDuplicate(invoice, dependencies.invoices)) return "possible_duplicate";
  if (supplier === "known" && await unusualTotal(invoice, dependencies.invoices)) return "unusual_total";
  if (await paymentMayBeFiled(invoice, money, await bankFor(money, input.bank))) return "payment_may_be_filed";
  return null;
}

/**
 * A supplier the business never filed has nobody's word on it, so its invoice needs more than a known one's: two whole
 * readings by different models that agree on everything, and a small total.
 */
function newSupplierMayEnter(invoice: Invoice, reading: InvoiceReading): boolean {
  if (!twoReadersAgree(reading.crossCheck) || !invoice.total) return false;
  const pence = parsePounds(invoice.total);
  return pence > 0 && pence <= AUTO_CLASSIFY_MAX_PENCE;
}

const COST_GROUPS: readonly HeadingGroup[] = ["expenses", "cost_of_sales"];

/**
 * The invoice of a new supplier with no doubt left but its category: the reader is asked for it as for a bank line, and
 * settleInvoiceCategory enters the invoice when the answer is sure. Returns whether it was asked.
 */
async function askInvoiceCategory(invoice: Invoice, reading: InvoiceReading, uploaderId: UserId, dependencies: InvoiceSettleDependencies, input: InvoiceDependencies, onlyPropose = false): Promise<boolean> {
  const { classifier } = dependencies;
  if (!classifier) return false;
  const headings = await (input.headings ?? resolveDefaultHeadingRepository()).listByBusinessId(invoice.businessId);
  // The owner sees a proposal before it counts, so it may also be an asset.
  const question = categoryQuestion(invoice, reading.lines, headings, onlyPropose ? PURCHASE_GROUPS : COST_GROUPS, "es");
  if (!question) return false;
  const asked = await classifier.inputFor(question.request, { businessId: invoice.businessId });
  const { createAutoClassifyRateLimiter, createInvoiceCategoryRateLimiter } = await import("../security/rate-limit");
  const limiter = onlyPropose ? createInvoiceCategoryRateLimiter() : dependencies.autoLimiter ?? createAutoClassifyRateLimiter();
  if (!(await limiter.limit(invoice.businessId)).success) return false;
  const payload: AutoInvoicePayload = { input: asked, invoice: {
    invoiceId: invoice.id, actorId: uploaderId, updatedAt: invoice.updatedAt, reading, categories: question.categories, ...(onlyPropose ? { onlyPropose } : {}),
  } };
  await classifier.queue.enqueue({ businessId: invoice.businessId, kind: "line_proposal", subjectId: autoInvoiceSubject(invoice.id), payload, ttlMs: AUTO_PROPOSAL_TTL_MS });
  return true;
}

/**
 * An invoice that waits for the owner gets its category ready before they open it: the one its supplier is known by, or the
 * reader's, asked last in the queue so it never delays a paper. The invoice is already safe: never throws.
 */
async function proposeInvoiceCategory(invoice: Invoice, reading: InvoiceReading, uploaderId: UserId, dependencies: InvoiceSettleDependencies): Promise<void> {
  try {
    if (reading.paper?.kind === "other") return;
    const input = invoiceDependenciesOf(dependencies);
    const { purchases, codings: runtimeCodings } = await resolvePurchases(input);
    const codings = input.codings ?? runtimeCodings ?? resolveInvoiceCodingRepository(dependencies.invoices);
    if ((await codings.list(invoice.businessId, invoice.id)).length > 0) return;
    const supplier = supplierKey(invoice.supplier);
    if (supplier && await codings.findSupplierHeading(invoice.businessId, supplier, invoice.id)) return;
    const contact = purchases && invoice.contactId ? await survivingContact(purchases, invoice.businessId, invoice.contactId) : null;
    if (contact?.defaultHeadingId) return await keepProposedCategory(invoice.businessId, invoice.id, contact.defaultHeadingId, dependencies.invoices);
    // Already asked, to enter it by itself.
    if (!dependencies.classifier || await dependencies.classifier.queue.activeFor("line_proposal", autoInvoiceSubject(invoice.id))) return;
    await askInvoiceCategory(invoice, reading, uploaderId, dependencies, input, true);
  } catch (error) {
    leftForOwner(error);
  }
}

/** Only the code of what went wrong, never the paper. */
function leftForOwner(error: unknown): void {
  const coded = error as { code?: unknown; name?: unknown } | null;
  console.warn("invoice reading left for the owner", typeof coded?.code === "string" ? coded.code : typeof coded?.name === "string" ? coded.name : "error");
}

/**
 * The reader's category for an invoice arrived. A new supplier's invoice with no other doubt enters with it when the reader
 * is sure; any other keeps it as its proposed category and waits for the person. The supplier learns nothing from it: until
 * a person files one, the next invoice is a new supplier's too. Never throws.
 */
export async function settleInvoiceCategory(job: WorkerJob, outcome: WorkerJobOutcome, dependencies: InvoiceSettleDependencies): Promise<void> {
  try {
    const payload = isAutoInvoice(job) && outcome.ok ? autoInvoicePayload(job.payload) : null;
    if (!payload || !outcome.ok) return;
    const { invoiceId, categories, onlyPropose } = payload.invoice;
    const output = outcome.output as LineProposalOutput;
    const headingId = Object.hasOwn(categories, output.optionId) ? categories[output.optionId] : null;
    const businessId = job.businessId as BusinessId;
    const heading = headingId ? await (dependencies.headings ?? resolveDefaultHeadingRepository()).findById(headingId, businessId) : null;
    if (!heading || !heading.isActive || heading.blockedReason !== null || !PURCHASE_GROUPS.includes(heading.group)) return;
    try {
      if (!onlyPropose && await enterWithCategory(businessId, payload.invoice, heading, output, dependencies)) return;
    } catch (error) {
      leftForOwner(error);
    }
    await keepProposedCategory(businessId, invoiceId, heading.id, dependencies.invoices);
  } catch (error) {
    leftForOwner(error);
  }
}

/** Enters the invoice with the reader's category while every doubt of an automatic entry is still clear; false when it stays to review. */
async function enterWithCategory(businessId: BusinessId, about: AutoInvoicePayload["invoice"], heading: AccountHeading, output: LineProposalOutput, dependencies: InvoiceSettleDependencies): Promise<boolean> {
  const { invoiceId, actorId, updatedAt, reading } = about;
  if (!COST_GROUPS.includes(heading.group) || !(await businessAutoAccepts(businessId, dependencies.readerSettings))) return false;
  // Loaded here: the bank's rules bring the registry with them.
  const { ownerJudges, sure } = await import("../bank/auto-classify");
  const input = invoiceDependenciesOf(dependencies);
  if (!sure(output) || await ownerJudges(businessId, heading.id, dependencies)) return false;
  const { purchases, profileReader, codings: runtimeCodings } = await resolvePurchases(input);
  const codings = input.codings ?? runtimeCodings ?? resolveInvoiceCodingRepository(dependencies.invoices);
  /** Writes the coding only while the invoice is still the one that was asked about and waits. */
  const code = (lines: Parameters<typeof codings.replace>[2]) => dependencies.invoices.transaction(async () => {
    const latest = await dependencies.invoices.findById(invoiceId as Invoice["id"]);
    if (!latest || latest.businessId !== businessId || latest.updatedAt !== updatedAt || latest.reviewState === "approved" || latest.voidedAt) return null;
    await codings.replace(businessId, latest.id, lines, new Date().toISOString());
    return latest;
  });
  const waiting = await dependencies.invoices.findById(invoiceId as Invoice["id"]);
  if (!waiting?.total || waiting.businessId !== businessId || (await codings.list(businessId, waiting.id)).length > 0) return false;
  if (await autoApprovalBlock(waiting, reading, dependencies, input, "new_uncoded")) return false;
  const invoice = await code([{ headingId: heading.id, amount: waiting.total }]);
  if (!invoice) return false;
  const teachesNothing = purchases ? Object.create(purchases, { updateContact: { value: async (contact: unknown) => contact } }) as PurchasesRepository : purchases;
  try {
    await approveReaderInvoice(invoice.id, actorId as UserId, { ...input, codings, profileReader, ...(teachesNothing ? { purchases: teachesNothing } : {}) }, async (latest) =>
      latest.updatedAt === updatedAt && (await businessAutoAccepts(businessId, dependencies.readerSettings)) && (await autoApprovalBlock(latest, reading, dependencies, input, "new")) === null);
  } catch (error) {
    await code([]);
    throw error;
  }
  return true;
}

/**
 * LH-082 (AUT-4): an invoice just read enters the books by itself when the business has auto-accept on and the reading
 * has no doubt left; otherwise, or when the approval refuses it (GST evidence, lines that do not add up…), it waits for
 * the person exactly as before. The doubts are asked twice: before, and inside the approval's transaction, where a person
 * may have changed the invoice, the supplier or the setting, or the same invoice may have come in. It never fails the
 * reader's job: the invoice is already safely written.
 */
async function autoApproveReaderInvoice(invoice: Invoice, reading: InvoiceReading, uploaderId: UserId, dependencies: InvoiceSettleDependencies): Promise<boolean> {
  try {
    const input = invoiceDependenciesOf(dependencies);
    const allowed = () => businessAutoAccepts(invoice.businessId, dependencies.readerSettings);
    if (!(await allowed())) return false;
    const block = await autoApprovalBlock(invoice, reading, dependencies, input);
    if (block === "supplier_unknown" && (await autoApprovalBlock(invoice, reading, dependencies, input, "new_uncoded")) === null) {
      await askInvoiceCategory(invoice, reading, uploaderId, dependencies, input);
      return false;
    }
    if (block) {
      // Only the code, never the paper.
      console.info("invoice reading left for the owner", block);
      return false;
    }
    await approveReaderInvoice(invoice.id, uploaderId, input, async (latest) =>
      latest.updatedAt === invoice.updatedAt && (await allowed()) && (await autoApprovalBlock(latest, reading, dependencies, input)) === null);
    return true;
  } catch (error) {
    leftForOwner(error);
    return false;
  }
}

/** Where the reading of one paper stands, for the screens that wait on it. */
export interface InvoiceReadingView {
  /**
   * "queued" / "reading": waiting for, or being read by, the local reader. "basic": being read by the basic reader in
   * another request. "ready": the invoice exists. "failed": not read (see `failure`). "idle": never sent to be read.
   */
  state: "queued" | "reading" | "basic" | "ready" | "failed" | "idle";
  readerOnline: boolean;
  invoiceId: string | null;
  failure: InvoiceReadingFailure | null;
  /** Whether trying again can still read it (three readings at most). */
  canRetry: boolean;
  /** Whether this machine has the basic reader for this paper, so the owner can be offered it. */
  basicReader: boolean;
  /** When a queued paper stops waiting. */
  expiresAt: string | null;
  /** How many of the reader's jobs go before a queued paper (any business's: only the number); null otherwise. */
  ahead: number | null;
  /** LH-082 (AUT-4): "ready" and entered by the reader by itself (the business's auto-accept), so nothing waits for the owner. */
  autoApproved: boolean;
}

export const INVOICE_READING_ERROR_CODES = {
  DOCUMENT_NOT_FOUND: "DOCUMENT_NOT_FOUND",
  BUSINESS_ACCESS_DENIED: "BUSINESS_ACCESS_DENIED",
  /** Only a paper waiting for, or being read by, the local reader can be stopped. */
  READING_NOT_CANCELLABLE: "READING_NOT_CANCELLABLE",
} as const;
export type InvoiceReadingErrorCode = (typeof INVOICE_READING_ERROR_CODES)[keyof typeof INVOICE_READING_ERROR_CODES];

export class InvoiceReadingError extends Error {
  readonly name = "InvoiceReadingError";
  constructor(readonly code: InvoiceReadingErrorCode) {
    super(code);
  }
}

async function authorizedDocument(documentId: string, actor: OnboardingActor, capability: "read_finance" | "edit_finance", dependencies: Pick<InvoiceReadingDependencies, "tenancyRepository" | "documentRepository">): Promise<Document> {
  const document = typeof documentId === "string" && documentId.trim() ? await dependencies.documentRepository.findById(documentId) : null;
  // Another business's paper and a missing one answer the same.
  if (!document || document.documentType !== undefined) throw new InvoiceReadingError(INVOICE_READING_ERROR_CODES.DOCUMENT_NOT_FOUND);
  try {
    const actorId = await resolveOnboardingActor(dependencies.tenancyRepository, actor);
    const membership = await createTenantContext(dependencies.tenancyRepository).getMembership(actorId, document.businessId as BusinessId);
    if (!membership) throw new InvoiceReadingError(INVOICE_READING_ERROR_CODES.DOCUMENT_NOT_FOUND);
    requireCapability(membership, capability);
    await requireBusinessOperational(dependencies.tenancyRepository, document.businessId);
  } catch (error) {
    if (error instanceof InvoiceReadingError) throw error;
    throw new InvoiceReadingError(INVOICE_READING_ERROR_CODES.BUSINESS_ACCESS_DENIED);
  }
  return document;
}

/** A paper "processing" with no reader job and an OCR job untouched for this long was dropped on the way. */
const LOST_AFTER_MS = OCR_TOTAL_BUDGET_MS + 60_000;

/** What tells where one paper's reading stands. */
interface ReadingFacts {
  readerOnline: boolean;
  invoice: Invoice | null;
  active: WorkerJob | null;
  ahead: number;
  job: Job | null;
  basicReader: (mimeType: string) => Promise<boolean>;
}

/** The view these facts give, or "lost" when nobody is reading the paper any more. */
async function viewFrom(document: Document, { readerOnline, invoice, active, ahead, job, basicReader }: ReadingFacts): Promise<InvoiceReadingView | "lost"> {
  const base = { readerOnline, invoiceId: null, failure: null, canRetry: false, basicReader: false, expiresAt: null, ahead: null, autoApproved: false };
  if (invoice) return { ...base, state: "ready", invoiceId: invoice.id, autoApproved: invoice.approvedBy === "reader" && invoice.reviewState === "approved" };
  if (active?.status === "claimed") return { ...base, state: "reading", expiresAt: active.expiresAt };
  // With the reader away, the owner may take the paper out of its queue and have it read now by the basic reader.
  if (active) return { ...base, state: "queued", expiresAt: active.expiresAt, ahead, basicReader: !readerOnline && await basicReader(document.originalMimeType) };
  // To review with no invoice and its OCR job still going: the app stopped just before writing the invoice.
  if (document.status === "processing" || (document.status === "needs_review" && job?.status === "processing")) {
    return !job || job.status !== "processing" || Date.now() - Date.parse(job.updatedAt) < LOST_AFTER_MS ? { ...base, state: "basic" } : "lost";
  }
  if (document.status !== "failed") return { ...base, state: "idle", canRetry: true, basicReader: await basicReader(document.originalMimeType) };
  const canRetry = (job?.retryCount ?? 0) < MAX_RETRY_COUNT;
  return { ...base, state: "failed", failure: failureFromSummary(job?.errorSummary) ?? "unavailable", canRetry, basicReader: canRetry && await basicReader(document.originalMimeType) };
}

async function viewOf(document: Document, dependencies: InvoiceReadingDependencies, probe: typeof basicReaderAvailable): Promise<InvoiceReadingView> {
  const queue = dependencies.workerQueue;
  const documentId = document.id as DocumentId;
  const [readerOnline, invoice, active] = await Promise.all([
    invoicesUseReader() && queue.online(),
    dependencies.invoices.findByDocumentId(documentId),
    invoicesUseReader() ? queue.activeFor("invoice_read", document.id) : null,
  ]);
  const facts = { readerOnline, invoice, active, ahead: active && !invoice ? await queue.aheadOf(active) : 0, basicReader: (mimeType: string) => probe(mimeType) };
  const job = await dependencies.jobs.findByDocumentId(documentId);
  const view = await viewFrom(document, { ...facts, job });
  if (view !== "lost") return view;
  await failInvoiceReading(job, document.id, "lost", dependencies, document.status);
  const failed = await viewFrom({ ...document, status: "failed" }, { ...facts, job: await dependencies.jobs.findByDocumentId(documentId) });
  return failed as InvoiceReadingView;
}

/** The most papers one question may follow. */
export const MAX_READINGS_ASKED = 100;
/** When to ask again: soon while a paper is being read, later while they only wait their turn. */
const POLL_READING_MS = 3 * 1000;
const POLL_QUEUED_MS = 10 * 1000;

export interface InvoiceReadings {
  readings: (InvoiceReadingView & { documentId: string })[];
  /** Not this business's, gone, or no longer a purchase: there is nothing to follow. */
  missing: string[];
  /** When to ask again; null when none of them waits any more. */
  pollAfterMs: number | null;
}

/** Where the readings of several papers of one business stand, with the same few questions to the database for one or a hundred. */
export async function listInvoiceReadings(businessId: BusinessId, documentIds: readonly string[], actor: OnboardingActor, dependencies: InvoiceReadingDependencies, probe: typeof basicReaderAvailable = basicReaderAvailable): Promise<InvoiceReadings> {
  try {
    const actorId = await resolveOnboardingActor(dependencies.tenancyRepository, actor);
    requireCapability((await createTenantContext(dependencies.tenancyRepository).getMembership(actorId, businessId))!, "read_finance");
    await requireBusinessOperational(dependencies.tenancyRepository, businessId);
  } catch {
    throw new InvoiceReadingError(INVOICE_READING_ERROR_CODES.BUSINESS_ACCESS_DENIED);
  }
  const queue = dependencies.workerQueue;
  const useReader = invoicesUseReader();
  if (useReader) await queue.sweepNowAndThen();
  const ids = [...new Set(documentIds)];
  const papers = new Map((await dependencies.documentRepository.listByIds(businessId, ids)).filter((document) => document.documentType === undefined).map((document) => [document.id, document]));
  const found = [...papers.keys()];
  const [readerOnline, invoices, jobs, active] = await Promise.all([
    useReader && queue.online(),
    dependencies.invoices.listByDocumentIds(businessId, found),
    dependencies.jobs.listByDocumentIds(businessId, found),
    useReader ? queue.activeJobs("invoice_read", businessId) : [],
  ]);
  const invoiceOf = new Map(invoices.map((invoice) => [invoice.documentId as string, invoice]));
  const jobOf = new Map(jobs.map((job) => [job.documentId as string, job]));
  const activeOf = new Map(active.map((job) => [job.subjectId, job]));
  const ahead = await queue.aheadOfAll(active.filter((job) => papers.has(job.subjectId)));
  const probes = new Map<string, Promise<boolean>>();
  const basicReader = (mimeType: string) => {
    if (!probes.has(mimeType)) probes.set(mimeType, probe(mimeType));
    return probes.get(mimeType)!;
  };
  const readings: InvoiceReadings["readings"] = [];
  for (const id of ids) {
    const document = papers.get(id);
    if (!document) continue;
    const waiting = activeOf.get(id) ?? null;
    const view = await viewFrom(document, { readerOnline, invoice: invoiceOf.get(id) ?? null, active: waiting, ahead: waiting ? ahead.get(waiting.id) ?? 0 : 0, job: jobOf.get(id) ?? null, basicReader });
    readings.push({ documentId: id, ...(view === "lost" ? await viewOf(document, dependencies, probe) : view) });
  }
  const states = new Set(readings.map((reading) => reading.state));
  const pollAfterMs = states.has("reading") || states.has("basic") ? POLL_READING_MS : states.has("queued") ? POLL_QUEUED_MS : null;
  return { readings, missing: ids.filter((id) => !papers.has(id)), pollAfterMs };
}

/** Where the reading of a paper stands. Ends first the reader's jobs whose time ran out, which may settle this one. */
export async function getInvoiceReading(documentId: string, actor: OnboardingActor, dependencies: InvoiceReadingDependencies, probe: typeof basicReaderAvailable = basicReaderAvailable): Promise<InvoiceReadingView> {
  const document = await authorizedDocument(documentId, actor, "read_finance", dependencies);
  if (invoicesUseReader()) await dependencies.workerQueue.sweepNowAndThen();
  return viewOf((await dependencies.documentRepository.findById(document.id)) ?? document, dependencies, probe);
}

/**
 * The owner stops a paper waiting for, or being read by, the local reader. The paper is marked failed first, in one
 * conditional step from "processing", so an answer the reader delivers afterwards finds it no longer being read and brings
 * nothing back; then its job is cancelled. When the answer got there first (the paper already left "processing"), the
 * paper is no longer the owner's to stop.
 */
export async function cancelInvoiceReading(documentId: string, actor: OnboardingActor, dependencies: InvoiceReadingDependencies, probe: typeof basicReaderAvailable = basicReaderAvailable): Promise<InvoiceReadingView> {
  const document = await authorizedDocument(documentId, actor, "edit_finance", dependencies);
  const active = invoicesUseReader() ? await dependencies.workerQueue.activeFor("invoice_read", document.id) : null;
  if (!active || document.status !== "processing") throw new InvoiceReadingError(INVOICE_READING_ERROR_CODES.READING_NOT_CANCELLABLE);
  const job = await dependencies.jobs.findByDocumentId(document.id as DocumentId);
  if (!(await failInvoiceReading(job, document.id, "cancelled", dependencies, "processing"))) {
    throw new InvoiceReadingError(INVOICE_READING_ERROR_CODES.READING_NOT_CANCELLABLE);
  }
  await dependencies.workerQueue.cancel("invoice_read", document.id);
  return viewOf((await dependencies.documentRepository.findById(document.id)) ?? document, dependencies, probe);
}
