import { randomUUID } from "node:crypto";
import type { CrossCheck, InvoicePaper, InvoiceWarning } from "../worker/contract";
import { AUTO_ACCEPT_AUDIT } from "../worker/auto-accept";

import {
  defaultOnboardingRepository,
  resolveOnboardingActor,
  type OnboardingActor,
  type OnboardingRepository,
} from "../tenancy/business-service";
import { BusinessLifecycleError, LIFECYCLE_ERROR_CODES, requireBusinessOperational } from "../tenancy/business-lifecycle-service";
import { AuthorizationError, requireCapability } from "../permissions/authorize";
import { createTenantContext } from "../tenancy/tenant-context";
import type { BusinessId, UserId } from "../tenancy/types";
import {
  INVOICE_PARSER_ERROR_CODES,
  type InvoiceDraft,
  parseInvoice,
} from "./invoice-parser";
import type { DocumentId, InvoiceId, OcrResult } from "./ocr-provider";
import { isInvoiceField, readingChoiceAudit, type ReadingChoiceAudit } from "./reader-choices";
export type { InvoiceId } from "./ocr-provider";
import type { Document, DocumentRepository } from "../documents/document-service";
import { createDocumentRepository } from "../documents/document-service";
import type { StorageAdapter } from "../documents/storage-adapter";
import { createStorageAdapter } from "../documents/storage-factory";
import { resolveDefaultHeadingRepository, type HeadingRepository } from "../accounting/heading-service";
import { formatPence, parsePounds, sumPence } from "../accounting/money";
import { MONEY_ERROR_CODES, MoneyError, resolveDefaultMoneyRepository, type MoneyErrorCode, type MoneyRepository, type Movement } from "../accounting/money-repository";
import { replaceInvoiceMovements, restoreAnsweredLines, type MovementWriteContext } from "../accounting/money-service";
import { addDays } from "../bank/context";
import { PAID_EARLY_DAYS, PAID_LATE_DAYS, namesContact } from "../bank/open-item-doubt";
import { PAYMENT_MATCH_DAYS, addingUpTo, bankFor, matchInvoicePayment, paymentLines } from "../bank/payment-lines";
import type { BankRepository } from "../bank/repository";
import { LedgerError, type LedgerStore } from "../ledger/contract";
import { resolveDefaultLedgerStore } from "../ledger/memory-ledger-store";
import { emit } from "../registry/contract";
import { resolveInvoiceCodingRepository, supplierKey, type InvoiceCodingLine, type InvoiceCodingRepository } from "./invoice-coding-repository";
import { invoiceNarrative, shareDebit } from "./payment-shares";
import type { GstTreatment } from "../gst/contract";
import { createDefaultProfileReader, type ProfileReader } from "../profile/contract";
import { isInPounds } from "./reader-paper";
import { settleLines } from "../purchases/lines";
import { codingsFromLines, fillCodingGst, reviewReasons, type ReviewReason } from "../purchases/purchase-gst";
import { normalizeContactName, newContactId, survivingContact, type Contact, type PurchaseLine, type PurchasesRepository } from "../purchases/repository";

export const INVOICE_ERROR_CODES = {
  INVOICE_NOT_FOUND: "INVOICE_NOT_FOUND",
  DOCUMENT_NOT_FOUND: "DOCUMENT_NOT_FOUND",
  BUSINESS_ACCESS_DENIED: "BUSINESS_ACCESS_DENIED",
  INACTIVE_BUSINESS: "INACTIVE_BUSINESS",
  INSUFFICIENT_CAPABILITY: "INSUFFICIENT_CAPABILITY",
  INVALID_INVOICE: "INVALID_INVOICE",
  INVALID_FOR_APPROVAL: "INVOICE_INVALID_FOR_APPROVAL",
  CURRENCY_NOT_CHOSEN: "CURRENCY_NOT_CHOSEN",
  INVALID_STATE: "INVALID_INVOICE_STATE",
  REPOSITORY_CONFLICT: "INVOICE_REPOSITORY_CONFLICT",
  UNDO_EXPIRED: "APPROVAL_UNDO_EXPIRED",
  UNDO_CHANGED: "APPROVAL_UNDO_CHANGED",
  UNDO_BANK: "APPROVAL_UNDO_BANK",
  UNDO_PERIOD: "APPROVAL_UNDO_PERIOD",
  UNDO_ASSET: "APPROVAL_UNDO_ASSET",
  CORRECTION_BANK: "CORRECTION_BANK",
  CORRECTION_CLOSED: "CORRECTION_CLOSED",
  CORRECTION_FILED: "CORRECTION_FILED",
  INVALID_CODING: "INVALID_CODING",
  CODING_REQUIRED: "CODING_REQUIRED",
  CODING_TOTAL_MISMATCH: "CODING_TOTAL_MISMATCH",
  CODING_DUPLICATE_HEADING: "CODING_DUPLICATE_HEADING",
  HEADING_NOT_FOUND: "HEADING_NOT_FOUND",
  HEADING_NOT_USABLE: "HEADING_NOT_USABLE",
  PAYMENT_REQUIRED: "PAYMENT_REQUIRED",
  INVALID_PAYMENT: "INVALID_PAYMENT",
  PAID_BY_BANK_LINE: "PAID_BY_BANK_LINE",
  INVOICE_DATE_LOCKED: "INVOICE_DATE_LOCKED",
  INVOICE_VOIDED: "INVOICE_VOIDED",
  MOVEMENT_OUTSIDE_OPEN_YEAR: "MOVEMENT_OUTSIDE_OPEN_YEAR",
  MONEY_ACCOUNT_NOT_FOUND: "MONEY_ACCOUNT_NOT_FOUND",
  MONEY_ACCOUNT_INACTIVE: "MONEY_ACCOUNT_INACTIVE",
  FINANCIAL_YEAR_CLOSED: "FINANCIAL_YEAR_CLOSED",
  LINES_TOTAL_MISMATCH: "LINES_TOTAL_MISMATCH",
  GST_TREATMENT_REQUIRED: "GST_TREATMENT_REQUIRED",
  INPUT_GST_EVIDENCE_MISSING: "INPUT_GST_EVIDENCE_MISSING",
  GST_NOT_ON_PAPER: "GST_NOT_ON_PAPER",
  INVALID_GST_TREATMENT: "INVALID_GST_TREATMENT",
  PAYMENT_LINE_CHOICE: "PAYMENT_LINE_CHOICE",
} as const;

export type InvoiceErrorCode = (typeof INVOICE_ERROR_CODES)[keyof typeof INVOICE_ERROR_CODES];

const publicMessages: Record<InvoiceErrorCode, string> = {
  INVOICE_NOT_FOUND: "Invoice not found.",
  DOCUMENT_NOT_FOUND: "Document not found.",
  BUSINESS_ACCESS_DENIED: "Business access denied.",
  INACTIVE_BUSINESS: "This business is inactive.",
  INSUFFICIENT_CAPABILITY: "You do not have permission for this invoice.",
  INVALID_INVOICE: "The invoice draft is not valid.",
  INVOICE_INVALID_FOR_APPROVAL: "The invoice draft is not valid for approval.",
  CURRENCY_NOT_CHOSEN: "The document is not in pounds. Choose its currency before approving it.",
  INVALID_INVOICE_STATE: "The invoice is not in a reviewable state.",
  INVOICE_REPOSITORY_CONFLICT: "The invoice changed elsewhere.",
  APPROVAL_UNDO_EXPIRED: "It is too late to undo this approval. The invoice can still be voided.",
  APPROVAL_UNDO_CHANGED: "The invoice changed after it was approved, so the approval cannot be undone. It can still be voided.",
  APPROVAL_UNDO_BANK: "The invoice is matched with the bank, so its approval cannot be undone.",
  APPROVAL_UNDO_PERIOD: "The invoice's period is closed or filed, so its approval cannot be undone.",
  APPROVAL_UNDO_ASSET: "The invoice added an asset to the register, so its approval cannot be undone.",
  CORRECTION_BANK: "The invoice is matched with a bank line. Release the line first.",
  CORRECTION_CLOSED: "The invoice's period is closed. Reopen the period first.",
  CORRECTION_FILED: "The invoice's period is already filed, so it is corrected in the current one.",
  INVALID_CODING: "The invoice coding is not valid.",
  CODING_REQUIRED: "Choose a code that covers the invoice total before approving it.",
  CODING_TOTAL_MISMATCH: "The coded amounts must add up to the invoice total.",
  CODING_DUPLICATE_HEADING: "Each code can be used only once on an invoice.",
  HEADING_NOT_FOUND: "Code not found.",
  HEADING_NOT_USABLE: "This code is inactive or blocked.",
  PAYMENT_REQUIRED: "Say how the invoice was paid before approving it.",
  INVALID_PAYMENT: "The payment details are not valid.",
  INVOICE_DATE_LOCKED: "The invoice is dated in a closed period, so it cannot enter the books. Reopen that period first.",
  PAID_BY_BANK_LINE: "A bank line already paid this invoice, or part of it. Take that payment off first: the line goes back to review.",
  INVOICE_VOIDED: "This invoice was voided and cannot be changed.",
  MOVEMENT_OUTSIDE_OPEN_YEAR: "That date is outside the open financial year.",
  MONEY_ACCOUNT_NOT_FOUND: "That account was not found.",
  MONEY_ACCOUNT_INACTIVE: "That account is no longer in use.",
  FINANCIAL_YEAR_CLOSED: "That financial year is closed, so its movements cannot change.",
  LINES_TOTAL_MISMATCH: "The invoice lines do not add up to the invoice total. Correct the lines or the total first.",
  GST_TREATMENT_REQUIRED: "Choose how GST applies to each code before approving the invoice.",
  INPUT_GST_EVIDENCE_MISSING: "To claim the GST, the document needs the supplier's GST number. Add it, or mark the supplier as not registered for GST.",
  GST_NOT_ON_PAPER: "The tax on the document is not Jersey's GST on its total. Correct the tax, or set it to nil when it is another country's.",
  INVALID_GST_TREATMENT: "The GST treatment or amount is not valid.",
  PAYMENT_LINE_CHOICE: "The bank already has a payment like this one. Say whether it is this invoice's.",
};

const conflictCodes = new Set<InvoiceErrorCode>([
  INVOICE_ERROR_CODES.INVALID_STATE,
  INVOICE_ERROR_CODES.REPOSITORY_CONFLICT,
  INVOICE_ERROR_CODES.UNDO_EXPIRED,
  INVOICE_ERROR_CODES.UNDO_CHANGED,
  INVOICE_ERROR_CODES.UNDO_BANK,
  INVOICE_ERROR_CODES.UNDO_PERIOD,
  INVOICE_ERROR_CODES.UNDO_ASSET,
  INVOICE_ERROR_CODES.CORRECTION_BANK,
  INVOICE_ERROR_CODES.CORRECTION_CLOSED,
  INVOICE_ERROR_CODES.CORRECTION_FILED,
  INVOICE_ERROR_CODES.CURRENCY_NOT_CHOSEN,
  INVOICE_ERROR_CODES.CODING_REQUIRED,
  INVOICE_ERROR_CODES.PAYMENT_REQUIRED,
  INVOICE_ERROR_CODES.PAID_BY_BANK_LINE,
  INVOICE_ERROR_CODES.INVOICE_DATE_LOCKED,
  INVOICE_ERROR_CODES.INVOICE_VOIDED,
  INVOICE_ERROR_CODES.MOVEMENT_OUTSIDE_OPEN_YEAR,
  INVOICE_ERROR_CODES.MONEY_ACCOUNT_INACTIVE,
  INVOICE_ERROR_CODES.FINANCIAL_YEAR_CLOSED,
  INVOICE_ERROR_CODES.LINES_TOTAL_MISMATCH,
  INVOICE_ERROR_CODES.GST_TREATMENT_REQUIRED,
  INVOICE_ERROR_CODES.INPUT_GST_EVIDENCE_MISSING,
  INVOICE_ERROR_CODES.PAYMENT_LINE_CHOICE,
  INVOICE_ERROR_CODES.GST_NOT_ON_PAPER,
]);

/** HTTP status of an invoice error, shared by the invoice routes. */
export function invoiceErrorStatus(code: InvoiceErrorCode): number {
  if (code === INVOICE_ERROR_CODES.INVOICE_NOT_FOUND || code === INVOICE_ERROR_CODES.DOCUMENT_NOT_FOUND) return 404;
  if (code === INVOICE_ERROR_CODES.BUSINESS_ACCESS_DENIED || code === INVOICE_ERROR_CODES.INACTIVE_BUSINESS || code === INVOICE_ERROR_CODES.INSUFFICIENT_CAPABILITY) return 403;
  return conflictCodes.has(code) ? 409 : 400;
}

export class InvoiceError extends Error {
  readonly name = "InvoiceError";

  constructor(readonly code: InvoiceErrorCode, /** With PAYMENT_LINE_CHOICE: the movements to choose from. */ readonly lines?: PaymentLineChoice[]) {
    super(publicMessages[code]);
  }
}

/** A movement already in the books that may be the payment of the invoice. */
export interface PaymentLineChoice { id: string; date: string; narrative: string; amount: string; accountId: string; /** Several that together are the payment, by date: `amount` is what they add up to. */ parts?: { date: string; amount: string }[]; /** It paid the invoice until it was taken back to review; it may say another amount. */ paidBefore?: true }

/** The body of an invoice error, shared by the invoice routes. */
export const invoiceErrorBody = (error: InvoiceError) => ({ error: { code: error.code, message: error.message }, ...(error.lines ? { lines: error.lines } : {}) });

export const INVOICE_KINDS = ["invoice", "credit_note"] as const;
export type InvoiceKind = (typeof INVOICE_KINDS)[number];
export const PAYMENT_STATUSES = ["paid", "unpaid", "paid_privately"] as const;
export type PaymentStatus = (typeof PAYMENT_STATUSES)[number];
/** How an approved invoice was paid. `amountDebited` is the pounds the bank took ("120.00"). */
export type InvoicePayment =
  /** `bankLine`: the movement already in the books that paid it, or "none" when the owner says it is none of them. */
  | { status: "paid"; accountId: string; paidOn: string; amountDebited: string; bankLine?: string }
  | { status: "unpaid"; bankLine?: string }
  | { status: "paid_privately" };

export const READER_CURRENCIES = ["jersey", "other"] as const;
export type ReaderCurrency = (typeof READER_CURRENCIES)[number];

/** The supplier's defaults that an approval may fill in (AUT-2). */
export const SUPPLIER_DEFAULTS = ["defaultHeadingId", "defaultGstTreatment", "defaultMoneyAccountId", "gstNumber"] as const;
export type SupplierDefault = (typeof SUPPLIER_DEFAULTS)[number];

/**
 * How the invoice stood before the tap that approved it, so that «Deshacer» can bring it back as it was (undo-approval.ts).
 * The save that comes with that tap marks every detail as checked and files the category, so it is taken before that save.
 */
export interface BeforeApproval {
  reviewState: InvoiceDraft["reviewState"];
  confidenceData: InvoiceDraft["confidenceData"];
  coding: InvoiceCodingLine[];
  /** The paper's own lines; absent when nothing keeps lines. */
  lines?: PurchaseLine[];
  /** The paper had no currency and the screen sent pounds by itself. */
  noCurrency?: true;
  /** Written by the approval itself. */
  approval?: {
    /** `updatedAt` of the invoice as the approval left it: any later change moves it. */
    at: string;
    documentStatus: Document["status"];
    /** The number the invoice had before the approval wrote its supplier's own on it. */
    supplierGstNumber: string | null;
    /** What the supplier did not have yet, so this approval taught it. */
    taught: SupplierDefault[];
    /** The approval put an asset in the register. */
    asset?: true;
    /** The allocation with which the approval joined it to a movement already in the books, or several with a space between; one made later has another id. */
    joined?: string;
  };
}

export interface Invoice extends InvoiceDraft {
  id: InvoiceId;
  businessId: BusinessId;
  documentId: DocumentId;
  createdAt: string;
  updatedAt: string;
  /** Absent means the stored default: an invoice, not paid yet answered, not voided. */
  kind?: InvoiceKind;
  paymentStatus?: PaymentStatus | null;
  paidAccountId?: string | null;
  paidOn?: string | null;
  amountDebited?: string | null;
  voidedAt?: string | null;
  /** LH-082: what the local reader found doubtful, by field, while the invoice is reviewed; absent when it found nothing. */
  readerWarnings?: InvoiceWarning[];
  /** LH-082: what the local reader saw the paper to be (an invoice, a credit note, paid…); absent when it did not say. */
  readerPaper?: InvoicePaper;
  /** What the readers that compared the paper did not agree on, as printed; absent when only one read it. */
  readerCrossCheck?: CrossCheck;
  /** LH-082: it waits because its values could not be proven against the paper's own text (a photo or a scan), with auto-accept on. */
  readerUnproven?: true;
  /** The paper's own currency, when the app does not keep it: "jersey" was taken as pounds (they are worth the same), "other" was left empty. */
  readerCurrency?: ReaderCurrency;
  /** The category proposed for a purchase nobody has coded yet, asked for when it was read. Only shown: it is never what the owner chose. */
  readerHeadingId?: string;
  /** The supplier as a contact (CON-1); read through `survivingContact` because contacts can be merged. */
  contactId?: string | null;
  /** The supplier's own GST number as printed on the document (AUT-1); once approved, the number the approval relied on. */
  supplierGstNumber?: string | null;
  /** LH-082 (AUT-4): "reader" when the reader approved it by itself (the business's auto-accept); absent for a person's approval. */
  approvedBy?: "reader";
  beforeApproval?: BeforeApproval;
  /** How it had been paid when the owner took it back to correct it: proposed again, never applied by itself. */
  correctedFrom?: CorrectedPayment;
  /** The bank's movement that paid it until it was taken back to review, or several with a space between: the next approval asks about them before writing another payment. */
  leftLine?: string;
}

export interface CorrectedPayment { paymentStatus: PaymentStatus; paidAccountId: string | null; paidOn: string | null; amountDebited: string | null }

export interface InvoiceRepository {
  transaction<T>(operation: () => Promise<T>): Promise<T>;
  create(invoice: Invoice): Promise<Invoice>;
  findById(invoiceId: InvoiceId): Promise<Invoice | null>;
  findByDocumentId(documentId: DocumentId): Promise<Invoice | null>;
  /** The invoices of these papers of one business. */
  listByDocumentIds(businessId: BusinessId, documentIds: readonly string[]): Promise<Invoice[]>;
  hasCurrencyReference(businessId: BusinessId, reference: string): Promise<boolean>;
  /** Whether an invoice of the business may carry this currency; a store without this keeps any. */
  keepsCurrency?(businessId: BusinessId, reference: string): Promise<boolean>;
  update(invoice: Invoice): Promise<Invoice>;
  updateIfUnchanged(invoice: Invoice, expectedReviewState: InvoiceDraft["reviewState"], expectedUpdatedAt: string): Promise<Invoice>;
  listByBusinessId(businessId: BusinessId): Promise<Invoice[]>;
}

export interface InMemoryInvoiceRepository extends InvoiceRepository {
  readonly invoices: Map<string, Invoice>;
}

class MemoryInvoiceRepository implements InMemoryInvoiceRepository {
  readonly invoices = new Map<string, Invoice>();
  private writeTail: Promise<void> = Promise.resolve();


  async transaction<T>(operation: () => Promise<T>): Promise<T> {
    const previous = this.writeTail;
    let release!: () => void;
    this.writeTail = new Promise<void>((resolve) => { release = resolve; });
    await previous;
    const snapshot = new Map([...this.invoices].map(([id, invoice]) => [id, { ...invoice, confidenceData: { ...invoice.confidenceData } }]));
    try {
      return await operation();
    } catch (error) {
      this.invoices.clear();
      snapshot.forEach((invoice, id) => this.invoices.set(id, invoice));
      throw error;
    } finally {
      release();
    }
  }

  async create(invoice: Invoice): Promise<Invoice> {
    if (this.invoices.has(invoice.id) || [...this.invoices.values()].some((candidate) => candidate.documentId === invoice.documentId)) {
      throw new InvoiceError(INVOICE_ERROR_CODES.REPOSITORY_CONFLICT);
    }
    this.invoices.set(invoice.id, { ...invoice, confidenceData: { ...invoice.confidenceData } });
    return { ...invoice, confidenceData: { ...invoice.confidenceData } };
  }

  async findById(invoiceId: InvoiceId): Promise<Invoice | null> {
    const invoice = this.invoices.get(invoiceId);
    return invoice ? { ...invoice, confidenceData: { ...invoice.confidenceData } } : null;
  }

  async findByDocumentId(documentId: DocumentId): Promise<Invoice | null> {
    const invoice = [...this.invoices.values()].find((candidate) => candidate.documentId === documentId);
    return invoice ? { ...invoice, confidenceData: { ...invoice.confidenceData } } : null;
  }

  async hasCurrencyReference(businessId: BusinessId, reference: string): Promise<boolean> {
    return [...this.invoices.values()].some((invoice) => invoice.businessId === businessId && invoice.currencyReference === reference);
  }

  async update(invoice: Invoice): Promise<Invoice> {
    if (!this.invoices.has(invoice.id)) throw new InvoiceError(INVOICE_ERROR_CODES.REPOSITORY_CONFLICT);
    this.invoices.set(invoice.id, { ...invoice, confidenceData: { ...invoice.confidenceData } });
    return { ...invoice, confidenceData: { ...invoice.confidenceData } };
  }

  async updateIfUnchanged(invoice: Invoice, expectedReviewState: InvoiceDraft["reviewState"], expectedUpdatedAt: string): Promise<Invoice> {
    const current = this.invoices.get(invoice.id);
    if (!current || current.reviewState !== expectedReviewState || current.updatedAt !== expectedUpdatedAt) {
      throw new InvoiceError(INVOICE_ERROR_CODES.REPOSITORY_CONFLICT);
    }
    this.invoices.set(invoice.id, { ...invoice, confidenceData: { ...invoice.confidenceData } });
    return { ...invoice, confidenceData: { ...invoice.confidenceData } };
  }

  async listByBusinessId(businessId: BusinessId): Promise<Invoice[]> {
    return [...this.invoices!.values()]
      .filter((invoice) => invoice.businessId === businessId)
      .map((invoice) => ({ ...invoice, confidenceData: { ...invoice.confidenceData } }));
  }

  async listByDocumentIds(businessId: BusinessId, documentIds: readonly string[]): Promise<Invoice[]> {
    return (await this.listByBusinessId(businessId)).filter((invoice) => documentIds.includes(invoice.documentId));
  }
}

export function createInvoiceRepository(): InMemoryInvoiceRepository {
  return new MemoryInvoiceRepository();
}

const INVOICE_REPOSITORY_KEY = Symbol.for("ledgerharbour.task8.inMemoryInvoiceRepository");
const DOCUMENT_REPOSITORY_KEY = Symbol.for("ledgerharbour.task7.inMemoryDocumentRepository");
const STORAGE_KEY = Symbol.for("ledgerharbour.task7.localPrivateStorage");
type GlobalState = typeof globalThis & { [key: symbol]: unknown };

function isDocumentRepository(value: unknown): value is DocumentRepository {
  const candidate = value as Partial<DocumentRepository>;
  return Boolean(candidate && typeof candidate.findById === "function" && typeof candidate.getStatus === "function" && typeof candidate.setStatus === "function" && typeof candidate.listByBusinessId === "function");
}

export function resolveDefaultDocumentRepository(): DocumentRepository {
  const state = globalThis as GlobalState;
  if (isDocumentRepository(state[DOCUMENT_REPOSITORY_KEY])) return state[DOCUMENT_REPOSITORY_KEY];
  const repository = createDocumentRepository();
  Object.defineProperty(state, DOCUMENT_REPOSITORY_KEY, { configurable: false, enumerable: false, writable: false, value: repository });
  return repository;
}

function isStorageAdapter(value: unknown): value is StorageAdapter {
  const candidate = value as Partial<StorageAdapter>;
  return Boolean(candidate && typeof candidate.get === "function" && typeof candidate.put === "function");
}

export function resolveDefaultStorage(): StorageAdapter {
  const state = globalThis as GlobalState;
  if (isStorageAdapter(state[STORAGE_KEY])) return state[STORAGE_KEY];
  const storage = createStorageAdapter();
  Object.defineProperty(state, STORAGE_KEY, { configurable: false, enumerable: false, writable: false, value: storage });
  return storage;
}

export function resolveDefaultInvoiceRepository(): InvoiceRepository {
  const state = globalThis as GlobalState;
  const existing = state[INVOICE_REPOSITORY_KEY] as InvoiceRepository | undefined;
  if (existing && typeof existing.findById === "function" && typeof existing.listByBusinessId === "function") return existing;
   const repository = createInvoiceRepository();
  Object.defineProperty(state, INVOICE_REPOSITORY_KEY, { configurable: false, enumerable: false, writable: false, value: repository });
  return repository;
}

export interface InvoiceDependencies {
  tenancyRepository?: OnboardingRepository;
  documentRepository?: DocumentRepository;
  invoices?: InvoiceRepository;
  transaction?: <T>(operation: (tenancyRepository: OnboardingRepository) => Promise<T>) => Promise<T>;
  codings?: InvoiceCodingRepository;
  headings?: HeadingRepository;
  money?: MoneyRepository;
  /** The ledger whose period locks guard payment movements; the runtime ledger when absent. */
  ledger?: LedgerStore;
  /** What each movement pays; the rows that go with `money` when absent (bankFor in ../bank/payment-lines.ts). */
  bank?: BankRepository;
  /** Contacts and invoice lines. When absent, the runtime's own store is used if these invoices are the runtime's. */
  purchases?: PurchasesRepository;
  /** Decides GST on each invoice date; the runtime's reader (the default profile until set up) when absent. */
  profileReader?: ProfileReader;
}

function dependencies(input: InvoiceDependencies = {}) {
  const invoices = input.invoices ?? resolveDefaultInvoiceRepository();
  return {
    tenancyRepository: input.tenancyRepository ?? defaultOnboardingRepository,
    documentRepository: input.documentRepository ?? resolveDefaultDocumentRepository(),
    invoices,
    transaction: input.transaction,
    codings: input.codings ?? resolveInvoiceCodingRepository(invoices),
    headings: input.headings ?? resolveDefaultHeadingRepository(),
    money: input.money ?? resolveDefaultMoneyRepository(),
    ledger: input.ledger ?? resolveDefaultLedgerStore(),
    bank: input.bank,
  };
}

const GST_TREATMENT_VALUES: readonly GstTreatment[] = ["standard", "zero_rated", "exempt", "outside_scope", "import_goods", "reverse_charge_services", "ise_supply", "unregistered_supplier"];

/**
 * The contact and line store that belongs with these invoices: the one given, else the runtime's when the
 * invoices are the runtime's (so a PostgreSQL invoice never points at a contact that lives in memory), else none.
 */
export async function resolvePurchases(input: InvoiceDependencies): Promise<{
  purchases: PurchasesRepository | null;
  profileReader: ProfileReader;
  /** The runtime's own codings and headings, for callers (the reading worker) that pass only the invoices. */
  codings: InvoiceCodingRepository | null;
  headings: HeadingRepository | null;
}> {
  if (input.purchases) return { purchases: input.purchases, profileReader: input.profileReader ?? createDefaultProfileReader(), codings: null, headings: null };
  const { getPersistenceContext } = await import("../persistence/repository-factory");
  const context = getPersistenceContext();
  const runtime = !input.invoices || input.invoices === context.invoiceRepository;
  return {
    purchases: runtime ? context.purchasesRepository : null,
    profileReader: input.profileReader ?? (runtime ? context.profileReader : createDefaultProfileReader()),
    codings: runtime ? context.invoiceCodingRepository : null,
    headings: runtime ? context.headingRepository : null,
  };
}

function mapBoundaryError(error: unknown): InvoiceError {
  if (error instanceof InvoiceError) return error;
  if (error instanceof BusinessLifecycleError && error.code === LIFECYCLE_ERROR_CODES.INACTIVE_BUSINESS) return new InvoiceError(INVOICE_ERROR_CODES.INACTIVE_BUSINESS);
  if (error instanceof BusinessLifecycleError && error.code === LIFECYCLE_ERROR_CODES.BUSINESS_NOT_FOUND) return new InvoiceError(INVOICE_ERROR_CODES.DOCUMENT_NOT_FOUND);
  if (error instanceof AuthorizationError) return new InvoiceError(INVOICE_ERROR_CODES.BUSINESS_ACCESS_DENIED);
  return new InvoiceError(INVOICE_ERROR_CODES.REPOSITORY_CONFLICT);
}

async function requireInvoiceAccess(invoice: Invoice, actorId: UserId, input: InvoiceDependencies): Promise<void> {
  const resolved = dependencies(input);
  let membership;
  try {
    membership = await createTenantContext(resolved.tenancyRepository).getMembership(actorId, invoice.businessId);
    if (membership?.status !== "active" || !membership.isActive) throw new AuthorizationError("BUSINESS_ACCESS_DENIED", "Business access denied");
    await requireBusinessOperational(resolved.tenancyRepository, invoice.businessId);
  } catch (error) {
    throw mapBoundaryError(error);
  }
  try {
    requireCapability(membership!, "read_finance");
  } catch {
    throw new InvoiceError(INVOICE_ERROR_CODES.INSUFFICIENT_CAPABILITY);
  }
}

async function requireInvoiceDocument(invoice: Invoice, repository: DocumentRepository): Promise<Document> {
  const document = await repository.findById(invoice.documentId);
  if (!document || document.businessId !== invoice.businessId) throw new InvoiceError(INVOICE_ERROR_CODES.DOCUMENT_NOT_FOUND);
  return document;
}

async function setDocumentState(repository: DocumentRepository, documentId: DocumentId, status: Document["status"]): Promise<Document | null> {
  return repository.setStatus(documentId, status);
}

const requiredFields: readonly (keyof Pick<InvoiceDraft, "supplier" | "invoiceNumber" | "invoiceDate" | "total" | "currencyReference">)[] = ["supplier", "invoiceNumber", "invoiceDate", "total", "currencyReference"];
/** What a person's approval needs: a paper may simply have no number, so only the reader's automatic entry insists on one. */
const personRequiredFields = requiredFields.filter((field) => field !== "invoiceNumber");
const minimumApprovalConfidence = 0.8;

function validForApproval(invoice: Invoice): boolean {
  return personRequiredFields.every((field) => invoice[field] !== null && (invoice.confidenceData[field] ?? 0) >= minimumApprovalConfidence);
}

/**
 * The paper is in a currency other than pounds and no person has said yet in which one it goes in. Jersey pounds do not
 * count: they are worth the same. Nothing converts, so its figures would go into the books as pounds.
 */
export function currencyNotChosen(invoice: Pick<Invoice, "currencyReference" | "readerCurrency" | "confidenceData">): boolean {
  if (invoice.currencyReference !== null && (invoice.confidenceData.currencyReference ?? 0) >= 1) return false;
  return invoice.readerCurrency === "other" || (invoice.currencyReference !== null && !isInPounds(invoice.currencyReference));
}

/** Every field an approval needs is there, whatever the confidence: the reader's automatic entry only (AUT-4). */
export function requiredFieldsPresent(invoice: Pick<Invoice, (typeof requiredFields)[number]>): boolean {
  return requiredFields.every((field) => invoice[field] !== null && String(invoice[field]).trim() !== "");
}

export type { InvoiceCodingLine } from "./invoice-coding-repository";
export type InvoiceCodingInput = readonly { headingId: string; amount: string; gstTreatment?: GstTreatment; gstAmount?: string; isAsset?: boolean }[];
export const MAX_CODING_LINES = 20;

function penceOf(amount: string | null): number | null {
  if (amount === null) return null;
  try {
    return parsePounds(amount);
  } catch {
    return Number.NaN;
  }
}

/** True when the lines cover the invoice total exactly, in pence. */
export function codingCoversTotal(lines: readonly InvoiceCodingLine[], total: string | null): boolean {
  const totalPence = penceOf(total);
  return totalPence !== null && lines.length > 0 && sumPence(lines.map((line) => parsePounds(line.amount))) === totalPence;
}

function normalizeCoding(input: InvoiceCodingInput): InvoiceCodingLine[] {
  if (!Array.isArray(input) || input.length > MAX_CODING_LINES) throw new InvoiceError(INVOICE_ERROR_CODES.INVALID_CODING);
  const seen = new Set<string>();
  return input.map((line) => {
    if (typeof line?.headingId !== "string" || !line.headingId.trim()) throw new InvoiceError(INVOICE_ERROR_CODES.INVALID_CODING);
    const pence = penceOf(typeof line.amount === "string" ? line.amount : "");
    if (pence === null || !Number.isSafeInteger(pence) || pence <= 0) throw new InvoiceError(INVOICE_ERROR_CODES.INVALID_CODING);
    if (seen.has(line.headingId)) throw new InvoiceError(INVOICE_ERROR_CODES.CODING_DUPLICATE_HEADING);
    seen.add(line.headingId);
    const gstAmount = line.gstAmount === undefined ? undefined : penceOf(line.gstAmount);
    if ((line.gstTreatment !== undefined && !GST_TREATMENT_VALUES.includes(line.gstTreatment)) ||
      (gstAmount !== undefined && (gstAmount === null || !Number.isSafeInteger(gstAmount) || gstAmount < 0 || gstAmount > pence))) {
      throw new InvoiceError(INVOICE_ERROR_CODES.INVALID_GST_TREATMENT);
    }
    return {
      headingId: line.headingId,
      amount: formatPence(pence),
      ...(line.gstTreatment === undefined ? {} : { gstTreatment: line.gstTreatment }),
      ...(gstAmount === undefined || gstAmount === null ? {} : { gstAmount: formatPence(gstAmount) }),
      ...(line.isAsset ? { isAsset: true } : {}),
    };
  });
}

async function requireUsableHeadings(headings: HeadingRepository, businessId: BusinessId, lines: readonly InvoiceCodingLine[]): Promise<void> {
  for (const line of lines) {
    const heading = await headings.findById(line.headingId, businessId);
    if (!heading) throw new InvoiceError(INVOICE_ERROR_CODES.HEADING_NOT_FOUND);
    if (!heading.isActive || heading.blockedReason !== null) throw new InvoiceError(INVOICE_ERROR_CODES.HEADING_NOT_USABLE);
  }
}

/**
 * The lines to store with a draft save, or null to keep the stored ones. A single stored line follows
 * a new total; several stored lines must still add up to it.
 */
async function codingForSave(current: Invoice, updated: Invoice, coding: InvoiceCodingInput | undefined, resolved: ReturnType<typeof dependencies>, input: InvoiceDependencies): Promise<InvoiceCodingLine[] | null> {
  const lines = await codingLinesForSave(current, updated, coding, resolved);
  if (lines === null || !lines.some((line) => line.gstTreatment !== undefined)) return lines;
  const { profileReader } = await resolvePurchases(input);
  const profile = await profileReader.profileAt(current.businessId, updated.invoiceDate ?? new Date().toISOString().slice(0, 10));
  return fillCodingGst(lines, { profile, date: updated.invoiceDate, taxAmount: updated.taxAmount, subtotal: updated.subtotal });
}

async function codingLinesForSave(current: Invoice, updated: Invoice, coding: InvoiceCodingInput | undefined, resolved: ReturnType<typeof dependencies>): Promise<InvoiceCodingLine[] | null> {
  if (coding !== undefined) {
    const lines = normalizeCoding(coding);
    await requireUsableHeadings(resolved.headings, current.businessId, lines);
    if (updated.total !== null && lines.length > 0 && !codingCoversTotal(lines, updated.total)) throw new InvoiceError(INVOICE_ERROR_CODES.CODING_TOTAL_MISMATCH);
    return lines;
  }
  const sameGst = updated.taxAmount === current.taxAmount && updated.subtotal === current.subtotal && updated.invoiceDate === current.invoiceDate;
  if (updated.total === null || (updated.total === current.total && sameGst)) return null;
  const stored = await resolved.codings.list(current.businessId, current.id);
  if (stored.length === 0) return null;
  // The GST belonged to the old figures of the paper; it is worked out again from the new ones.
  if (codingCoversTotal(stored, updated.total)) return sameGst ? null : stored.map((line) => ({ ...line, gstAmount: undefined }));
  const totalPence = penceOf(updated.total)!;
  if (stored.length > 1 || !Number.isSafeInteger(totalPence) || totalPence <= 0) throw new InvoiceError(INVOICE_ERROR_CODES.CODING_TOTAL_MISMATCH);
  return [{ ...stored[0], gstAmount: undefined, amount: formatPence(totalPence) }];
}

async function requireApprovableCoding(invoice: Invoice, codings: InvoiceCodingRepository): Promise<void> {
  if (!codingCoversTotal(await codings.list(invoice.businessId, invoice.id), invoice.total)) {
    throw new InvoiceError(INVOICE_ERROR_CODES.CODING_REQUIRED);
  }
}

const reasonErrors: Record<ReviewReason, InvoiceErrorCode> = {
  lines_total_mismatch: INVOICE_ERROR_CODES.LINES_TOTAL_MISMATCH,
  gst_treatment_missing: INVOICE_ERROR_CODES.GST_TREATMENT_REQUIRED,
  supplier_gst_number_missing: INVOICE_ERROR_CODES.INPUT_GST_EVIDENCE_MISSING,
  gst_not_on_paper: INVOICE_ERROR_CODES.GST_NOT_ON_PAPER,
};

type ApprovalTransaction = (tenancyRepository: OnboardingRepository) => Promise<Invoice>;

export async function createInvoiceFromOcr(
  businessId: BusinessId,
  documentId: DocumentId,
  result: OcrResult,
  input: InvoiceDependencies = {},
  options: { inLock?: boolean } = {},
): Promise<Invoice> {
  const resolved = dependencies(input);
  let parsed: InvoiceDraft;
  try {
    parsed = parseInvoice(result, "ocr");
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === INVOICE_PARSER_ERROR_CODES.MALFORMED_OCR_OUTPUT) {
      throw new InvoiceError(INVOICE_ERROR_CODES.INVALID_INVOICE);
    }
    throw error;
  }
  const create = async (): Promise<Invoice> => {
    const existing = await resolved.invoices.findByDocumentId(documentId);
    if (existing) return existing;
    const { draft, readerCurrency } = await withKnownCurrency(parsed, businessId, resolved.invoices, result.foreignCurrency === true);
    const now = new Date().toISOString();
    const { purchases, profileReader, codings: runtimeCodings, headings: runtimeHeadings } = await resolvePurchases(input);
    const codings = input.codings ?? runtimeCodings ?? resolved.codings;
    const headings = input.headings ?? runtimeHeadings ?? resolved.headings;
    const base: Invoice = {
      ...draft, id: randomUUID() as InvoiceId, businessId, documentId, createdAt: now, updatedAt: now,
      ...(result.warnings?.length ? { readerWarnings: result.warnings.map(({ field, code }) => ({ field, code })) } : {}),
      ...(result.paper ? { readerPaper: { ...result.paper } } : {}),
      ...(result.crossCheck ? { readerCrossCheck: result.crossCheck } : {}),
      ...(result.unproven ? { readerUnproven: true as const } : {}),
      ...(readerCurrency ? { readerCurrency } : {}),
    };
    /** The owner may have taken the paper away while it was being read: then what was read goes with it. Asked after the write, which waits for theirs. */
    const paperIsHere = async (created: Invoice) => {
      if (!(await resolved.documentRepository.findById(documentId))) throw new InvoiceError(INVOICE_ERROR_CODES.DOCUMENT_NOT_FOUND);
      return created;
    };
    if (!purchases) return paperIsHere(await resolved.invoices.create(base));

    // Contact, lines and supplier memory (AUT-1, AUT-2, CON-1). The owner still approves everything.
    const contact = await contactForSupplier(purchases, businessId, draft.supplier, result.supplierGstNumber?.value ?? null, now);
    // Until it is approved the invoice keeps only the number printed on its document; the supplier's own number covers it when it is checked.
    const supplierGstNumber = result.supplierGstNumber?.value?.trim() || null;
    const check = settleLines(result.lines ?? [], { gst: draft.taxAmount, total: draft.total, ...(result.sumsProven ? { subtotalProven: draft.subtotal } : {}) });
    const lines: PurchaseLine[] = check.status === "no_lines" ? [] : check.lines;
    // The tax of the paper: its own figure or, without one, what its lines print.
    const linesTax = lines.reduce((sum, line) => sum + line.gstPence, 0);
    const printedTax = draft.taxAmount === null ? linesTax || null : parsePounds(draft.taxAmount);
    let coding: InvoiceCodingLine[] = [];
    const headingUsable = contact?.defaultHeadingId ? await headings.findById(contact.defaultHeadingId, businessId) : null;
    if (contact?.defaultHeadingId && headingUsable?.isActive && headingUsable.blockedReason === null && draft.total !== null && check.status !== "mismatch") {
      // Nobody is asked here, so with no GST printed none is claimed, as when the owner approves with a tap (automaticTreatment).
      const learned = contact.defaultGstTreatment ?? undefined;
      const defaults = { headingId: contact.defaultHeadingId, gstTreatment: learned === "standard" && !((printedTax ?? 0) > 0) ? "unregistered_supplier" as const : learned };
      const coded = lines.length > 0 ? codingsFromLines(lines, defaults) : [{ headingId: defaults.headingId, amount: draft.total, ...(defaults.gstTreatment ? { gstTreatment: defaults.gstTreatment } : {}) }];
      const profile = await profileReader.profileAt(businessId, draft.invoiceDate ?? now.slice(0, 10));
      coding = await fillCodingGst(coded, { profile, date: draft.invoiceDate, taxAmount: printedTax === null ? null : formatPence(printedTax), subtotal: draft.subtotal });
      if (!codingCoversTotal(coding, draft.total)) coding = [];
    }
    const profile = await profileReader.profileAt(businessId, draft.invoiceDate ?? now.slice(0, 10));
    const reasons = await reviewReasons({ invoice: { total: draft.total, taxAmount: draft.taxAmount, subtotal: draft.subtotal, invoiceDate: draft.invoiceDate, supplierGstNumber: supplierGstNumber || contact?.gstNumber || null }, lines, codings: coding, profile });
    // Lines that do not add up to the document stop approval; a missing GST number or treatment only when GST is claimed.
    const stop = check.status === "mismatch" || reasons.includes("supplier_gst_number_missing") || reasons.includes("gst_not_on_paper");
    const invoice: Invoice = {
      ...base,
      reviewState: stop ? "needs_review" : draft.reviewState,
      ...(contact ? { contactId: contact.id } : {}),
      ...(supplierGstNumber ? { supplierGstNumber } : {}),
    };
    const created = await paperIsHere(await resolved.invoices.create(invoice));
    if (lines.length > 0) await purchases.replaceInvoiceLines(businessId, created.id, lines, now);
    if (coding.length > 0) await codings.replace(businessId, created.id, coding, now);
    return created;
  };
  // The invoice, its contact, lines and coding are written together or not at all, and the document check is made inside
  // the same transaction. A caller that already holds the invoice lock (the manual-entry job) says so, as the lock is not reentrant.
  if (options.inLock) return create();
  try {
    return await resolved.invoices.transaction(create);
  } catch (error) {
    // Two readings of one document can race: the unique document id refuses the second, and the first one's invoice is the answer.
    if (error instanceof InvoiceError && error.code === INVOICE_ERROR_CODES.REPOSITORY_CONFLICT) {
      const existing = await resolved.invoices.findByDocumentId(documentId);
      if (existing) return existing;
    }
    throw error;
  }
}

/**
 * An invoice read in a currency the business does not keep is not lost: Jersey pounds are proposed as pounds, any other is
 * left empty, and both wait for the owner, who is told.
 */
async function withKnownCurrency(draft: InvoiceDraft, businessId: BusinessId, invoices: InvoiceRepository, showsForeign: boolean): Promise<{ draft: InvoiceDraft; readerCurrency?: ReaderCurrency }> {
  const currency = draft.currencyReference;
  // Not read, though the paper shows one: it waits for the owner too, never taken for pounds.
  if (currency === null && showsForeign) return { draft: { ...draft, reviewState: "needs_review" }, readerCurrency: "other" };
  if (currency === null || currency === "GBP" || (await invoices.keepsCurrency?.(businessId, currency) ?? currency !== "JEP")) return { draft };
  const jersey = currency === "JEP";
  return {
    draft: { ...draft, currencyReference: jersey ? "GBP" : null, confidenceData: { ...draft.confidenceData, currencyReference: 0 }, reviewState: "needs_review" },
    readerCurrency: jersey ? "jersey" : "other",
  };
}

/** The number that proves input GST on an invoice (GST-2): the one printed on its document, else its supplier's own, read through merges. */
export async function supplierGstEvidence(invoice: Pick<Invoice, "businessId" | "contactId" | "supplierGstNumber">, purchases: PurchasesRepository): Promise<string | null> {
  const printed = invoice.supplierGstNumber?.trim();
  if (printed) return printed;
  const contact = invoice.contactId ? await survivingContact(purchases, invoice.businessId, invoice.contactId) : null;
  return contact?.gstNumber?.trim() || null;
}

/** The contact for a supplier name, created on its first document (CON-1); a merged spelling finds the survivor. */
async function contactForSupplier(purchases: PurchasesRepository, businessId: BusinessId, supplier: string | null, gstNumber: string | null, now: string): Promise<Contact | null> {
  const name = supplier?.trim();
  if (!name) return null;
  const found = await purchases.findContactByName(businessId, name);
  if (found) return found.mergedIntoId ? survivingContact(purchases, businessId, found.id) : found;
  return purchases.createContact({
    id: newContactId(), businessId, name: name.slice(0, 200), normalizedName: normalizeContactName(name).slice(0, 200), kind: "supplier",
    email: null, gstNumber: gstNumber?.trim() || null, defaultHeadingId: null, defaultGstTreatment: null, defaultMoneyAccountId: null,
    mergedIntoId: null, isActive: true, createdAt: now, updatedAt: now,
  });
}

/** What an approval teaches its supplier. */
export function supplierLesson(invoice: Pick<Invoice, "supplierGstNumber">, coding: readonly InvoiceCodingLine[], payment: InvoicePayment): Pick<Contact, SupplierDefault> {
  const largest = [...coding].sort((left, right) => parsePounds(right.amount) - parsePounds(left.amount))[0];
  return {
    defaultHeadingId: largest?.headingId ?? null,
    defaultGstTreatment: largest?.gstTreatment ?? null,
    defaultMoneyAccountId: payment.status === "paid" ? payment.accountId : null,
    gstNumber: invoice.supplierGstNumber?.trim() || null,
  };
}

/** After an approval the supplier's first answers become its defaults; answers the owner already set stay (AUT-2). */
async function learnSupplier(purchases: PurchasesRepository, invoice: Invoice, coding: readonly InvoiceCodingLine[], payment: InvoicePayment): Promise<void> {
  const now = new Date().toISOString();
  const contact = invoice.contactId
    ? await survivingContact(purchases, invoice.businessId, invoice.contactId)
    : await contactForSupplier(purchases, invoice.businessId, invoice.supplier, invoice.supplierGstNumber ?? null, now);
  if (!contact) return;
  const lesson = supplierLesson(invoice, coding, payment);
  const next: Contact = {
    ...contact,
    defaultHeadingId: contact.defaultHeadingId ?? lesson.defaultHeadingId,
    defaultGstTreatment: contact.defaultGstTreatment ?? lesson.defaultGstTreatment,
    defaultMoneyAccountId: contact.defaultMoneyAccountId ?? lesson.defaultMoneyAccountId,
    gstNumber: contact.gstNumber ?? lesson.gstNumber,
    updatedAt: now,
  };
  if (JSON.stringify(next) !== JSON.stringify(contact)) await purchases.updateContact(next);
}

export async function getInvoice(invoiceId: InvoiceId, actor: OnboardingActor, input: InvoiceDependencies = {}): Promise<Invoice> {
  const resolved = dependencies(input);
  const actorId = await resolveOnboardingActor(resolved.tenancyRepository, actor);
  const invoice = await resolved.invoices.findById(invoiceId);
  if (!invoice) throw new InvoiceError(INVOICE_ERROR_CODES.INVOICE_NOT_FOUND);
  await requireInvoiceDocument(invoice, resolved.documentRepository);
  await requireInvoiceAccess(invoice, actorId, input);
  return invoice;
}

export type InvoicePatch = Partial<Omit<InvoiceDraft, "confidenceData" | "reviewState">> & {
  kind?: InvoiceKind;
  /** The person chose the currency that comes with it, on a paper that is not in pounds. */
  currencyChosen?: boolean;
  /** `updatedAt` of the invoice the person was looking at: one changed since is refused, not written over. */
  seen?: string;
  /** This save is part of the tap that approves it: how the invoice stood is kept for «Deshacer». */
  approving?: boolean;
};

/**
 * What «Deshacer» gives back if this save ends in an approval. A detail that the person has just changed stays as they left
 * it, checked; one that was only sent along goes back to how sure the reader was of it. A second try keeps the first one's.
 */
async function beforeApprovalOf(current: Invoice, updated: Invoice, currencyChosen: boolean, resolved: ReturnType<typeof dependencies>, input: InvoiceDependencies): Promise<BeforeApproval> {
  const { purchases } = await resolvePurchases(input);
  const before: BeforeApproval = current.beforeApproval ?? {
    reviewState: current.reviewState,
    confidenceData: current.confidenceData,
    coding: await resolved.codings.list(current.businessId, current.id),
    ...(purchases ? { lines: await purchases.listInvoiceLines(current.businessId, current.id) } : {}),
  };
  const noCurrency = before.noCurrency === true || (current.currencyReference === null && updated.currencyReference === "GBP");
  const confidenceData = { ...before.confidenceData };
  for (const field of Object.keys(confidenceData) as (keyof typeof confidenceData)[]) {
    if (updated[field] !== current[field] && !(field === "currencyReference" && noCurrency && !currencyChosen)) confidenceData[field] = updated.confidenceData[field];
  }
  return { reviewState: before.reviewState, confidenceData, coding: before.coding, ...(before.lines ? { lines: before.lines } : {}), ...(noCurrency && !currencyChosen ? { noCurrency: true as const } : {}) };
}

export async function updateInvoice(
  invoiceId: InvoiceId,
  actor: OnboardingActor,
  patch: InvoicePatch,
  input: InvoiceDependencies = {},
  coding?: InvoiceCodingInput,
): Promise<Invoice> {
  const resolved = dependencies(input);
  const actorId = await resolveOnboardingActor(resolved.tenancyRepository, actor);
  const current = await getInvoice(invoiceId, actorId, input);
  const membership = await createTenantContext(resolved.tenancyRepository).getMembership(actorId, current.businessId);
  try {
    requireCapability(membership!, "edit_finance");
  } catch {
    throw new InvoiceError(INVOICE_ERROR_CODES.INSUFFICIENT_CAPABILITY);
  }
  if (current.reviewState === "approved") throw new InvoiceError(INVOICE_ERROR_CODES.INVALID_STATE);
  if (current.voidedAt) throw new InvoiceError(INVOICE_ERROR_CODES.INVOICE_VOIDED);
  const { kind, currencyChosen, seen, approving, ...fieldPatch } = patch;
  if (seen !== undefined && seen !== current.updatedAt) throw new InvoiceError(INVOICE_ERROR_CODES.REPOSITORY_CONFLICT);
  // A screen sends a currency with the rest even when nobody looked at it (GBP when there is none). On a paper that is not
  // in pounds only a choice counts: said so, or the currency changed on its own.
  const onlyCurrency = kind === undefined && coding === undefined && Object.keys(fieldPatch).length === 1;
  if ("currencyReference" in fieldPatch && !currencyChosen && !onlyCurrency && currencyNotChosen(current)) delete fieldPatch.currencyReference;
  if (kind !== undefined && !INVOICE_KINDS.includes(kind)) throw new InvoiceError(INVOICE_ERROR_CODES.INVALID_INVOICE);
  const fields = { ...current, ...fieldPatch };
  const confidenceData = { ...current.confidenceData };
  for (const field of Object.keys(fieldPatch) as (keyof typeof confidenceData)[]) confidenceData[field] = 1;
  const result: OcrResult = { fields: {
    supplier: fields.supplier,
    invoiceNumber: fields.invoiceNumber,
    invoiceDate: fields.invoiceDate,
    dueDate: fields.dueDate,
    subtotal: fields.subtotal,
    taxAmount: fields.taxAmount,
    total: fields.total,
    currencyReference: fields.currencyReference,
    expenseCategoryReference: fields.expenseCategoryReference,
    notes: fields.notes,
  }, confidence: confidenceData };
  let draft: InvoiceDraft;
  try {
    draft = parseInvoice(result);
  } catch {
    throw new InvoiceError(INVOICE_ERROR_CODES.INVALID_INVOICE);
  }
  const updated: Invoice = { ...current, ...draft, ...(kind === undefined ? {} : { kind }), updatedAt: new Date().toISOString() };
  // Any other save is the person's own change, so there is no tap to go back from.
  delete updated.beforeApproval;
  if (approving) updated.beforeApproval = await beforeApprovalOf(current, updated, currencyChosen === true, resolved, input);
  await requireInvoiceDocument(current, resolved.documentRepository);
  const lines = await codingForSave(current, updated, coding, resolved, input);
  // A corrected supplier name moves the invoice to that supplier's contact (CON-1); the misread one stays for the owner to merge.
  // An invoice from before contacts existed gets its contact on its next save.
  if (!current.contactId || normalizeContactName(updated.supplier ?? "") !== normalizeContactName(current.supplier ?? "")) {
    const { purchases } = await resolvePurchases(input);
    if (purchases) updated.contactId = (await contactForSupplier(purchases, current.businessId, updated.supplier, current.supplierGstNumber ?? null, updated.updatedAt))?.id ?? null;
  }
  const saveInvoice = () => resolved.invoices.updateIfUnchanged(updated, current.reviewState, current.updatedAt);
  const saveWithLines = (coded: InvoiceCodingLine[]) => resolved.codings.transaction(async () => {
    const saved = await saveInvoice();
    await resolved.codings.replace(saved.businessId, saved.id, coded, saved.updatedAt);
    return saved;
  });
  // A detail the readers did not agree on, settled now or changed afterwards.
  const settled = readingChoiceAudit(current.readerCrossCheck, "saved", updated, updated.confidenceData, (field) =>
    isInvoiceField(field) && field in fieldPatch && ((current.confidenceData[field] ?? 0) < 1 || current[field] !== updated[field]));
  if (lines === null && !settled) return saveInvoice();
  return resolved.invoices.transaction(async () => {
    const saved = lines === null ? await saveInvoice() : await saveWithLines(lines);
    if (settled) await resolved.tenancyRepository.transaction((transaction) => auditReadingChoice(transaction, saved, actorId, settled));
    return saved;
  });
}

/** For data protection: which fields the readers did not agree on and whose reading was kept. Never a value. */
async function auditReadingChoice(tenancy: OnboardingRepository, invoice: Invoice, actorId: UserId, audit: ReadingChoiceAudit): Promise<void> {
  await tenancy.appendAuditEvent({ businessId: invoice.businessId, actorId, type: "invoice_reading_checked", entityId: invoice.id, metadata: { ...audit } });
}

/** The invoice's coding lines in order, for a member of its business. */
export async function getInvoiceCoding(invoiceId: InvoiceId, actor: OnboardingActor, input: InvoiceDependencies = {}): Promise<InvoiceCodingLine[]> {
  const invoice = await getInvoice(invoiceId, actor, input);
  return dependencies(input).codings.list(invoice.businessId, invoice.id);
}

/**
 * The invoice with its coding and the code last used alone with the same supplier in the same
 * business, offered only while that heading is still active and unblocked.
 */
export async function getInvoiceWithCoding(invoiceId: InvoiceId, actor: OnboardingActor, input: InvoiceDependencies = {}): Promise<{ invoice: Invoice; coding: InvoiceCodingLine[]; suggestedHeadingId: string | null; suggestedBy: "supplier" | "reader" | null }> {
  const resolved = dependencies(input);
  const invoice = await getInvoice(invoiceId, actor, input);
  const coding = await resolved.codings.list(invoice.businessId, invoice.id);
  const key = supplierKey(invoice.supplier);
  // How the owner filed this supplier the last time comes before what a model thinks.
  const learned = key ? await resolved.codings.findSupplierHeading(invoice.businessId, key, invoice.id) : null;
  const headingId = learned?.headingId ?? invoice.readerHeadingId ?? null;
  const heading = headingId ? await resolved.headings.findById(headingId, invoice.businessId) : null;
  const suggestedHeadingId = heading?.isActive && heading.blockedReason === null ? heading.id : null;
  return { invoice, coding, suggestedHeadingId, suggestedBy: suggestedHeadingId === null ? null : learned?.approvedByPerson ? "supplier" : "reader" };
}

const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})$/;

function isCalendarDate(value: unknown): value is string {
  const match = typeof value === "string" ? ISO_DATE.exec(value) : null;
  if (!match) return false;
  const [year, month, day] = match.slice(1).map(Number);
  const parsed = new Date(Date.UTC(year, month - 1, day));
  return parsed.getUTCFullYear() === year && parsed.getUTCMonth() === month - 1 && parsed.getUTCDate() === day;
}

/** Checks a payment answer from a request; amounts come back normalised to pence ("120" → "120.00"). */
export function normalizePayment(input: unknown): InvoicePayment {
  if (input === undefined || input === null) throw new InvoiceError(INVOICE_ERROR_CODES.PAYMENT_REQUIRED);
  const payment = input as Record<string, unknown>;
  if (typeof input !== "object" || !PAYMENT_STATUSES.includes(payment.status as PaymentStatus)) throw new InvoiceError(INVOICE_ERROR_CODES.INVALID_PAYMENT);
  if (payment.bankLine !== undefined && (typeof payment.bankLine !== "string" || !payment.bankLine)) throw new InvoiceError(INVOICE_ERROR_CODES.INVALID_PAYMENT);
  const chosen = payment.bankLine === undefined ? {} : { bankLine: payment.bankLine as string };
  if (payment.status === "paid_privately") return { status: "paid_privately" };
  if (payment.status === "unpaid") return { status: "unpaid", ...chosen };
  const pence = typeof payment.amountDebited === "string" ? penceOf(payment.amountDebited) : null;
  if (typeof payment.accountId !== "string" || !payment.accountId || !isCalendarDate(payment.paidOn) || pence === null || !Number.isSafeInteger(pence) || pence <= 0) {
    throw new InvoiceError(INVOICE_ERROR_CODES.INVALID_PAYMENT);
  }
  return { status: "paid", accountId: payment.accountId, paidOn: payment.paidOn, amountDebited: formatPence(pence), ...chosen };
}

/** The invoice's stored payment columns for an answer. */
export function paymentFields(payment: InvoicePayment): Pick<Invoice, "paymentStatus" | "paidAccountId" | "paidOn" | "amountDebited"> {
  return payment.status === "paid"
    ? { paymentStatus: "paid", paidAccountId: payment.accountId, paidOn: payment.paidOn, amountDebited: payment.amountDebited }
    : { paymentStatus: payment.status, paidAccountId: null, paidOn: null, amountDebited: null };
}

const movementErrors = new Map<MoneyErrorCode, InvoiceErrorCode>([
  [MONEY_ERROR_CODES.MOVEMENT_OUTSIDE_OPEN_YEAR, INVOICE_ERROR_CODES.MOVEMENT_OUTSIDE_OPEN_YEAR],
  [MONEY_ERROR_CODES.MONEY_ACCOUNT_NOT_FOUND, INVOICE_ERROR_CODES.MONEY_ACCOUNT_NOT_FOUND],
  [MONEY_ERROR_CODES.MONEY_ACCOUNT_INACTIVE, INVOICE_ERROR_CODES.MONEY_ACCOUNT_INACTIVE],
  [MONEY_ERROR_CODES.FINANCIAL_YEAR_CLOSED, INVOICE_ERROR_CODES.FINANCIAL_YEAR_CLOSED],
  [MONEY_ERROR_CODES.HEADING_NOT_FOUND, INVOICE_ERROR_CODES.HEADING_NOT_FOUND],
  [MONEY_ERROR_CODES.HEADING_NOT_USABLE, INVOICE_ERROR_CODES.HEADING_NOT_USABLE],
  [MONEY_ERROR_CODES.INVALID_AMOUNT, INVOICE_ERROR_CODES.INVALID_PAYMENT],
  [MONEY_ERROR_CODES.INVALID_MOVEMENT, INVOICE_ERROR_CODES.INVALID_PAYMENT],
]);

/** Runs a movement write and turns the money module's refusals into the invoice's own typed codes. */
export async function asInvoiceError<T>(operation: () => Promise<T>): Promise<T> {
  try {
    return await operation();
  } catch (error) {
    if (error instanceof LedgerError) throw error;
    if (error instanceof MoneyError) throw new InvoiceError(movementErrors.get(error.code) ?? INVOICE_ERROR_CODES.REPOSITORY_CONFLICT);
    throw error;
  }
}

/** The tenancy repository of an open transaction, whose nested transactions run inline (the memory lock is not reentrant). */
function inlineTenancy(tenancy: OnboardingRepository): OnboardingRepository {
  return new Proxy(tenancy, {
    get(target, property) {
      if (property === "transaction") return <T>(operation: (repository: OnboardingRepository) => Promise<T>) => operation(target);
      const value = Reflect.get(target, property, target) as unknown;
      return typeof value === "function" ? value.bind(target) : value;
    },
  });
}

/** What enters the books on the invoice's own date is refused while that period is closed: approved then, it would be in no book and nobody told. */
export async function requireDateOpen(ledger: LedgerStore, invoice: Pick<Invoice, "businessId" | "invoiceDate">): Promise<void> {
  if (invoice.invoiceDate !== null && await ledger.isLocked(invoice.businessId, invoice.invoiceDate)) throw new InvoiceError(INVOICE_ERROR_CODES.INVOICE_DATE_LOCKED);
}

export type InvoiceTransactionDependencies = ReturnType<typeof dependencies>;

const signOf = (invoice: Pick<Invoice, "kind">) => (invoice.kind ?? "invoice") === "credit_note" ? 1 : -1;
/** At most this many are put to the owner, the nearest in time. */
const MAX_LINE_CHOICES = 6;
/** Of a supplier's payments, the nearest in time that are added up to see whether they are this one. */
const MAX_PARTS = 16;

/**
 * The movement already in the books that is this payment, so that the same money is not written twice; null when there is
 * none. One that fits and names the supplier, or paid it before it was taken back, is it. Between several, when none names them (another shop may have charged the
 * same that week), or when the owner says that nothing is paid yet and a cost like it is already filed, only they can tell:
 * with `ask`, they are told which ones (PAYMENT_LINE_CHOICE), and which others of the supplier's add up to it.
 */
async function existingPayment(books: { money: MoneyRepository; bank: BankRepository }, invoice: Invoice, payment: InvoicePayment, ask: boolean): Promise<Movement[] | null> {
  if (payment.status === "paid_privately" || payment.bankLine === "none") return null;
  const paid = payment.status === "paid";
  const near = paid ? payment.paidOn : invoice.invoiceDate;
  if (!near) return null;
  const before = await linesBefore(books, invoice, payment);
  const pence = signOf(invoice) * (paid ? parsePounds(payment.amountDebited) : 0);
  // Several that paid it are one payment, the same that is said now when it is as much, near the day.
  if (paid && payment.bankLine === undefined && before.length > 1 && sumOf(before) === pence && before.every((movement) => movement.moneyAccountId === payment.accountId)
    && before.some((movement) => addDays(near, -PAYMENT_MATCH_DAYS) <= movement.movementDate && movement.movementDate <= addDays(near, PAYMENT_MATCH_DAYS))) return before;
  const fitting = !paid && (invoice.total === null || !isInPounds(invoice.currencyReference)) ? [] : await paymentLines(books, invoice.businessId, {
    pence: signOf(invoice) * parsePounds(paid ? payment.amountDebited : invoice.total!), ...(paid ? { accountId: payment.accountId } : { filed: true }),
    from: addDays(near, -(paid ? PAYMENT_MATCH_DAYS : PAID_EARLY_DAYS)), to: addDays(near, paid ? PAYMENT_MATCH_DAYS : PAID_LATE_DAYS),
  });
  // The one that paid it and still fits is told by that; of several, none is offered alone.
  const fitsStill = before.length === 1 && fitting.some((movement) => movement.id === before[0].id);
  const left = fitsStill ? [] : before;
  const found = fitting.filter((movement) => !left.some((one) => one.id === movement.id));
  const known = new Set([...fitting, ...before].map((movement) => movement.id));
  const together = paid ? await paymentInParts(books, invoice, payment, known) : null;
  if (payment.bankLine !== undefined) {
    const chosen = [left, together ?? [], ...found.map((movement) => [movement])].find((movements) => movements.length > 0 && idsOf(movements) === payment.bankLine);
    if (chosen) return chosen;
    throw new InvoiceError(INVOICE_ERROR_CODES.INVALID_PAYMENT);
  }
  const [its, ...others] = paid && left.length < 2 ? found.filter((movement) => movement.id === invoice.leftLine || namesContact(movement.narrative, invoice.supplier)) : [];
  // Two payments that say the same on the same day are one as good as the other.
  if (its && others.every((movement) => movement.movementDate === its.movementDate && movement.narrative === its.narrative && movement.headingId === its.headingId)) return [its];
  if ((found.length + left.length === 0 && !together) || !ask) return null;
  const away = (movement: Movement) => Math.abs(Date.parse(movement.movementDate) - Date.parse(near));
  const nearest = [...found].sort((left, right) => away(left) - away(right)).slice(0, MAX_LINE_CHOICES);
  throw new InvoiceError(INVOICE_ERROR_CODES.PAYMENT_LINE_CHOICE, [...(left.length > 0 ? [{ ...partsChoice(left), paidBefore: true as const }] : []), ...(together ? [partsChoice(together)] : []), ...found.filter((movement) => nearest.includes(movement)).map(lineChoice)]);
}

const lineChoice = (movement: Movement): PaymentLineChoice => ({ id: movement.id, date: movement.movementDate, narrative: movement.narrative, amount: movement.amount, accountId: movement.moneyAccountId });

const idsOf = (movements: readonly { id: string }[]) => movements.map((movement) => movement.id).join(" ");
const sumOf = (movements: readonly Movement[]) => movements.reduce((sum, movement) => sum + parsePounds(movement.amount), 0);
const partsChoice = (parts: Movement[]): PaymentLineChoice => parts.length === 1 ? lineChoice(parts[0]) : {
  ...lineChoice(parts[0]), id: idsOf(parts), amount: formatPence(sumOf(parts)), parts: parts.map((part) => ({ date: part.movementDate, amount: part.amount })),
};

/**
 * The movements of the same supplier that by themselves or together are exactly this payment, whatever their days: an invoice paid
 * bit by bit, each filed as a cost as it came. `known` are offered already. Only exact, so that whoever buys there every week is not asked each time.
 */
async function paymentInParts(books: { money: MoneyRepository; bank: BankRepository }, invoice: Invoice, payment: Extract<InvoicePayment, { status: "paid" }>, known: ReadonlySet<string>): Promise<Movement[] | null> {
  const [first, last] = [invoice.invoiceDate ?? payment.paidOn, payment.paidOn].sort();
  const pence = signOf(invoice) * parsePounds(payment.amountDebited);
  const away = (movement: Movement) => Math.abs(Date.parse(movement.movementDate) - Date.parse(payment.paidOn));
  const theirs = (await paymentLines(books, invoice.businessId, { pence, parts: true, accountId: payment.accountId, from: addDays(first, -PAID_EARLY_DAYS), to: addDays(last, PAID_LATE_DAYS) }))
    .filter((movement) => !known.has(movement.id) && namesContact(movement.narrative, invoice.supplier)).sort((left, right) => away(left) - away(right)).slice(0, MAX_PARTS);
  return addingUpTo(theirs, pence)?.sort((left, right) => left.movementDate.localeCompare(right.movementDate)) ?? null;
}

/**
 * The bank's line that paid it before it was taken back, or all that did, when they pay nothing else since. Put right, the paper may say another
 * total or day than the bank, so it no longer fits by itself: without asking, a second payment would be written beside the line. Not paid, only a line that is a cost already counts twice.
 */
async function linesBefore(books: { money: MoneyRepository; bank: BankRepository }, invoice: Invoice, payment: InvoicePayment): Promise<Movement[]> {
  const lines: Movement[] = [];
  for (const id of invoice.leftLine?.split(" ") ?? []) {
    const line = await books.money.findMovement(id, invoice.businessId);
    if (!line || line.deletedAt !== null || Math.sign(parsePounds(line.amount)) !== signOf(invoice)) continue;
    const free = await paymentLines(books, invoice.businessId, { pence: parsePounds(line.amount), from: line.movementDate, to: line.movementDate, ...(payment.status === "paid" ? {} : { filed: true }) });
    lines.push(...free.filter((movement) => movement.id === line.id));
  }
  return lines.sort((left, right) => left.movementDate.localeCompare(right.movementDate));
}

/**
 * Writes the invoice's movements for a payment inside the caller's transaction: one per coding line
 * when paid (negative for an invoice, positive for a credit note), none otherwise. Returns the bank's lines that the ones
 * taken out had answered, back in «Por revisar»: their entries are posted once this is saved.
 */
export async function writeInvoiceMovements(
  resolved: InvoiceTransactionDependencies,
  transactionTenancy: OnboardingRepository,
  actorId: UserId,
  invoice: Invoice,
  payment: InvoicePayment,
): Promise<string[]> {
  const context: MovementWriteContext = { businessId: invoice.businessId, actorId, tenancy: inlineTenancy(transactionTenancy), money: resolved.money, headings: resolved.headings, ledger: resolved.ledger };
  if (payment.status !== "paid") {
    return asInvoiceError(async () => {
      const gone = await resolved.money.listInvoiceMovements(invoice.businessId, invoice.id);
      await replaceInvoiceMovements(context, invoice.id, []);
      return restoreAnsweredLines(context, invoice.id, gone);
    });
  }
  const lines = await resolved.codings.list(invoice.businessId, invoice.id);
  const sign = signOf(invoice);
  const shares = shareDebit(lines.map((line) => parsePounds(line.amount)), parsePounds(payment.amountDebited));
  const narrative = invoiceNarrative(invoice.supplier, invoice.invoiceNumber);
  const rows = lines.flatMap((line, index) => shares[index] === 0 ? [] : [{
    accountId: payment.accountId,
    date: payment.paidOn,
    narrative,
    headingId: line.headingId,
    amount: formatPence(sign * shares[index]),
  }]);
  await asInvoiceError(() => replaceInvoiceMovements(context, invoice.id, rows));
  return [];
}

/**
 * Records how an invoice was paid inside the caller's transaction: with the movement already in the books (or several) when that is the
 * payment, matched with it as from «Por revisar», else with movements of its own. The line keeps its category, which only
 * counts again if it is ever let go. Returns the payment as it stands, on the day the bank took it, and that movement:
 * its entry has to be posted again once this is saved. `joined` is the allocation between them. `restored`: as writeInvoiceMovements.
 */
export async function payInvoice(resolved: InvoiceTransactionDependencies, transactionTenancy: OnboardingRepository, actorId: UserId, invoice: Invoice, payment: InvoicePayment, options: { ask: boolean }): Promise<{ payment: InvoicePayment; matched: string[]; joined?: string; restored: string[] }> {
  const books = { money: resolved.money, ledger: resolved.ledger, bank: await bankFor(resolved.money, resolved.bank) };
  const existing = await existingPayment(books, invoice, payment, options.ask);
  const restored = await writeInvoiceMovements(resolved, transactionTenancy, actorId, invoice, existing ? { status: "unpaid" } : payment);
  if (!existing) return { payment, matched: [], restored };
  const joined: string[] = [];
  for (const movement of existing) joined.push(await asInvoiceError(() => matchInvoicePayment(books, invoice.businessId, invoice, movement)));
  const last = existing.at(-1)!;
  // What paid a part of it leaves the rest owed, also when it was said to be paid: with less only if that is what was said.
  const owed = isInPounds(invoice.currencyReference) ? Math.min(parsePounds(invoice.total!), payment.status === "paid" ? parsePounds(payment.amountDebited) : Infinity) : 0;
  if (Math.abs(sumOf(existing)) < owed) return { payment: { status: "unpaid" }, matched: existing.map((movement) => movement.id), joined: joined.join(" "), restored };
  return { payment: { status: "paid", accountId: last.moneyAccountId, paidOn: last.movementDate, amountDebited: formatPence(Math.abs(sumOf(existing))), bankLine: idsOf(existing) }, matched: existing.map((movement) => movement.id), joined: joined.join(" "), restored };
}

/** Payment audit metadata: ids only, never amounts or names. */
export function paymentAudit(payment: InvoicePayment): Record<string, unknown> {
  return payment.status === "paid" ? { paymentStatus: payment.status, moneyAccountId: payment.accountId, ...(payment.bankLine && payment.bankLine !== "none" ? { movementId: payment.bankLine } : {}) } : { paymentStatus: payment.status };
}

/**
 * Approves a coded invoice and records how it was paid. A payment from a business account creates
 * the invoice's movements in the same transaction; any refusal leaves nothing written.
 */
export async function approveInvoice(invoiceId: InvoiceId, actor: OnboardingActor, input: InvoiceDependencies = {}, payment?: unknown, seen?: string): Promise<Invoice> {
  const actorId = await resolveOnboardingActor(dependencies(input).tenancyRepository, actor);
  return approve(invoiceId, actorId, input, payment, null, seen);
}

/**
 * LH-082 (AUT-4): the reader's automatic entry of an invoice that passed every check, for a business with auto-accept on.
 * The same approval as a person's (same transaction, writes and refusals), in the uploader's name and audited as the
 * reader's; only the reader's confidence gate is not asked, since the reader never claims 0.8 (LOCAL_READ_CONFIDENCE). The
 * document does not say how it was paid, so it goes in as not paid yet: payable, offered against the bank lines later.
 * The caller (settleInvoiceReading) decides whether the reading earned it; nothing else may call this. `stillClear` asks it
 * again inside the approval's transaction, about the invoice as it stands there: false refuses it with nothing written.
 */
export async function approveReaderInvoice(invoiceId: InvoiceId, actorId: UserId, input: InvoiceDependencies, stillClear: (latest: Invoice) => Promise<boolean>): Promise<Invoice> {
  return approve(invoiceId, actorId, input, { status: "unpaid" }, { stillClear });
}

async function approve(invoiceId: InvoiceId, actorId: UserId, input: InvoiceDependencies, payment: unknown, auto: { stillClear: (latest: Invoice) => Promise<boolean> } | null, seen?: string): Promise<Invoice> {
  const resolved = dependencies(input);
  const ready = auto ? requiredFieldsPresent : validForApproval;
  const current = await getInvoice(invoiceId, actorId, input);
  const membership = await createTenantContext(resolved.tenancyRepository).getMembership(actorId, current.businessId);
  try {
    requireCapability(membership!, "edit_finance");
  } catch {
    throw new InvoiceError(INVOICE_ERROR_CODES.INSUFFICIENT_CAPABILITY);
  }
  if (current.reviewState === "approved") throw new InvoiceError(INVOICE_ERROR_CODES.INVALID_STATE);
  if (current.voidedAt) throw new InvoiceError(INVOICE_ERROR_CODES.INVOICE_VOIDED);
  // What is approved is what the person saw; the write below is refused too if it changes from here on.
  if (seen !== undefined && seen !== current.updatedAt) throw new InvoiceError(INVOICE_ERROR_CODES.REPOSITORY_CONFLICT);
  if (currencyNotChosen(current)) throw new InvoiceError(INVOICE_ERROR_CODES.CURRENCY_NOT_CHOSEN);
  if (!ready(current)) throw new InvoiceError(INVOICE_ERROR_CODES.INVALID_FOR_APPROVAL);
  await requireApprovableCoding(current, resolved.codings);
  const answer = normalizePayment(payment);
  const { purchases, profileReader } = await resolvePurchases(input);
  const approvedCoding = await resolved.codings.list(current.businessId, current.id);
  // The supplier's number that covers the invoice is written on it at approval: a later change to the supplier leaves the books as approved.
  const gstEvidence = purchases ? await supplierGstEvidence(current, purchases) : current.supplierGstNumber ?? null;
  const paperLines = purchases ? await purchases.listInvoiceLines(current.businessId, current.id) : undefined;
  if (purchases) {
    const profile = await profileReader.profileAt(current.businessId, current.invoiceDate ?? new Date().toISOString().slice(0, 10));
    const reasons = await reviewReasons({ invoice: { ...current, supplierGstNumber: gstEvidence }, lines: paperLines!, codings: approvedCoding, profile });
    const refusal = reasons.map((reason) => reasonErrors[reason])[0];
    if (refusal) throw new InvoiceError(refusal);
  }
  const supplier = purchases && current.contactId ? await survivingContact(purchases, current.businessId, current.contactId) : null;
  const lesson = supplierLesson(current, approvedCoding, answer);
  const taught = supplier ? SUPPLIER_DEFAULTS.filter((key) => supplier[key] === null && lesson[key] !== null) : [];

  let matched: string[] = [];
  const approveInTransaction: ApprovalTransaction = async (transactionTenancy) => {
      const latest = await resolved.invoices.findById(invoiceId);
      if (!latest || latest.reviewState === "approved" || latest.voidedAt) throw new InvoiceError(INVOICE_ERROR_CODES.REPOSITORY_CONFLICT);
      if (currencyNotChosen(latest)) throw new InvoiceError(INVOICE_ERROR_CODES.CURRENCY_NOT_CHOSEN);
      if (!ready(latest) || (auto && !(await auto.stillClear(latest)))) throw new InvoiceError(INVOICE_ERROR_CODES.INVALID_FOR_APPROVAL);
      await requireDateOpen(resolved.ledger, latest);
      const document = await resolved.documentRepository.findById(current.documentId);
      if (!document || document.businessId !== current.businessId) throw new InvoiceError(INVOICE_ERROR_CODES.DOCUMENT_NOT_FOUND);
      const previousDocumentStatus = await resolved.documentRepository.getStatus(current.documentId);
      const at = new Date().toISOString();
      const before = {
        ...(current.beforeApproval ?? { reviewState: current.reviewState, confidenceData: current.confidenceData, coding: approvedCoding, ...(paperLines ? { lines: paperLines } : {}) }),
        approval: {
          at, documentStatus: previousDocumentStatus ?? document.status, supplierGstNumber: current.supplierGstNumber ?? null, taught,
          ...(approvedCoding.some((line) => line.isAsset) && current.kind !== "credit_note" ? { asset: true as const } : {}),
        },
      } satisfies BeforeApproval;
      const approving: Invoice = { ...current, ...(gstEvidence ? { supplierGstNumber: gstEvidence } : {}), ...(auto ? { approvedBy: "reader" as const } : {}), reviewState: "approved", kind: current.kind ?? "invoice", voidedAt: current.voidedAt ?? null, updatedAt: at };
      try {
        // Movements first: their typed refusal (wrong account, closed year…) wins over the invoice's own keys.
        const written = await payInvoice(resolved, transactionTenancy, actorId, approving, answer, { ask: !auto });
        matched = written.matched;
        const saved = await resolved.invoices.updateIfUnchanged({ ...approving, leftLine: undefined, beforeApproval: { ...before, approval: { ...before.approval, ...(written.joined ? { joined: written.joined } : {}) } }, ...paymentFields(written.payment) }, current.reviewState, current.updatedAt);
      if (!await setDocumentState(resolved.documentRepository, saved.documentId, "approved")) {
        throw new InvoiceError(INVOICE_ERROR_CODES.DOCUMENT_NOT_FOUND);
      }
      await transactionTenancy.appendAuditEvent({
        businessId: saved.businessId,
        actorId,
        type: "invoice_approved",
        entityId: saved.id,
        metadata: { ...paymentAudit(written.payment), ...(auto ? AUTO_ACCEPT_AUDIT : {}) },
      });
      const choices = readingChoiceAudit(saved.readerCrossCheck, "approved", saved, saved.confidenceData);
      if (choices) await auditReadingChoice(transactionTenancy, saved, actorId, choices);
      return saved;
    } catch (error) {
      if (previousDocumentStatus) await setDocumentState(resolved.documentRepository, latest.documentId, previousDocumentStatus);
      throw error;
    }
  };

  // The money transaction is taken before the invoice and tenancy locks, the same order as the money service, so the memory locks never cross.
  // The PostgreSQL tenancy transaction rewrites errors it does not know, so a refused period is kept aside and rethrown as it was.
  let refusal: LedgerError | undefined;
  const guarded: ApprovalTransaction = async (transactionTenancy) => {
    try {
      return await approveInTransaction(transactionTenancy);
    } catch (error) {
      if (error instanceof LedgerError) refusal = error;
      throw error;
    }
  };
  let approved: Invoice;
  const bank = await bankFor(resolved.money, resolved.bank);
  try {
    approved = await resolved.money.transaction(async () => {
      // The reader files bank lines by itself only when they pay nothing open (bank/open-item-doubt.ts): one at a time (LH-082).
      await resolved.money.lockYears(current.businessId);
      return bank.settling(current.businessId, async () => {
        if (resolved.transaction) return resolved.transaction(guarded);
        return resolved.invoices.transaction(async () => {
          return resolved.tenancyRepository.transaction((transaction) => guarded(transaction));
        });
      });
    });
  } catch (error) {
    throw refusal ?? error;
  }
  // Supplier memory is a convenience: the invoice is already approved, so a failure here must not undo it.
  // Only a printed number teaches the supplier: the one written at approval may be the supplier's own, and the owner may have cleared it since.
  if (purchases) await learnSupplier(purchases, { ...approved, supplierGstNumber: current.supplierGstNumber ?? null }, approvedCoding, answer).catch(() => undefined);
  await emit({ kind: "invoice_approved", businessId: approved.businessId, invoiceId: approved.id }, actorId, { tenancy: resolved.tenancyRepository });
  for (const movementId of matched) await emit({ kind: "movement_allocated", businessId: approved.businessId, movementId }, actorId, { tenancy: resolved.tenancyRepository });
  return approved;
}

export { setDocumentState };
