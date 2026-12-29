import { notFound } from "next/navigation";

import { readOnce } from "@/db/read-once";
import { messages, type SupportedLocale } from "@/i18n/config";
import { getCurrentIdentity } from "@/modules/auth/session";
import type { Invoice } from "@/modules/invoices/invoice-service";
import { isPendingInvoice } from "@/modules/invoices/pending-invoices";
import { dueText } from "@/ui/due-text";
import { Badge, ButtonLink, EmptyState, Notice, PageHeader, Row, Rows } from "@/ui/primitives";

import { ISO_DAY } from "../../invoices/[invoiceId]/review-shared";
import { dateText, inYourFavour, lacksPayment, totalText } from "../../invoices/_components/invoice-text";
import { loadSuppliers } from "../load-suppliers";
import { supplierSummary } from "../supplier-line";

/** One supplier and its invoices. */
async function drawSupplierPage({ params, searchParams }: { params: Promise<{ businessId: string; contactId: string }>; searchParams?: Promise<{ locale?: string }> }) {
  const { businessId, contactId } = await params;
  const locale: SupportedLocale = (await searchParams)?.locale === "es" ? "es" : "en";
  const copy = messages[locale].purchases.contacts;
  const states = messages[locale].invoices;
  const base = `/business/${businessId}`;
  const back = { href: `${base}/contacts?locale=${locale}`, label: copy.title };
  const identity = await getCurrentIdentity();
  const suppliers = identity ? await loadSuppliers(businessId, identity) : null;
  if (!suppliers) {
    return (
      <div className="lh-page">
        <PageHeader title={copy.title} back={back} />
        <Notice tone="error" action={<ButtonLink variant="secondary" href={`${base}/contacts/${encodeURIComponent(contactId)}?locale=${locale}`}>{copy.tryAgain}</ButtonLink>}>{copy.loadError}</Notice>
      </div>
    );
  }
  const supplier = suppliers.find((row) => row.contact.id === contactId);
  if (!supplier) notFound();

  const today = new Date().toISOString().slice(0, 10);
  const owed = (invoice: Invoice) => invoice.reviewState === "approved" && !invoice.voidedAt && invoice.paymentStatus === "unpaid" && !lacksPayment(invoice) && !inYourFavour(invoice);
  const dueDay = (invoice: Invoice) => (owed(invoice) && ISO_DAY.test(invoice.dueDate ?? "") ? invoice.dueDate! : null);
  // What is owed first, the soonest due on top; then what waits for a look; then the rest, newest first as they come.
  const rank = (invoice: Invoice) => (owed(invoice) ? 0 : isPendingInvoice(invoice) ? 1 : 2);
  const invoices = [...supplier.invoices].sort((left, right) => rank(left) - rank(right) || (dueDay(left) ?? "9999").localeCompare(dueDay(right) ?? "9999"));
  /** What is normal, in grey. */
  const quiet = (invoice: Invoice) => {
    if (invoice.voidedAt) return states.stateVoided;
    if (invoice.reviewState !== "approved" || owed(invoice)) return null;
    if (inYourFavour(invoice)) return states.stateInYourFavour;
    if (lacksPayment(invoice)) return states.statePaymentMissing;
    return invoice.paymentStatus === "paid" ? states.statePaid : invoice.paymentStatus === "paid_privately" ? states.statePaidPrivately : null;
  };
  const row = (invoice: Invoice) => {
    const due = dueDay(invoice) ? dueText(dueDay(invoice)!, today, locale) : null;
    const rest = [invoice.invoiceNumber, quiet(invoice)].filter(Boolean).join(" · ");
    return (
      <Row
        key={invoice.id} testId="supplier-invoice" href={`${base}/invoices/${invoice.id}?locale=${locale}`} title={dateText(invoice.invoiceDate, locale) || copy.noDate} amount={totalText(invoice)}
        detail={due || rest ? <>{due ? <span className={due.late ? "lh-late" : undefined}>{due.text}</span> : null}{due && rest ? " · " : null}{rest}</> : undefined}
        badge={isPendingInvoice(invoice) ? <Badge tone="warning">{states.needsReview}</Badge> : owed(invoice) && !due ? <Badge tone="warning">{states.stateUnpaid}</Badge> : undefined}
      />
    );
  };

  return (
    <div className="lh-page">
      <PageHeader title={supplier.contact.name} description={[supplierSummary(supplier, locale), supplier.contact.gstNumber ? copy.gstNumber.replace("{value}", supplier.contact.gstNumber) : null].filter(Boolean).join(" · ") || undefined} back={back} />
      {invoices.length === 0 ? <EmptyState title={copy.noInvoices} body={copy.emptyBody} /> : (
        <Rows label={copy.invoicesOf.replace("{name}", () => supplier.contact.name)}>{invoices.map(row)}</Rows>
      )}
    </div>
  );
}

/** Everything it shows is read asking the database each question once. */
export default function SupplierPage(props: { params: Promise<{ businessId: string; contactId: string }>; searchParams?: Promise<{ locale?: string }> }) {
  return readOnce(() => drawSupplierPage(props));
}
