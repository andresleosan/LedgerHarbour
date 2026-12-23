import Link from "next/link";

import { getCurrentIdentity } from "@/modules/auth/session";
import { listInvoices, type InvoiceListItem } from "@/modules/invoices/invoice-review-service";
import { messages, type SupportedLocale } from "@/i18n/config";
import type { BusinessId } from "@/modules/tenancy/types";
import { getPersistenceContext } from "@/modules/persistence/repository-factory";
import { BusinessLifecycleError, LIFECYCLE_ERROR_CODES } from "@/modules/tenancy/business-lifecycle-service";
import { AUTHORIZATION_ERROR_CODES, AuthorizationError } from "@/modules/permissions/authorize";
import { Badge, ButtonLink, EmptyState, Notice, PageHeader, ReaderStatus } from "@/ui/primitives";
import { workerConfigured } from "@/modules/config/production-gate";
import { listDocuments } from "@/modules/documents/document-list-service";
import { failureFromSummary, invoicesUseReader } from "@/modules/invoices/invoice-reading";
import { invoiceReviewDependencies } from "@/modules/invoices/invoice-route-support";
import type { DocumentId } from "@/modules/invoices/ocr-provider";
import { isPendingInvoice, listPendingInvoices, type PendingInvoices as PendingInvoicesData } from "@/modules/invoices/pending-invoices";

import styles from "../_money/money.module.css";
import uploadStyles from "../upload/upload.module.css";
import rowStyles from "./_components/invoice-rows.module.css";
import { dateText, totalText } from "./_components/invoice-text";
import { PendingInvoices as PendingInvoicesPanel } from "./_components/PendingInvoices";
import InvoiceFilters from "./InvoiceFilters";
import { InvoiceReading } from "./InvoiceReading";

type Filter = "needs_review" | "unpaid" | "all" | "failed";
const FILTERS: Filter[] = ["needs_review", "unpaid", "all", "failed"];

export default async function InvoicesPage({ params, searchParams }: { params: Promise<{ businessId: string }>; searchParams?: Promise<{ status?: string; locale?: string }> }) {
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
  const unpaid = (invoice: InvoiceListItem) => invoice.reviewState === "approved" && !invoice.voidedAt && invoice.paymentStatus === "unpaid";
  // Thrown away by the owner before approving it: kept, and only listed under "all".
  const discarded = (invoice: InvoiceListItem) => invoice.reviewState !== "approved" && Boolean(invoice.voidedAt);
  const unread = (invoice: InvoiceListItem) => isPendingInvoice(invoice) && invoice.documentStatus === "failed";
  // The local reader is set up but not answering: invoices are read with the basic reader meanwhile (L11).
  let readerOff = false;
  try { readerOff = workerConfigured() && !(await getPersistenceContext().workerQueue.online()); } catch { readerOff = false; }
  // LH-082: papers the local reader has not finished yet have no invoice; they are listed here, each following its reading.
  // A paper whose reading failed has no invoice either: it stays listed, with its reason and its ways out, until the owner
  // fills it in or it is read. One the owner discarded while it was being read is left out (it stays in Documents).
  let beingRead: { id: string; originalFileName: string }[] = [];
  let notRead: { id: string; originalFileName: string }[] = [];
  if (identity && !listError && invoicesUseReader()) {
    try {
      const persistence = getPersistenceContext();
      const documents = await listDocuments(businessId as BusinessId, identity, {
        tenancyRepository: persistence.tenancyRepository,
        documentRepository: persistence.documentRepository,
        invoices: persistence.invoiceRepository,
        jobs: persistence.jobRepository,
      });
      beingRead = documents.filter((document) => document.status === "processing" && !document.invoiceId);
      const failed = documents.filter((document) => document.status === "failed" && !document.invoiceId);
      const stopped = await Promise.all(failed.map(async (document) => failureFromSummary((await persistence.jobRepository.findByDocumentId(document.id as DocumentId))?.errorSummary) === "cancelled"));
      notRead = failed.filter((_, index) => !stopped[index]);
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
      for (const invoice of visible) {
        const lines = await persistence.invoiceCodingRepository.list(businessId as BusinessId, invoice.id);
        const name = lines.map((line) => headings.get(line.headingId)).filter(Boolean).join(", ");
        if (name) categories.set(invoice.id, name);
      }
    }
  }

  const paperList = (papers: { id: string; originalFileName: string }[]) => (
    <ul className={styles.queue}>
      {papers.map((document) => (
        <li className={uploadStyles.paper} key={document.id}>
          <p className={styles.rowTitle}>{document.originalFileName}</p>
          <InvoiceReading businessId={businessId} documentId={document.id} fileName={document.originalFileName} />
        </li>
      ))}
    </ul>
  );
  const rowTitle = (invoice: InvoiceListItem) => invoice.supplier ?? copy.rowTitleUnknown;
  /** How it stands, in one or two words; a paid invoice says it quietly. */
  const standing = (invoice: InvoiceListItem) => {
    if (discarded(invoice)) return <Badge tone="neutral">{copy.badgeDiscarded}</Badge>;
    if (invoice.reviewState !== "approved") return <Badge tone={unread(invoice) ? "negative" : "warning"}>{unread(invoice) ? copy.failed : copy.needsReview}</Badge>;
    const text = invoice.voidedAt ? copy.stateVoided : invoice.paymentStatus === "paid" ? copy.statePaid : invoice.paymentStatus === "unpaid" ? copy.stateUnpaid : invoice.paymentStatus === "paid_privately" ? copy.statePaidPrivately : null;
    return text ? <span data-testid="invoice-payment">{unpaid(invoice) ? <Badge tone="warning">{text}</Badge> : <span className={rowStyles.meta}>{text}</span>}</span> : null;
  };
  const uploadHref = `/business/${businessId}/upload?locale=${locale}`;

  return (
    <div className={styles.page}>
      <PageHeader title={copy.listTitle} />
      {readerOff ? <ReaderStatus state="off" fallback="tesseract" live="none" /> : null}
      {beingRead.length > 0 ? (
        <section className="lh-card" aria-labelledby="being-read-title" data-testid="invoices-being-read">
          <div className={styles.stackTight}>
            <h2 className={styles.subTitle} id="being-read-title">{captureCopy.reader.readingNow}</h2>
            {paperList(beingRead)}
          </div>
        </section>
      ) : null}
      {invoices.length > 0 || counts.failed > 0 || listError ? <InvoiceFilters label={copy.filterLabel} options={options} value={filter} /> : null}
      {listError ? (
        <Notice tone="error" action={<ButtonLink variant="secondary" href={`/business/${businessId}/invoices?${preservedQuery.toString()}`}>{copy.tryAgain}</ButtonLink>}>{copy.loadError}</Notice>
      ) : (
        <>
          {filter === "failed" && notRead.length > 0 ? (
            <section className="lh-card" aria-label={captureCopy.reader.notRead} data-testid="invoices-not-read">{paperList(notRead)}</section>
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
            <ul className={rowStyles.list} aria-label={copy.listTitle}>
              {visible.map((invoice) => (
                <li className={rowStyles.row} key={invoice.id} data-testid="invoice-row">
                  <div className={rowStyles.main}>
                    <Link className={rowStyles.name} href={`/business/${businessId}/invoices/${invoice.id}?${preservedQuery.toString()}${unread(invoice) ? "&mode=manual" : ""}`}>{rowTitle(invoice)}<span className="sr-only"> {unread(invoice) ? captureCopy.list.fillByHand : copy.openReview}</span></Link>
                    <p className={rowStyles.meta}>
                      {[dateText(invoice.invoiceDate, locale), categories.get(invoice.id)].filter(Boolean).join(" · ")}
                      {/* LH-082 (AUT-4): entered by the reader by itself, with no person's review. */}
                      {invoice.reviewState === "approved" && invoice.approvedBy === "reader" ? <> · <span data-testid="invoice-auto-approved">{captureCopy.list.autoApproved}</span></> : null}
                    </p>
                  </div>
                  <div className={rowStyles.side}>
                    {standing(invoice)}
                    <span className={rowStyles.amount}>{totalText(invoice)}</span>
                  </div>
                </li>
              ))}
            </ul>
          ) : null}
        </>
      )}
    </div>
  );
}
