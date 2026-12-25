import { resolveDefaultHeadingRepository } from "../accounting/heading-service";
import { resolveDefaultMoneyRepository } from "../accounting/money-repository";
import { can } from "../permissions/authorize";
import { defaultOnboardingRepository, resolveOnboardingActor, type OnboardingActor } from "../tenancy/business-service";
import { createTenantContext } from "../tenancy/tenant-context";
import type { BusinessId } from "../tenancy/types";
import { bankFor } from "../bank/payment-lines";
import { getInvoiceReview, listInvoices, type InvoiceListItem, type InvoiceReview, type InvoiceReviewDependencies } from "./invoice-review-service";
import { resolveDefaultDocumentRepository, resolveDefaultInvoiceRepository, resolvePurchases, type InvoiceKind, type InvoiceRepository } from "./invoice-service";
import type { InvoiceId } from "./ocr-provider";
import { resolveInvoiceCodingRepository } from "./invoice-coding-repository";
import type { DocumentRepository } from "../documents/document-service";
import { remembered } from "../shared/remembered";
import { readersAgreed } from "./reader-choices";

/** At most this many are described at once; the count is always of all of them. */
export const MAX_PENDING_INVOICES = 50;
const AT_ONCE = 5;

/** One invoice waiting for the owner, with what a list needs to say whether it can be approved as it stands. */
export interface PendingInvoice {
  id: string;
  /** The version described here: approving says it, and one changed since is not approved as it was. */
  updatedAt: string;
  documentId: string;
  supplier: string | null;
  invoiceDate: string | null;
  total: string | null;
  taxAmount: string | null;
  currencyReference: string | null;
  kind: InvoiceKind;
  /** The paper could not be read, so there is nothing to approve yet. */
  unread: boolean;
  /** Somebody already confirmed or changed one of its details. */
  started: boolean;
  isReceipt: boolean;
  /** Two readers read the whole paper and left nothing in doubt. */
  agreed: boolean;
  coding: InvoiceReview["coding"];
  headingId: string | null;
  categoryName: string | null;
  warnings: { field: string; code: string }[];
  choices: InvoiceReview["choices"];
}

export interface PendingInvoices {
  total: number;
  canEdit: boolean;
  invoices: PendingInvoice[];
  /** The business's active accounts, when it has an open year to record a payment in. */
  accounts: { id: string; name: string; kind: "bank" | "cash" }[];
}

export const isPendingInvoice = (invoice: Pick<InvoiceListItem, "reviewState" | "voidedAt">) => invoice.reviewState !== "approved" && !invoice.voidedAt;

/**
 * The review's repositories, each asked the same thing once while the list is made: every row looks for its duplicates among
 * all the invoices, and for its payment among a year's movements. The suppliers' store is found first, because it is chosen
 * by which invoices are given.
 */
async function rememberedDependencies(given: InvoiceReviewDependencies): Promise<InvoiceReviewDependencies> {
  const invoices = given.invoices ?? resolveDefaultInvoiceRepository();
  const { purchases, profileReader } = await resolvePurchases({ ...given, invoices });
  const documents = given.documentRepository ?? resolveDefaultDocumentRepository();
  const listed = remembered(invoices);
  const papers = remembered(documents);
  // One row at a time is asked for by its id: it is in the list already read.
  const from = async <Row extends { id: string }>(rows: Promise<Row[]> | undefined, id: string) => (await rows)?.find((row) => row.id === id) ?? null;
  let businessId: BusinessId | undefined;
  const list = <Row,>(repository: { listByBusinessId(id: BusinessId): Promise<Row[]> }) => (id: BusinessId) => { businessId = id; return repository.listByBusinessId(id); };
  return {
    ...given,
    invoices: Object.assign(Object.create(listed) as InvoiceRepository, {
      listByBusinessId: list(listed),
      findById: async (id: InvoiceId) => (businessId && await from(listed.listByBusinessId(businessId), id)) || listed.findById(id),
    }),
    documentRepository: Object.assign(Object.create(papers) as DocumentRepository, {
      listByBusinessId: list(papers),
      findById: async (id: string) => (businessId && await from(papers.listByBusinessId(businessId), id)) || papers.findById(id),
    }),
    tenancyRepository: remembered(given.tenancyRepository ?? defaultOnboardingRepository),
    codings: given.codings ?? resolveInvoiceCodingRepository(invoices),
    headings: remembered(given.headings ?? resolveDefaultHeadingRepository()),
    money: remembered(given.money ?? resolveDefaultMoneyRepository()),
    bank: remembered(await bankFor(given.money, given.bank)),
    ...(purchases ? { purchases: remembered(purchases) } : {}),
    profileReader,
    readerSettings: given.readerSettings ? remembered(given.readerSettings) : given.readerSettings,
  };
}

/** The invoices waiting for the owner, newest first. Only reads: approving goes through the review's own route and checks. */
export async function listPendingInvoices(businessId: BusinessId, actor: OnboardingActor, given: InvoiceReviewDependencies = {}): Promise<PendingInvoices> {
  const dependencies = await rememberedDependencies(given);
  const tenancy = dependencies.tenancyRepository ?? defaultOnboardingRepository;
  const actorId = await resolveOnboardingActor(tenancy, actor);
  const pending = (await listInvoices(businessId, actorId, dependencies)).filter(isPendingInvoice)
    .sort((left, right) => right.createdAt.localeCompare(left.createdAt) || right.id.localeCompare(left.id));
  const shown = pending.slice(0, MAX_PENDING_INVOICES);
  const membership = await createTenantContext(tenancy).getMembership(actorId, businessId);
  const money = dependencies.money ?? resolveDefaultMoneyRepository();
  const [headings, accounts, years] = shown.length === 0 ? [[], [], []] : await Promise.all([
    (dependencies.headings ?? resolveDefaultHeadingRepository()).listByBusinessId(businessId), money.listAccounts(businessId), money.listYears(businessId),
  ]);
  const names = new Map(headings.map((heading) => [heading.id, heading.displayName]));
  const invoices: PendingInvoice[] = [];
  for (let from = 0; from < shown.length; from += AT_ONCE) {
    invoices.push(...await Promise.all(shown.slice(from, from + AT_ONCE).map(async (invoice) => {
      const review = await getInvoiceReview(invoice.id, actorId, dependencies);
      const headingId = review.coding[0]?.headingId ?? review.suggestedHeadingId;
      return {
        id: invoice.id, updatedAt: invoice.updatedAt, documentId: invoice.documentId, supplier: invoice.supplier, invoiceDate: invoice.invoiceDate, total: invoice.total, taxAmount: invoice.taxAmount,
        currencyReference: invoice.currencyReference, kind: review.kind, unread: invoice.documentStatus === "failed",
        started: Object.values(invoice.confidenceData ?? {}).some((score) => score >= 1),
        isReceipt: invoice.readerPaper?.kind === "receipt", agreed: readersAgreed(invoice),
        coding: review.coding, headingId, categoryName: headingId ? names.get(headingId) ?? null : null,
        warnings: review.warnings.map(({ field, code }) => ({ field, code })), choices: review.choices,
      };
    })));
  }
  return {
    total: pending.length,
    canEdit: Boolean(membership && can(membership.role, "edit_finance")),
    invoices,
    accounts: years.some((year) => year.status === "open") ? accounts.filter((account) => account.isActive).map(({ id, name, kind }) => ({ id, name, kind })) : [],
  };
}
