import Link from "next/link";

import { readOnce } from "@/db/read-once";
import { getCurrentIdentity } from "@/modules/auth/session";
import { listInvoices, type InvoiceListItem } from "@/modules/invoices/invoice-review-service";
import { messages, type SupportedLocale } from "@/i18n/config";
import type { BusinessId } from "@/modules/tenancy/types";
import { getPersistenceContext } from "@/modules/persistence/repository-factory";
import { BusinessLifecycleError, LIFECYCLE_ERROR_CODES } from "@/modules/tenancy/business-lifecycle-service";
import { AUTHORIZATION_ERROR_CODES, AuthorizationError } from "@/modules/permissions/authorize";
import { Badge, ButtonLink, EmptyState, Notice, PageHeader, SearchableRows } from "@/ui/primitives";
import { listDocuments } from "@/modules/documents/document-list-service";
import { failureFromSummary, invoicesUseReader, type InvoiceReadingFailure } from "@/modules/invoices/invoice-reading";
import { invoiceReviewDependencies } from "@/modules/invoices/invoice-route-support";
import { isPendingInvoice, listPendingInvoices, type PendingInvoices as PendingInvoicesData } from "@/modules/invoices/pending-invoices";

import styles from "../_money/money.module.css";
import { viewerCanEdit } from "../_money/viewer-access";
import type { StoredPaper } from "../upload/paper-queue";
import rowStyles from "./_components/invoice-rows.module.css";
import { dateText, inYourFavour, lacksPayment, totalText } from "./_components/invoice-text";
import { PendingInvoices as PendingInvoicesPanel } from "./_components/PendingInvoices";
import { RowArrow } from "./_components/RowArrow";
import { FollowedPapers } from "./FollowedPapers";
import InvoiceFilters from "./InvoiceFilters";

type Filter = "needs_review" | "unpaid" | "all" | "failed";
const FILTERS: Filter[] = ["needs_review", "unpaid", "all", "failed"];

async function drawInvoicesPage({ params, searchParams }: { params: Promise<{ businessId: string }>; searchParams?: Promise<{ status?: string; locale?: string }> }) {
  const { businessId } = await params;
  const query = await searchParams;
  const locale: SupportedLocale = query?.locale === "es" ? "es" : "en";
  // An older link to "approved" lands on the whole list, where each one says how it stands.
  const requested: Filter | null = FILTERS.find((value) => value === query?.status) ?? (query?.status ? "all" : null);
  const preservedQuery = new URLSearchParams({ locale });
  if (query?.status) preservedQuery.set("status", query.status);
  const copy = messages[locale].invoices;
  const captureCopy = messages[locale].capture;
  let invoices: InvoiceListItem[] = [];
  let listError: "business_unavailable" | null = null;
  const identity = await getCurrentIdentity();
  const canEdit = await viewerCanEdit(businessId);
  if (identity) {
    const persistence = getPersistenceContext();
    try {
      invoices = await listInvoices(businessId as BusinessId, identity, {
        tenancyRepository: persistence.tenancyRepository,
        documentRepository: persistence.documentRepository,
        invoices: persistence.invoiceRepository,
      });
    } catch (error) {
      if ((error instanceof BusinessLifecycleError && error.code === LIFECYCLE_ERROR_CODES.BUSINESS_NOT_FOUND) || (error instanceof AuthorizationError && error.code === AUTHORIZATION_ERROR_CODES.BUSINESS_ACCESS_DENIED)) {
        listError = "business_unavailable";
      } else {
        throw error;
      }
    }
  }
  const unpaid = (invoice: InvoiceListItem) => invoice.reviewState === "approved" && !invoice.voidedAt && invoice.paymentStatus === "unpaid" && !lacksPayment(invoice) && !inYourFavour(invoice);
  // Thrown away by the owner before approving it: kept, and only listed under "all".
  const discarded = (invoice: InvoiceListItem) => invoice.reviewState !== "approved" && Boolean(invoice.voidedAt);
  const unread = (invoice: InvoiceListItem) => isPendingInvoice(invoice) && invoice.documentStatus === "failed";
  // LH-082: papers the local reader has not finished yet have no invoice; they are listed here, each following its reading.
  // A paper whose reading failed has no invoice either: it stays listed, with its reason and its ways out, until the owner
  // fills it in or it is read. One the owner discarded while it was being read is left out (it stays in Documents).
  let beingRead: StoredPaper[] = [];
  let notRead: StoredPaper[] = [];
  if (identity && !listError && invoicesUseReader()) {
    try {
      const persistence = getPersistenceContext();
      const documents = await listDocuments(businessId as BusinessId, identity, {
        tenancyRepository: persistence.tenancyRepository,
        documentRepository: persistence.documentRepository,
        invoices: persistence.invoiceRepository,
        jobs: persistence.jobRepository,
      });
      beingRead = documents.filter((document) => document.status === "processing" && !document.invoiceId).map((document) => ({ id: document.id, name: document.originalFileName }));
      const failed = documents.filter((document) => document.status === "failed" && !document.invoiceId);
      const jobOf = new Map((failed.length === 0 ? [] : await persistence.jobRepository.listByDocumentIds(businessId as BusinessId, failed.map((document) => document.id))).map((job) => [job.documentId as string, job]));
      const why = failed.map((document): InvoiceReadingFailure | null => failureFromSummary(jobOf.get(document.id)?.errorSummary));
      notRead = failed.flatMap(({ id, originalFileName: name, canRetry }, index) => (why[index] === "cancelled" ? [] : [{
        id, name, reading: { state: "failed" as const, failure: why[index], canRetry, readerOnline: false, invoiceId: null, basicReader: false, expiresAt: null, ahead: null, autoApproved: false },
      }]));
    } catch {
      beingRead = [];
      notRead = [];
    }
  }
  const matches: Record<Filter, (invoice: InvoiceListItem) => boolean> = { needs_review: isPendingInvoice, unpaid, all: () => true, failed: unread };
  const counts = Object.fromEntries(FILTERS.map((value) => [value, invoices.filter(matches[value]).length + (value === "failed" ? notRead.length : 0)])) as Record<Filter, number>;
  // With no status in the address the list opens on what needs the owner, if anything does.
  const filter: Filter = requested ?? (counts.needs_review > 0 ? "needs_review" : counts.failed > 0 ? "failed" : "all");
  const names: Record<Filter, string> = { needs_review: copy.chipNeedsReview, unpaid: copy.chipUnpaid, all: copy.chipAll, failed: copy.chipFailed };
  const options = FILTERS.filter((value) => value !== "failed" || counts.failed > 0 || filter === "failed").map((value) => ({
    value,
    // Counts are unknown when the list could not be loaded; "all" needs none.
    label: listError || value === "all" ? names[value] : `${names[value]} (${counts[value]})`,
    href: `/business/${businessId}/invoices?locale=${locale}&status=${value}`,
  }));
  const visible = filter === "needs_review" ? [] : invoices.filter(matches[filter]).sort((left, right) => (right.invoiceDate ?? "").localeCompare(left.invoiceDate ?? "") || right.createdAt.localeCompare(left.createdAt));
  let pending: PendingInvoicesData | null = null;
  const categories = new Map<string, string>();
  if (identity && !listError) {
    if (filter === "needs_review") pending = await listPendingInvoices(businessId as BusinessId, identity, invoiceReviewDependencies());
    else if (visible.length > 0) {
      const persistence = getPersistenceContext();
      const headings = new Map((await persistence.headingRepository.listByBusinessId(businessId as BusinessId)).map((heading) => [heading.id, heading.displayName]));
      // Asked for together: one after another, a list of hundreds waits for each answer in turn.
      await Promise.all(visible.map(async (invoice) => {
        const lines = await persistence.invoiceCodingRepository.list(businessId as BusinessId, invoice.id);
        const name = lines.map((line) => headings.get(line.headingId)).filter(Boolean).join(", ");
        if (name) categories.set(invoice.id, name);
      }));
    }
  }

  const rowTitle = (invoice: InvoiceListItem) => invoice.supplier ?? copy.rowTitleUnknown;
  /** How it stands, in one or two words; a paid invoice says it quietly. */
  const standing = (invoice: InvoiceListItem) => {
    if (discarded(invoice)) return <Badge tone="neutral">{copy.badgeDiscarded}</Badge>;
    if (invoice.reviewState !== "approved") return <Badge tone={unread(invoice) ? "negative" : "warning"}>{unread(invoice) ? copy.failed : copy.needsReview}</Badge>;
    const text = invoice.voidedAt ? copy.stateVoided : inYourFavour(invoice) ? copy.stateInYourFavour : lacksPayment(invoice) ? copy.statePaymentMissing : invoice.paymentStatus === "paid" ? copy.statePaid : invoice.paymentStatus === "unpaid" ? copy.stateUnpaid : invoice.paymentStatus === "paid_privately" ? copy.statePaidPrivately : null;
    return text ? <span data-testid="invoice-payment">{unpaid(invoice) ? <Badge tone="warning">{text}</Badge> : <span className={rowStyles.meta}>{text}</span>}</span> : null;
  };
  const uploadHref = `/business/${businessId}/upload?locale=${locale}`;

  return (
    <div className={styles.page}>
      <PageHeader title={copy.listTitle} />
      {beingRead.length > 0 ? (
        <section className={styles.stackTight} aria-labelledby="being-read-title" data-testid="invoices-being-read">
          <h2 className={styles.subTitle} id="being-read-title">{captureCopy.reader.readingNow}</h2>
          <FollowedPapers businessId={businessId} papers={beingRead} canEdit={canEdit} />
        </section>
      ) : null}
      {invoices.length > 0 || counts.failed > 0 || listError ? <InvoiceFilters label={copy.filterLabel} options={options} value={filter} /> : null}
      {listError ? (
        <Notice tone="error" action={<ButtonLink variant="secondary" href={`/business/${businessId}/invoices?${preservedQuery.toString()}`}>{copy.tryAgain}</ButtonLink>}>{copy.loadError}</Notice>
      ) : (
        <>
          {filter === "failed" && notRead.length > 0 ? (
            <section aria-label={captureCopy.reader.notRead} data-testid="invoices-not-read"><FollowedPapers businessId={businessId} papers={notRead} canEdit={canEdit} /></section>
          ) : null}
          {counts[filter] === 0 && !(pending && invoices.length > 0) ? (
            invoices.length === 0
              ? <EmptyState title={copy.emptyTitle} body={copy.emptyBody} action={<ButtonLink variant="primary" href={uploadHref}>{copy.uploadInvoice}</ButtonLink>} />
              : <EmptyState title={copy.filterEmptyTitle} body={filter === "unpaid" ? copy.emptyUnpaid : copy.emptyFailed} action={<ButtonLink variant="secondary" href={`/business/${businessId}/invoices?locale=${locale}&status=all`}>{copy.showAll}</ButtonLink>} />
          ) : null}
          {pending && invoices.length > 0 ? (
            <PendingInvoicesPanel
              businessId={businessId} locale={locale} initial={pending}
              empty={<EmptyState title={captureCopy.pending.allClear} body={captureCopy.pending.allClearBody} action={<ButtonLink variant="secondary" href={`/business/${businessId}/invoices?locale=${locale}&status=all`}>{copy.showAll}</ButtonLink>} />}
            />
          ) : null}
          {visible.length > 0 ? (
            <SearchableRows key={filter} className={rowStyles.list} label={copy.listTitle} searchLabel={copy.search} rows={visible.map((invoice) => ({ id: invoice.id, text: [invoice.supplier, invoice.invoiceNumber, totalText(invoice), dateText(invoice.invoiceDate, locale), categories.get(invoice.id)].filter(Boolean).join(" "), row: (
                <li className={rowStyles.row} key={invoice.id} data-testid="invoice-row">
                  <div className={rowStyles.main}>
                    <Link className={rowStyles.name} href={`/business/${businessId}/invoices/${invoice.id}?${preservedQuery.toString()}${unread(invoice) ? "&mode=manual" : ""}`}>{rowTitle(invoice)}<span className="sr-only"> {unread(invoice) ? captureCopy.list.fillByHand : copy.openReview}</span></Link>
                    <p className={rowStyles.meta}>
                      {dateText(invoice.invoiceDate, locale)}
                      {/* LH-082 (AUT-4): entered by the reader by itself, with no person's review. */}
                      {invoice.reviewState === "approved" && invoice.approvedBy === "reader" ? <> · <span data-testid="invoice-auto-approved">{captureCopy.list.autoApproved}</span></> : null}
                      {categories.has(invoice.id) ? `${dateText(invoice.invoiceDate, locale) ? " · " : ""}${categories.get(invoice.id)}` : null}
                    </p>
                  </div>
                  <div className={rowStyles.side}>
                    {standing(invoice)}
                    <span className={rowStyles.amount}>{totalText(invoice)}</span>
                  </div>
                  <RowArrow />
                </li>
              ) }))} />
          ) : null}
        </>
      )}
    </div>
  );
}

/** Everything it shows is read asking the database each question once. */
export default function InvoicesPage(props: { params: Promise<{ businessId: string }>; searchParams?: Promise<{ status?: string; locale?: string }> }) {
  return readOnce(() => drawInvoicesPage(props));
}
