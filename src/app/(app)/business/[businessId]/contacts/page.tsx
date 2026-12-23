import { getCurrentIdentity } from "@/modules/auth/session";
import { AuthorizationError } from "@/modules/permissions/authorize";
import { messages, type SupportedLocale } from "@/i18n/config";
import { listContacts } from "@/modules/purchases/purchases-service";
import { PurchasesError, type Contact } from "@/modules/purchases/repository";
import { purchasesDependencies } from "@/modules/purchases/route-support";
import type { BusinessId } from "@/modules/tenancy/types";
import { ButtonLink, EmptyState, Notice, PageHeader } from "@/ui/primitives";

import styles from "../_money/money.module.css";
import { viewerCanEdit } from "../_money/viewer-access";
import rowStyles from "../invoices/_components/invoice-rows.module.css";
import ContactMerge from "./ContactMerge";

export default async function ContactsPage({ params, searchParams }: { params: Promise<{ businessId: string }>; searchParams?: Promise<{ locale?: string }> }) {
  const { businessId } = await params;
  const locale: SupportedLocale = (await searchParams)?.locale === "es" ? "es" : "en";
  const copy = messages[locale].purchases;
  const query = `locale=${locale}`;
  let suppliers: Contact[] = [];
  let loadError = false;
  const identity = await getCurrentIdentity();
  const canEdit = await viewerCanEdit(businessId);
  if (identity) {
    try {
      suppliers = (await listContacts(businessId as BusinessId, identity, purchasesDependencies())).filter((contact) => contact.kind !== "customer");
    } catch (error) {
      if (!(error instanceof PurchasesError) && !(error instanceof AuthorizationError)) throw error;
      loadError = true;
    }
  }

  return (
    <div className={styles.page}>
      <PageHeader title={copy.contacts.title} />
      {loadError ? (
        <Notice tone="error" action={<ButtonLink variant="secondary" href={`/business/${businessId}/contacts?${query}`}>{copy.contacts.tryAgain}</ButtonLink>}>{copy.contacts.loadError}</Notice>
      ) : suppliers.length === 0 ? (
        <EmptyState title={copy.contacts.emptyTitle} body={copy.contacts.emptyBody} action={<ButtonLink variant="primary" href={`/business/${businessId}/upload?${query}`}>{copy.contacts.upload}</ButtonLink>} />
      ) : (
        <>
          <ul className={rowStyles.list} aria-label={copy.contacts.title}>
            {suppliers.map((contact) => (
              <li className={rowStyles.row} key={contact.id} data-testid="supplier-row">
                <p className={styles.rowTitle}>{contact.name}</p>
                <p className={rowStyles.meta}>{[contact.gstNumber ? copy.contacts.gstNumber.replace("{value}", contact.gstNumber) : null, contact.defaultGstTreatment ? copy.gst.treatments[contact.defaultGstTreatment] : null].filter(Boolean).join(" · ")}</p>
              </li>
            ))}
          </ul>
          {canEdit && suppliers.length > 1 && <ContactMerge businessId={businessId} contacts={suppliers.map((contact) => ({ id: contact.id, name: contact.name }))} copy={copy.contacts} />}
        </>
      )}
    </div>
  );
}
