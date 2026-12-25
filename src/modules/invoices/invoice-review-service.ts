import { createInvoiceRepository, currencyNotChosen, getInvoiceWithCoding, approveInvoice as approveTask8Invoice, updateInvoice, InvoiceError, INVOICE_ERROR_CODES, resolveDefaultDocumentRepository, resolvePurchases, type Invoice, type InvoiceCodingInput, type InvoiceCodingLine, type InvoiceDependencies, type InvoiceKind, type InvoicePatch, type InvoiceRepository, type PaymentStatus } from "./invoice-service";
import { bankPaymentsOf } from "./invoice-payment-service";
import { OCR_FIELD_NAMES, type InvoiceId, type OcrFieldName } from "./ocr-provider";
import type { InvoiceWarning } from "../worker/contract";
import { resolveDefaultMoneyRepository } from "../accounting/money-repository";
import { bankFor } from "../bank/payment-lines";
import { paymentMayBeFiled, repeatedInvoice, supplierKnown, unusualTotal } from "./reader-doubts";
import { isInvoiceField, readerChoices, type ReaderChoice } from "./reader-choices";
import { isInPounds, paperNotes, type PaperNoteCode } from "./reader-paper";
import type { Document } from "../documents/document-service";
import type { ProfileRepository } from "../profile/repository";
import { survivingContact } from "../purchases/repository";
import type { BusinessId } from "../tenancy/types";
import { defaultOnboardingRepository, resolveOnboardingActor, type OnboardingActor } from "../tenancy/business-service";
import { BusinessLifecycleError, requireOperationalMembership } from "../tenancy/business-lifecycle-service";
import { AuthorizationError, requireCapability } from "../permissions/authorize";
import { businessAutoAccepts } from "../worker/auto-accept";

export type InvoiceReviewDependencies = InvoiceDependencies & {
  /** LH-082: the profile facts that hold the business's auto-accept choice; without them the review does not say that a new supplier keeps the invoice waiting. */
  readerSettings?: Pick<ProfileRepository, "listFacts"> | null;
};
export type DraftFieldPatch = Partial<Pick<Invoice, "supplier" | "invoiceNumber" | "invoiceDate" | "dueDate" | "subtotal" | "taxAmount" | "total" | "currencyReference" | "expenseCategoryReference" | "notes">> & Pick<InvoicePatch, "kind" | "currencyChosen" | "approving">;

export interface UpdateInvoiceDraftInput {
  invoiceId: InvoiceId;
  fields?: DraftFieldPatch;
  /** Replaces the coding lines together with the field changes; omitted keeps them. */
  coding?: InvoiceCodingInput;
  [field: string]: unknown;
}

export interface InvoiceReview {
  invoice: Invoice;
  coding: InvoiceCodingLine[];
  suggestedHeadingId: string | null;
  /** Where the suggestion comes from: the supplier's last invoice, or the reader. */
  suggestedBy: "supplier" | "reader" | null;
  kind: InvoiceKind;
  payment: { status: PaymentStatus | null; accountId: string | null; paidOn: string | null; amountDebited: string | null; /** What bank lines matched to it paid. */ bankLinesPence: number; /** What of that somebody typed by hand. */ typedPence: number };
  voidedAt: string | null;
  document: Omit<Document, "privateObjectKey">;
  documentDownloadUrl: string;
  /** LH-082: the local reader's warnings on fields the owner has not yet confirmed or changed; the screen translates `code`. */
  warnings: ReviewWarning[];
  /** The details the readers did not agree on and the owner has not settled yet, with the values to choose from. The lines are not asked: they stay a warning on the paper. */
  choices: ReaderChoice[];
  /** The invoice this one may repeat, while it waits: what the owner compares it with. */
  repeats: string | null;
}

/** The reader's warning, or a note on why the paper waits for the owner: on the "document", or on the currency when it has none. */
export type ReviewWarning = InvoiceWarning | { field: "document" | "currencyReference"; code: PaperNoteCode };

function openChoices(invoice: Invoice): ReaderChoice[] {
  if (invoice.reviewState === "approved" || invoice.voidedAt) return [];
  return readerChoices(invoice.readerCrossCheck).filter(({ field }) => isInvoiceField(field) && (invoice.confidenceData[field] ?? 0) < 1);
}

/** A field the owner confirmed or changed has confidence 1: its warning has been dealt with. */
async function openWarnings(invoice: Invoice, repeats: string | null, dependencies: InvoiceReviewDependencies): Promise<ReviewWarning[]> {
  const open: ReviewWarning[] = (invoice.readerWarnings ?? []).filter((warning) => {
    const field = warning.field as OcrFieldName;
    return !(OCR_FIELD_NAMES.includes(field) && invoice.confidenceData[field] >= 1);
  });
  const note = (code: PaperNoteCode) => open.push({ field: "document", code });
  // LH-082: what the paper looks like, until the owner has said it is a credit note.
  for (const code of paperNotes(invoice.readerPaper)) if (!(code === "paper_credit_note" && invoice.kind === "credit_note")) note(code);
  // Approved as it stands, its figures would count as pounds.
  if ((invoice.readerPaper && invoice.currencyReference && !isInPounds(invoice.currencyReference)) || currencyNotChosen(invoice)) note("paper_not_pounds");
  const currency = (code: PaperNoteCode) => open.push({ field: "currencyReference", code });
  if (invoice.readerCurrency === "jersey" && invoice.confidenceData.currencyReference < 1) currency("paper_jersey_pounds");
  if (!invoice.currencyReference && invoice.readerCurrency === "other") currency("paper_other_currency");
  else if (invoice.readerPaper && !invoice.currencyReference) currency("paper_no_currency");
  if (invoice.readerUnproven) note("paper_not_proven");
  if (invoice.reviewState === "approved" || invoice.voidedAt) return open;
  // Only a business whose readings go in by themselves wonders why this one did not.
  if (invoice.readerPaper && await businessAutoAccepts(invoice.businessId, dependencies.readerSettings)) {
    const { purchases } = await resolvePurchases(dependencies);
    if (!supplierKnown(purchases && invoice.contactId ? await survivingContact(purchases, invoice.businessId, invoice.contactId) : null)) note("paper_new_supplier");
    else if (await unusualTotal(invoice, dependencies.invoices ?? defaultInvoiceRepository())) note("paper_unusual_total");
  }
  if (repeats) note("paper_possible_duplicate");
  const money = dependencies.money ?? resolveDefaultMoneyRepository();
  if (await paymentMayBeFiled(invoice, money, await bankFor(money, dependencies.bank))) note("paper_payment_filed");
  return open;
}

export type InvoiceListItem = Invoice & { documentStatus: Document["status"] };

const INVOICE_REPOSITORY_KEY = Symbol.for("ledgerharbour.task8.inMemoryInvoiceRepository");
type GlobalState = typeof globalThis & { [key: symbol]: unknown };

function defaultInvoiceRepository(): InvoiceRepository {
  const state = globalThis as GlobalState;
  const existing = state[INVOICE_REPOSITORY_KEY] as InvoiceRepository | undefined;
  if (existing && typeof existing.findById === "function" && typeof existing.listByBusinessId === "function") return existing;
  const repository = createInvoiceRepository();
  Object.defineProperty(state, INVOICE_REPOSITORY_KEY, { configurable: false, enumerable: false, writable: false, value: repository });
  return repository;
}

export const INVOICE_REVIEW_ERROR_CODES = {
  BUSINESS_ACCESS_DENIED: "BUSINESS_ACCESS_DENIED",
  INACTIVE_BUSINESS: "INACTIVE_BUSINESS",
} as const;

function fieldsFrom(input: UpdateInvoiceDraftInput): DraftFieldPatch {
  if (input.fields && typeof input.fields === "object") return input.fields;
  const fields = { ...input } as Record<string, unknown>;
  Reflect.deleteProperty(fields, "invoiceId");
  Reflect.deleteProperty(fields, "fields");
  Reflect.deleteProperty(fields, "coding");
  return fields as DraftFieldPatch;
}

export async function updateInvoiceDraft(input: UpdateInvoiceDraftInput, actor: OnboardingActor, dependencies: InvoiceReviewDependencies = {}): Promise<Invoice> {
  return updateInvoice(input.invoiceId, actor, fieldsFrom(input), dependencies, input.coding);
}

export async function approveInvoice(invoiceId: InvoiceId, actor: OnboardingActor, dependencies: InvoiceReviewDependencies = {}, payment?: unknown, seen?: string): Promise<Invoice> {
  return approveTask8Invoice(invoiceId, actor, dependencies, payment, seen);
}

export async function getInvoiceReview(invoiceId: InvoiceId, actor: OnboardingActor, dependencies: InvoiceReviewDependencies = {}): Promise<InvoiceReview> {
  const { invoice, coding, suggestedHeadingId, suggestedBy } = await getInvoiceWithCoding(invoiceId, actor, dependencies);
  const document = await (dependencies.documentRepository ?? resolveDefaultDocumentRepository()).findById(invoice.documentId);
  if (!document) {
    throw new InvoiceError(INVOICE_ERROR_CODES.DOCUMENT_NOT_FOUND);
  }
  const safeDocument = { ...document };
  Reflect.deleteProperty(safeDocument, "privateObjectKey");
  const waits = invoice.reviewState !== "approved" && !invoice.voidedAt;
  const repeats = waits ? (await repeatedInvoice(invoice, dependencies.invoices ?? defaultInvoiceRepository()))?.id ?? null : null;
  const payment = { status: invoice.paymentStatus ?? null, accountId: invoice.paidAccountId ?? null, paidOn: invoice.paidOn ?? null, amountDebited: invoice.amountDebited ?? null, ...(invoice.reviewState === "approved" && !invoice.voidedAt ? await bankPaymentsOf(invoice, dependencies) : { bankLinesPence: 0, typedPence: 0 }) };
  return { invoice, coding, suggestedHeadingId, suggestedBy, kind: invoice.kind ?? "invoice", payment, voidedAt: invoice.voidedAt ?? null, document: safeDocument, documentDownloadUrl: `/api/documents/${document.id}/download`, warnings: await openWarnings(invoice, repeats, dependencies), choices: openChoices(invoice), repeats };
}

export async function listInvoices(businessId: BusinessId, actor: OnboardingActor, dependencies: InvoiceReviewDependencies = {}): Promise<InvoiceListItem[]> {
  const tenancy = dependencies.tenancyRepository ?? defaultOnboardingRepository;
  const invoices = dependencies.invoices ?? defaultInvoiceRepository();
  const actorId = await resolveOnboardingActor(tenancy, actor);
  try {
    const membership = await requireOperationalMembership(tenancy, actorId, businessId);
    requireCapability(membership, "read_finance");
    const [values, documents] = await Promise.all([
      invoices.listByBusinessId(businessId),
      (dependencies.documentRepository ?? resolveDefaultDocumentRepository()).listByBusinessId(businessId),
    ]);
    const statusOf = new Map(documents.map((document) => [document.id, document.status]));
    // A broken document link is not returned as an invoice review row.
    return values.flatMap((invoice) => {
      const documentStatus = statusOf.get(invoice.documentId);
      return documentStatus ? [{ ...invoice, documentStatus }] : [];
    });
  } catch (error) {
    if (error instanceof BusinessLifecycleError || error instanceof AuthorizationError) throw error;
    throw error;
  }
}
