import Link from "next/link";

import { messages, type SupportedLocale } from "@/i18n/config";
import { getCurrentIdentity } from "@/modules/auth/session";
import { ButtonLink, EmptyState, Notice, PageHeader } from "@/ui/primitives";

import styles from "../_money/money.module.css";
import { viewerCanEdit } from "../_money/viewer-access";
import rowStyles from "../invoices/_components/invoice-rows.module.css";
import ContactMerge from "./ContactMerge";
import { loadSuppliers } from "./load-suppliers";
import { supplierLine } from "./supplier-line";

export default async function ContactsPage({ params, searchParams }: { params: Promise<{ businessId: string }>; searchParams?: Promise<{ locale?: string }> }) {
  const { businessId } = await params;
  const locale: SupportedLocale = (await searchParams)?.locale === "es" ? "es" : "en";
  const copy = messages[locale].purchases;
  const query = `locale=${locale}`;
  const identity = await getCurrentIdentity();
  const canEdit = await viewerCanEdit(businessId);
  const loaded = identity ? await loadSuppliers(businessId, identity) : [];
  const suppliers = loaded ?? [];

  return (
    <div className={styles.page}>
      <PageHeader title={copy.contacts.title} />
      {loaded === null ? (
        <Notice tone="error" action={<ButtonLink variant="secondary" href={`/business/${businessId}/contacts?${query}`}>{copy.contacts.tryAgain}</ButtonLink>}>{copy.contacts.loadError}</Notice>
      ) : suppliers.length === 0 ? (
        <EmptyState title={copy.contacts.emptyTitle} body={copy.contacts.emptyBody} action={<ButtonLink variant="primary" href={`/business/${businessId}/upload?${query}`}>{copy.contacts.upload}</ButtonLink>} />
      ) : (
        <>
          <ul className={rowStyles.list} aria-label={copy.contacts.title}>
            {suppliers.map((supplier) => (
              <li className={rowStyles.row} key={supplier.contact.id} data-testid="supplier-row">
                <div className={rowStyles.main}>
                  <Link className={rowStyles.name} href={`/business/${businessId}/contacts/${encodeURIComponent(supplier.contact.id)}?${query}`}>{supplier.contact.name}</Link>
                  <p className={rowStyles.meta}>{supplierLine(supplier, locale)}</p>
                </div>
                <svg width="20" height="20" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M9 6l6 6-6 6" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" /></svg>
              </li>
            ))}
          </ul>
          {canEdit && suppliers.length > 1 && <ContactMerge businessId={businessId} contacts={suppliers.map(({ contact }) => ({ id: contact.id, name: contact.name }))} copy={copy.contacts} />}
        </>
      )}
    </div>
  );
}
