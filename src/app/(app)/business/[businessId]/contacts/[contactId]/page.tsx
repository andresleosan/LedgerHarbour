import Link from "next/link";
import { notFound } from "next/navigation";

import { readOnce } from "@/db/read-once";
import { messages, type SupportedLocale } from "@/i18n/config";
import { getCurrentIdentity } from "@/modules/auth/session";
import type { Invoice } from "@/modules/invoices/invoice-service";
import { Badge, ButtonLink, EmptyState, Notice, PageHeader } from "@/ui/primitives";

import styles from "../../_money/money.module.css";
import rowStyles from "../../invoices/_components/invoice-rows.module.css";
import { dateText, inYourFavour, lacksPayment, totalText } from "../../invoices/_components/invoice-text";
import { loadSuppliers } from "../load-suppliers";
import { supplierLine } from "../supplier-line";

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
      <div className={styles.page}>
        <PageHeader title={copy.title} back={back} />
        <Notice tone="error" action={<ButtonLink variant="secondary" href={`${base}/contacts/${encodeURIComponent(contactId)}?locale=${locale}`}>{copy.tryAgain}</ButtonLink>}>{copy.loadError}</Notice>
      </div>
    );
  }
  const supplier = suppliers.find((row) => row.contact.id === contactId);
  if (!supplier) notFound();

  const standing = (invoice: Invoice) => {
    if (invoice.voidedAt) return <span className={rowStyles.meta}>{states.stateVoided}</span>;
    if (invoice.reviewState !== "approved") return <Badge tone="warning">{states.needsReview}</Badge>;
    if (inYourFavour(invoice)) return <span className={rowStyles.meta}>{states.stateInYourFavour}</span>;
    if (lacksPayment(invoice)) return <span className={rowStyles.meta}>{states.statePaymentMissing}</span>;
    if (invoice.paymentStatus === "unpaid") return <Badge tone="warning">{states.stateUnpaid}</Badge>;
    return <span className={rowStyles.meta}>{invoice.paymentStatus === "paid" ? states.statePaid : invoice.paymentStatus === "paid_privately" ? states.statePaidPrivately : null}</span>;
  };

  return (
    <div className={styles.page}>
      <PageHeader title={supplier.contact.name} description={[supplierLine(supplier, locale), supplier.contact.gstNumber ? copy.gstNumber.replace("{value}", supplier.contact.gstNumber) : null].filter(Boolean).join(" · ")} back={back} />
      {supplier.invoices.length === 0 ? <EmptyState title={copy.noInvoices} body={copy.emptyBody} /> : (
        <ul className={rowStyles.list} aria-label={copy.invoicesOf.replace("{name}", () => supplier.contact.name)}>
          {supplier.invoices.map((invoice) => (
            <li className={rowStyles.row} key={invoice.id} data-testid="supplier-invoice">
              <div className={rowStyles.main}>
                <Link className={rowStyles.name} href={`${base}/invoices/${invoice.id}?locale=${locale}`}>{dateText(invoice.invoiceDate, locale) || copy.noDate}</Link>
                {invoice.invoiceNumber ? <p className={rowStyles.meta}>{invoice.invoiceNumber}</p> : null}
              </div>
              <div className={rowStyles.side}>
                {standing(invoice)}
                <span className={rowStyles.amount}>{totalText(invoice)}</span>
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** Everything it shows is read asking the database each question once. */
export default function SupplierPage(props: { params: Promise<{ businessId: string; contactId: string }>; searchParams?: Promise<{ locale?: string }> }) {
  return readOnce(() => drawSupplierPage(props));
}
