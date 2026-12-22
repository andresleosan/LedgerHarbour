import { getCurrentIdentity } from "@/modules/auth/session";
import { listInvoices, type InvoiceListItem } from "@/modules/invoices/invoice-review-service";
import { messages, type SupportedLocale } from "@/i18n/config";
import type { BusinessId } from "@/modules/tenancy/types";
import { getPersistenceContext } from "@/modules/persistence/repository-factory";
import { BusinessLifecycleError, LIFECYCLE_ERROR_CODES } from "@/modules/tenancy/business-lifecycle-service";
import { AUTHORIZATION_ERROR_CODES, AuthorizationError } from "@/modules/permissions/authorize";
import { formatDate, formatMoney } from "@/ui/format";
import { Badge, ButtonLink, EmptyState, Notice, PageHeader, ReaderStatus } from "@/ui/primitives";
import { workerConfigured } from "@/modules/config/production-gate";
import { listDocuments } from "@/modules/documents/document-list-service";
import { failureFromSummary, invoicesUseReader } from "@/modules/invoices/invoice-reading";
import type { DocumentId } from "@/modules/invoices/ocr-provider";

import styles from "../_money/money.module.css";
import InvoiceFilters from "./InvoiceFilters";
import { InvoiceReading } from "./InvoiceReading";

type Filter = "all" | "needs_review" | "approved" | "unpaid" | "failed";
const FILTERS: Filter[] = ["all", "needs_review", "approved", "unpaid", "failed"];

/** The total as written on the invoice: in pounds when it is a pounds invoice and the number is clean, otherwise as it was read. */
function totalText(invoice: InvoiceListItem): string | null {
  const total = invoice.total?.trim();
  if (!total) return null;
  const currency = invoice.currencyReference?.trim() ?? "";
  const clean = total.replace(/,/g, "");
  if ((currency === "" || currency.toUpperCase() === "GBP" || currency === "£") && /^-?\d+(\.\d{1,2})?$/.test(clean)) return formatMoney(Math.round(Number(clean) * 100));
  return currency ? `${total} ${currency}` : total;
}

export default async function InvoicesPage({ params, searchParams }: { params: Promise<{ businessId: string }>; searchParams?: Promise<{ status?: string; locale?: string }> }) {
  const { businessId } = await params;
  const query = await searchParams;
  const locale: SupportedLocale = query?.locale === "es" ? "es" : "en";
  const requested: Filter | null = query?.status === "needs_review" || query?.status === "approved" || query?.status === "unpaid" || query?.status === "failed" ? query.status : query?.status ? "all" : null;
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
  // An invoice that was read and saved but not approved yet ("draft") still waits for the owner: it counts as needing review, as on its own page.
  const matches = (invoice: InvoiceListItem, filter: Filter) => filter === "all" || (filter === "approved" && invoice.reviewState === "approved") || (filter === "needs_review" && invoice.reviewState !== "approved" && !invoice.voidedAt) || (filter === "failed" && invoice.documentStatus === "failed") || (filter === "unpaid" && unpaid(invoice));
  // With no status in the address the list opens on what needs the owner's attention, if anything does.
  const filter: Filter = requested ?? (invoices.some((invoice) => matches(invoice, "needs_review")) ? "needs_review" : "all");
  const visible = invoices.filter((invoice) => matches(invoice, filter));
  const chipTemplates: Record<Filter, string> = { all: copy.chipAll, needs_review: copy.chipNeedsReview, approved: copy.chipApproved, unpaid: copy.chipUnpaid, failed: copy.chipFailed };
  const filterNames: Record<Filter, string> = { all: copy.allInvoices, needs_review: copy.needsReview, approved: copy.approvedFilter, unpaid: copy.unpaidFilter, failed: copy.failed };
  const options = FILTERS.map((value) => ({
    value,
    // Counts are unknown when the list could not be loaded.
    label: listError ? chipTemplates[value].replace(" ({n})", "") : chipTemplates[value].replace("{n}", String(invoices.filter((invoice) => matches(invoice, value)).length)),
    href: `/business/${businessId}/invoices?locale=${locale}&status=${value}`,
  }));
  // How an approved invoice was paid, or that it was voided; nothing for older approvals without an answer.
  const payment = (invoice: InvoiceListItem): { tone: "warning" | "positive" | "neutral"; text: string } | null => invoice.reviewState !== "approved" ? null : invoice.voidedAt ? { tone: "neutral", text: copy.stateVoided }
    : invoice.paymentStatus === "paid" ? { tone: "positive", text: copy.statePaid } : invoice.paymentStatus === "unpaid" ? { tone: "warning", text: copy.stateUnpaid } : invoice.paymentStatus === "paid_privately" ? { tone: "neutral", text: copy.statePaidPrivately } : null;
  const status = (invoice: InvoiceListItem): { tone: "warning" | "positive" | "negative" | "neutral"; text: string } => discarded(invoice) ? { tone: "neutral", text: copy.badgeDiscarded } : invoice.documentStatus === "failed" ? { tone: "negative", text: copy.failed }
    : invoice.reviewState === "approved" ? { tone: "positive", text: copy.approvedFilter } : { tone: "warning", text: copy.needsReview };
  // LH-082: a paper the owner started checking (a detail confirmed or changed) and left for later.
  const halfDone = (invoice: InvoiceListItem) => !discarded(invoice) && invoice.reviewState !== "approved" && invoice.documentStatus !== "failed" && Object.values(invoice.confidenceData ?? {}).some((score) => score >= 1);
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
      const discarded = await Promise.all(failed.map(async (document) => failureFromSummary((await persistence.jobRepository.findByDocumentId(document.id as DocumentId))?.errorSummary) === "cancelled"));
      notRead = failed.filter((_, index) => !discarded[index]);
    } catch {
      beingRead = [];
      notRead = [];
    }
  }
  const paperList = (papers: { id: string; originalFileName: string }[]) => (
    <ul className={styles.queue}>
      {papers.map((document) => (
        <li className={styles.queueItem} key={document.id}>
          <div className={styles.stackTight}>
            <p className={styles.rowTitle}>{document.originalFileName}</p>
            <InvoiceReading businessId={businessId} documentId={document.id} fileName={document.originalFileName} paper="invoice" />
          </div>
        </li>
      ))}
    </ul>
  );
  const rowTitle = (invoice: InvoiceListItem) => invoice.supplier ?? (invoice.invoiceNumber ? copy.rowTitleNumber.replace("{number}", invoice.invoiceNumber) : copy.rowTitleUnknown);
  const rowMeta = (invoice: InvoiceListItem) => [totalText(invoice), invoice.invoiceDate ? formatDate(invoice.invoiceDate, locale) : null, invoice.supplier ? invoice.invoiceNumber : null].filter(Boolean).join(" · ");
  const settingsQuery = `locale=${locale}`;
  const setupLinks: Array<[string, string]> = [
    [messages[locale].categories.title, "categories"],
    [messages[locale].currencies.title, "currencies"],
    [messages[locale].workbookSettings.title, "workbook"],
    [messages[locale].moneySettings.title, "accounts"],
  ];
  const uploadHref = `/business/${businessId}/upload?${settingsQuery}`;

  return (
    <div className={styles.page}>
      <PageHeader title={copy.listTitle} description={copy.listDescription} />
      {readerOff ? <ReaderStatus state="off" fallback="tesseract" live="none" /> : null}
      {beingRead.length > 0 ? (
        <section className="lh-card" aria-labelledby="being-read-title" data-testid="invoices-being-read">
          <div className={styles.stackTight}>
            <h2 className={styles.sectionTitle} id="being-read-title">{captureCopy.reader.readingNow}</h2>
            {paperList(beingRead)}
          </div>
        </section>
      ) : null}
      {notRead.length > 0 ? (
        <section className="lh-card" aria-labelledby="not-read-title" data-testid="invoices-not-read">
          <div className={styles.stackTight}>
            <h2 className={styles.sectionTitle} id="not-read-title">{captureCopy.reader.notRead}</h2>
            {paperList(notRead)}
          </div>
        </section>
      ) : null}
      <InvoiceFilters label={copy.filterLabel} options={options} value={filter} />
      {listError ? (
        <Notice tone="error" action={<ButtonLink variant="secondary" href={`/business/${businessId}/invoices?${preservedQuery.toString()}`}>{copy.tryAgain}</ButtonLink>}>{copy.loadError}</Notice>
      ) : visible.length === 0 ? (
        filter === "all"
          ? <EmptyState title={copy.emptyTitle} body={copy.emptyBody} action={<ButtonLink variant="primary" href={uploadHref}>{copy.uploadInvoice}</ButtonLink>} />
          : <EmptyState title={copy.filterEmptyTitle} body={copy.filterEmptyBody.replace("{filter}", filterNames[filter])} action={<ButtonLink variant="secondary" href={`/business/${businessId}/invoices?locale=${locale}&status=all`}>{copy.showAll}</ButtonLink>} />
      ) : (
        <section className="lh-card" aria-label={copy.listTitle}>
          <div className={styles.rows}>
            {visible.map((invoice) => {
              const state = status(invoice);
              const paid = payment(invoice);
              const meta = rowMeta(invoice);
              return (
                <article className={`${styles.row} ${styles.rowWide}`} key={invoice.id} data-testid="invoice-row">
                  <div className={styles.stackTight}>
                    <p className={styles.rowTitle}>{rowTitle(invoice)}</p>
                    {meta ? <p className={styles.rowMeta}>{meta}</p> : null}
                    <div className={styles.badges}>
                      <Badge tone={state.tone}>{state.text}</Badge>
                      {paid ? <span data-testid="invoice-payment"><Badge tone={paid.tone}>{paid.text}</Badge></span> : null}
                      {halfDone(invoice) ? <span data-testid="invoice-half-done"><Badge tone="neutral">{captureCopy.list.halfDone}</Badge></span> : null}
                      {/* LH-082 (AUT-4): entered by the reader by itself, with no person's review. */}
                      {invoice.reviewState === "approved" && invoice.approvedBy === "reader" ? <span data-testid="invoice-auto-approved"><Badge tone="neutral">{captureCopy.list.autoApproved}</Badge></span> : null}
                    </div>
                  </div>
                  <div className="lh-row-actions">
                    <ButtonLink variant="secondary" href={`/business/${businessId}/invoices/${invoice.id}?${preservedQuery.toString()}`}>{copy.openReview}<span className="sr-only"> {rowTitle(invoice)}</span></ButtonLink>
                    {invoice.documentStatus === "failed" && invoice.reviewState !== "approved" && !invoice.voidedAt ? (
                      <ButtonLink variant="primary" href={`/business/${businessId}/invoices/${invoice.id}?locale=${locale}&mode=manual`}>{captureCopy.list.fillByHand}<span className="sr-only"> {rowTitle(invoice)}</span></ButtonLink>
                    ) : null}
                  </div>
                </article>
              );
            })}
          </div>
        </section>
      )}
      <section className="lh-card" aria-labelledby="invoice-setup-title">
        <div className={styles.stackTight}>
          <h2 className={styles.sectionTitle} id="invoice-setup-title">{copy.setupTitle}</h2>
          <p className={styles.muted}>{copy.setupHelp}</p>
          <div className="lh-row-actions">
            {setupLinks.map(([name, slug]) => <ButtonLink key={slug} variant="quiet" href={`/business/${businessId}/settings/${slug}?${settingsQuery}`}>{name}</ButtonLink>)}
          </div>
        </div>
      </section>
    </div>
  );
}
