import { Fragment, type ReactNode } from "react";

import { readOnce } from "@/db/read-once";
import { getCurrentIdentity } from "@/modules/auth/session";
import { listInvoices, type InvoiceListItem } from "@/modules/invoices/invoice-review-service";
import { messages, type SupportedLocale } from "@/i18n/config";
import type { BusinessId } from "@/modules/tenancy/types";
import { getPersistenceContext } from "@/modules/persistence/repository-factory";
import { BusinessLifecycleError, LIFECYCLE_ERROR_CODES } from "@/modules/tenancy/business-lifecycle-service";
import { AUTHORIZATION_ERROR_CODES, AuthorizationError } from "@/modules/permissions/authorize";
import { createAllocationReader } from "@/modules/bank/allocations";
import { createPurchaseOpenItemSource } from "@/modules/purchases/open-items";
import type { OpenItem } from "@/modules/registry/contract";
import { dueText } from "@/ui/due-text";
import { formatMoney } from "@/ui/format";
import { Badge, ButtonLink, EmptyState, Notice, PageHeader, Row, SearchableRows } from "@/ui/primitives";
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
import { PayInvoice } from "./_components/PayInvoice";
import { fill, ISO_DAY, penceOf, type MoneyAccount } from "./[invoiceId]/review-shared";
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
    // Counts are unknown when the list could not be loaded.
    label: listError ? names[value] : `${names[value]} (${counts[value]})`,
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
  const today = new Date().toISOString().slice(0, 10);
  const dueDay = (invoice: InvoiceListItem) => (ISO_DAY.test(invoice.dueDate ?? "") ? invoice.dueDate! : null);
  const isLate = (invoice: InvoiceListItem) => unpaid(invoice) && (dueDay(invoice) ?? today) < today;
  /** What is normal is said in grey; a badge is for what is not. */
  const standing = (invoice: InvoiceListItem): { quiet?: string; badge?: ReactNode } => {
    if (discarded(invoice)) return { badge: <Badge tone="neutral">{copy.badgeDiscarded}</Badge> };
    if (invoice.reviewState !== "approved") return { badge: <Badge tone={unread(invoice) ? "negative" : "warning"}>{unread(invoice) ? copy.failed : copy.needsReview}</Badge> };
    if (invoice.voidedAt) return { badge: <span data-testid="invoice-payment"><Badge tone="neutral">{copy.stateVoided}</Badge></span> };
    if (unpaid(invoice)) return { badge: <span data-testid="invoice-payment"><Badge tone={isLate(invoice) ? "negative" : "warning"}>{isLate(invoice) ? copy.stateOverdue : copy.stateUnpaid}</Badge></span> };
    return { quiet: inYourFavour(invoice) ? copy.stateInYourFavour : lacksPayment(invoice) ? copy.statePaymentMissing : invoice.paymentStatus === "paid" ? copy.statePaid : invoice.paymentStatus === "paid_privately" ? copy.statePaidPrivately : undefined };
  };
  const dots = (parts: ReactNode[]) => parts.filter(Boolean).map((part, index) => <Fragment key={index}>{index > 0 ? " · " : null}{part}</Fragment>);

  // «Not paid»: what is left of each one, which a part paid by the bank makes less than its total.
  const left = new Map<string, OpenItem>();
  let accounts: MoneyAccount[] = [];
  let hasOpenYear = false;
  if (filter === "unpaid" && visible.length > 0) {
    const { bankRepository, moneyRepository, invoiceRepository } = getPersistenceContext();
    const [items, listed, years] = await Promise.all([
      createPurchaseOpenItemSource(() => ({ invoices: invoiceRepository, allocations: createAllocationReader(bankRepository, moneyRepository), money: moneyRepository })).list(businessId as BusinessId),
      moneyRepository.listAccounts(businessId as BusinessId), moneyRepository.listYears(businessId as BusinessId),
    ]);
    for (const item of items) left.set(item.id, item);
    accounts = listed.map(({ id, name, kind, isActive }) => ({ id, name, kind, isActive }));
    hasOpenYear = years.some((year) => year.status === "open");
    visible.sort((one, other) => (dueDay(one) ?? "9999").localeCompare(dueDay(other) ?? "9999") || (one.invoiceDate ?? "").localeCompare(other.invoiceDate ?? ""));
  }
  const foreign = (invoice: InvoiceListItem) => Boolean(left.get(invoice.id)?.abroad) || !["", "GBP", "£"].includes((invoice.currencyReference ?? "").trim().toUpperCase());
  /** In pence, or null when it is not in pounds or there is nothing to work it out from. */
  const owed = (invoice: InvoiceListItem) => { const item = left.get(invoice.id); return item && !foreign(invoice) ? Math.abs(item.outstandingPence) : null; };
  const untouched = (invoice: InvoiceListItem) => { const item = left.get(invoice.id); return item !== undefined && Math.abs(item.outstandingPence) === penceOf(invoice.total); };
  const sumOf = (list: InvoiceListItem[]) => list.reduce((sum, invoice) => sum + (owed(invoice) ?? 0), 0);
  const late = sumOf(visible.filter(isLate));
  const abroad = visible.filter(foreign).length;
  const canPayFromAccount = hasOpenYear && accounts.some((account) => account.isActive);
  const notCounted = filter === "unpaid" && counts.needs_review > 0 ? (
    <div><ButtonLink variant="quiet" href={`/business/${businessId}/invoices?locale=${locale}&status=needs_review`}>{fill(counts.needs_review === 1 ? copy.notCountedOne : copy.notCounted, { n: counts.needs_review })}</ButtonLink></div>
  ) : null;

  const row = (invoice: InvoiceListItem) => {
    const { quiet, badge } = standing(invoice);
    const day = dateText(invoice.invoiceDate, locale);
    const due = dueDay(invoice) ? dueText(dueDay(invoice)!, today, locale) : null;
    const rest = owed(invoice);
    const paidSoFar = rest === null ? 0 : Math.max((penceOf(invoice.total) ?? 0) - rest, 0);
    return (
      <Row
        key={invoice.id} testId="invoice-row" href={`/business/${businessId}/invoices/${invoice.id}?${preservedQuery.toString()}${unread(invoice) ? "&mode=manual" : ""}`}
        title={<>{rowTitle(invoice)}<span className="sr-only"> {unread(invoice) ? captureCopy.list.fillByHand : copy.openReview}</span></>}
        detail={filter === "unpaid" ? dots([
          due ? <span className={due.late ? "lh-late" : undefined}>{due.text}</span> : day ? fill(copy.invoiceOf, { date: day }) : null,
          paidSoFar > 0 ? fill(copy.alreadyPaid, { amount: formatMoney(paidSoFar) }) : null,
        ]) : dots([
          day, categories.get(invoice.id),
          // LH-082 (AUT-4): entered by the reader by itself, with no person's review.
          invoice.reviewState === "approved" && invoice.approvedBy === "reader" ? <span data-testid="invoice-auto-approved">{captureCopy.list.autoApproved}</span> : null,
          quiet ? <span data-testid="invoice-payment">{quiet}</span> : null,
        ])}
        badge={filter !== "unpaid" ? badge : canEdit && untouched(invoice) ? (
          <PayInvoice locale={locale} invoice={{ id: invoice.id, supplier: rowTitle(invoice), total: invoice.total, currencyReference: invoice.currencyReference, invoiceDate: invoice.invoiceDate }} accounts={accounts} canPayFromAccount={canPayFromAccount} />
        ) : undefined}
        amount={filter === "unpaid" && rest !== null ? formatMoney(rest) : totalText(invoice)}
      />
    );
  };
  const uploadHref = `/business/${businessId}/upload?locale=${locale}`;

  return (
    <div className="lh-page">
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
              empty={<EmptyState title={captureCopy.pending.allClearBody} tone={beingRead.length === 0 && notRead.length === 0 ? "done" : undefined} action={<ButtonLink variant="secondary" href={`/business/${businessId}/invoices?locale=${locale}&status=all`}>{copy.showAll}</ButtonLink>} />}
            />
          ) : null}
          {filter === "unpaid" && visible.length > 0 ? (
            <div className={rowStyles.stack}>
              <p className={rowStyles.sum}>{dots([
                // With none in pounds there is no sum to say: «£0.00 to pay» would read as nothing owed.
                abroad === visible.length ? fill(abroad === 1 ? copy.onlyOtherCurrencyOne : copy.onlyOtherCurrency, { n: abroad }) : fill(counts.needs_review > 0 ? copy.toPaySoFar : copy.toPay, { amount: formatMoney(sumOf(visible)) }),
                late > 0 ? <span className="lh-late">{fill(copy.overdueSum, { amount: formatMoney(late) })}</span> : null,
                abroad > 0 && abroad < visible.length ? fill(abroad === 1 ? copy.otherCurrencyOne : copy.otherCurrency, { n: abroad }) : null,
              ])}</p>
              {notCounted}
            </div>
          ) : visible.length === 0 ? notCounted : null}
          {visible.length > 0 ? (
            <SearchableRows key={filter} label={copy.listTitle} searchLabel={copy.search} rows={visible.map((invoice) => ({ id: invoice.id, text: [invoice.supplier, invoice.invoiceNumber, totalText(invoice), dateText(invoice.invoiceDate, locale), categories.get(invoice.id)].filter(Boolean).join(" "), row: row(invoice) }))} />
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
