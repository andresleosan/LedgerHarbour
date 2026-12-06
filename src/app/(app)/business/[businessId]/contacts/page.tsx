import Link from "next/link";

import { getCurrentIdentity } from "@/modules/auth/session";
import { AuthorizationError } from "@/modules/permissions/authorize";
import { messages, type SupportedLocale } from "@/i18n/config";
import { listContacts } from "@/modules/purchases/purchases-service";
import { PurchasesError, type Contact } from "@/modules/purchases/repository";
import { purchasesDependencies } from "@/modules/purchases/route-support";
import type { BusinessId } from "@/modules/tenancy/types";

import ContactMerge from "./ContactMerge";

export default async function ContactsPage({ params, searchParams }: { params: Promise<{ businessId: string }>; searchParams?: Promise<{ locale?: string }> }) {
  const { businessId } = await params;
  const locale: SupportedLocale = (await searchParams)?.locale === "es" ? "es" : "en";
  const copy = messages[locale].purchases;
  const query = `locale=${locale}`;
  let suppliers: Contact[] = [];
  let loadError = false;
  const identity = await getCurrentIdentity();
  if (identity) {
    try {
      suppliers = (await listContacts(businessId as BusinessId, identity, purchasesDependencies())).filter((contact) => contact.kind !== "customer");
    } catch (error) {
      if (!(error instanceof PurchasesError) && !(error instanceof AuthorizationError)) throw error;
      loadError = true;
    }
  }
  const fill = (text: string, value: string) => text.replace("{value}", value);

  return (
    <div className="operational-page contacts-page">
      <style>{`.contact-row{flex-wrap:wrap}.contact-row>div:first-child{flex:1 1 220px}.contact-merge{margin-top:16px}.contact-merge .review-field{margin-bottom:12px}`}</style>
      <div className="page-shell invoice-shell">
        <Link className="page-back" href={`/business/${businessId}?${query}`}>LedgerHarbour / {copy.contacts.back}</Link>
        <section className="invoice-hero" aria-labelledby="contacts-title">
          <div><p className="page-eyebrow">{copy.contacts.eyebrow}</p><h1 className="page-title" id="contacts-title">{copy.contacts.title}</h1><p className="page-description">{copy.contacts.description}</p></div>
        </section>
        {loadError ? <section className="page-card page-empty" role="alert"><strong>{copy.contacts.loadError}</strong></section>
          : suppliers.length === 0 ? <section className="page-card page-empty" aria-live="polite"><p><strong>{copy.contacts.empty}</strong></p></section>
          : <>
            <section className="invoice-list" aria-labelledby="contacts-title">{suppliers.map((contact) => (
              <article className="invoice-row contact-row" key={contact.id}>
                <div>
                  <strong>{contact.name}</strong>
                  <p>{contact.gstNumber ? fill(copy.contacts.gstNumber, contact.gstNumber) : copy.contacts.noGstNumber}</p>
                  <p>{contact.defaultGstTreatment ? fill(copy.contacts.defaultTreatment, copy.gst.treatments[contact.defaultGstTreatment]) : copy.contacts.noDefaultTreatment}</p>
                </div>
              </article>
            ))}</section>
            {suppliers.length > 1 && <ContactMerge businessId={businessId} contacts={suppliers.map((contact) => ({ id: contact.id, name: contact.name }))} copy={copy.contacts} />}
          </>}
      </div>
    </div>
  );
}
