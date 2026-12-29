import { readOnce } from "@/db/read-once";
import { messages, type SupportedLocale } from "@/i18n/config";
import { getCurrentIdentity } from "@/modules/auth/session";
import { ButtonLink, EmptyState, Notice, PageHeader, Row, SearchableRows } from "@/ui/primitives";

import { viewerCanEdit } from "../_money/viewer-access";
import rowStyles from "../invoices/_components/invoice-rows.module.css";
import ContactMerge from "./ContactMerge";
import { loadSuppliers } from "./load-suppliers";
import { likelyTwins } from "./likely-twins";
import { supplierDetail, supplierOwed } from "./supplier-line";

async function drawContactsPage({ params, searchParams }: { params: Promise<{ businessId: string }>; searchParams?: Promise<{ locale?: string }> }) {
  const { businessId } = await params;
  const locale: SupportedLocale = (await searchParams)?.locale === "es" ? "es" : "en";
  const copy = messages[locale].purchases;
  const query = `locale=${locale}`;
  const identity = await getCurrentIdentity();
  const canEdit = await viewerCanEdit(businessId);
  const loaded = identity ? await loadSuppliers(businessId, identity) : [];
  const suppliers = loaded ?? [];
  const twins = canEdit ? likelyTwins(suppliers.map(({ contact, invoices }) => ({ id: contact.id, name: contact.name, invoices: invoices.length }))) : undefined;

  return (
    <div className="lh-page">
      <PageHeader title={copy.contacts.title} />
      {loaded === null ? (
        <Notice tone="error" action={<ButtonLink variant="secondary" href={`/business/${businessId}/contacts?${query}`}>{copy.contacts.tryAgain}</ButtonLink>}>{copy.contacts.loadError}</Notice>
      ) : suppliers.length === 0 ? (
        <EmptyState title={copy.contacts.emptyTitle} body={copy.contacts.emptyBody} action={canEdit ? <ButtonLink variant="primary" href={`/business/${businessId}/upload?${query}`}>{copy.contacts.upload}</ButtonLink> : undefined} />
      ) : (
        <>
          <SearchableRows
            label={copy.contacts.title} searchLabel={copy.contacts.search}
            rows={[...suppliers].sort((left, right) => left.contact.name.localeCompare(right.contact.name, locale)).map((supplier) => ({
              id: supplier.contact.id, text: `${supplier.contact.name} ${supplierDetail(supplier, locale)}`, row: (
                <Row
                  key={supplier.contact.id} testId="supplier-row" title={supplier.contact.name} detail={supplierDetail(supplier, locale)} href={`/business/${businessId}/contacts/${encodeURIComponent(supplier.contact.id)}?${query}`}
                  amount={supplierOwed(supplier) ? <>{supplierOwed(supplier)}<span className={rowStyles.word}> {copy.contacts.toPayWord}</span></> : undefined}
                />
              ),
            }))}
          />
          {canEdit && suppliers.length > 1 && <ContactMerge key={twins ? `${twins.fromId} ${twins.intoId}` : "none"} suggested={twins} businessId={businessId} contacts={suppliers.map(({ contact }) => ({ id: contact.id, name: contact.name }))} copy={copy.contacts} />}
        </>
      )}
    </div>
  );
}

/** Everything it shows is read asking the database each question once. */
export default function ContactsPage(props: { params: Promise<{ businessId: string }>; searchParams?: Promise<{ locale?: string }> }) {
  return readOnce(() => drawContactsPage(props));
}
