import { resolveDefaultHeadingRepository } from "../accounting/heading-service";
import { resolveDefaultMoneyRepository } from "../accounting/money-repository";
import { can } from "../permissions/authorize";
import { defaultOnboardingRepository, resolveOnboardingActor, type OnboardingActor } from "../tenancy/business-service";
import { createTenantContext } from "../tenancy/tenant-context";
import type { BusinessId } from "../tenancy/types";
import { getInvoiceReview, listInvoices, type InvoiceListItem, type InvoiceReview, type InvoiceReviewDependencies } from "./invoice-review-service";
import type { InvoiceKind } from "./invoice-service";
import { readersAgreed } from "./reader-choices";

/** At most this many are described at once; the count is always of all of them. */
export const MAX_PENDING_INVOICES = 50;
const AT_ONCE = 5;

/** One invoice waiting for the owner, with what a list needs to say whether it can be approved as it stands. */
export interface PendingInvoice {
  id: string;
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

/** The invoices waiting for the owner, newest first. Only reads: approving goes through the review's own route and checks. */
export async function listPendingInvoices(businessId: BusinessId, actor: OnboardingActor, dependencies: InvoiceReviewDependencies = {}): Promise<PendingInvoices> {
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
        id: invoice.id, documentId: invoice.documentId, supplier: invoice.supplier, invoiceDate: invoice.invoiceDate, total: invoice.total, taxAmount: invoice.taxAmount,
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
