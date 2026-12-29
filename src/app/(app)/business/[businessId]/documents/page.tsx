import { readOnce } from "@/db/read-once";
import { getCurrentIdentity } from "@/modules/auth/session";
import { DocumentError, type Document } from "@/modules/documents/document-service";
import { listDocuments, type DocumentListItem } from "@/modules/documents/document-list-service";
import { messages, type SupportedLocale } from "@/i18n/config";
import { AuthorizationError } from "@/modules/permissions/authorize";
import { getPersistenceContext } from "@/modules/persistence/repository-factory";
import { listOtherDocuments } from "@/modules/purchases/purchases-service";
import { PurchasesError } from "@/modules/purchases/repository";
import type { BusinessId } from "@/modules/tenancy/types";
import { formatDate } from "@/ui/format";
import { labelFrom } from "@/ui/labels/human-label";
import { ButtonLink, EmptyState, Notice, PageHeader, SearchableRows } from "@/ui/primitives";

import { viewerCanEdit } from "../_money/viewer-access";
import { totalText } from "../invoices/_components/invoice-text";
import InvoiceFilters from "../invoices/InvoiceFilters";
import { DocumentRow, type DocumentRowProps } from "./DocumentRow";
import { OtherPaperRow } from "./OtherPaperRow";

async function drawDocumentsPage({ params, searchParams }: { params: Promise<{ businessId: string }>; searchParams?: Promise<{ locale?: string; papers?: string }> }) {
  const { businessId } = await params;
  const { locale: asked, papers: wanted } = (await searchParams) ?? {};
  const locale: SupportedLocale = asked === "es" ? "es" : "en";
  const copy = messages[locale].documentList;
  const types = messages[locale].purchases.upload.types;
  const query = `locale=${locale}`;
  const uploadHref = `/business/${businessId}/upload?${query}`;
  let documents: DocumentListItem[] = [];
  let others: Document[] = [];
  let loadError = false;
  const identity = await getCurrentIdentity();
  const canEdit = await viewerCanEdit(businessId);
  if (identity) {
    const persistence = getPersistenceContext();
    try {
      documents = await listDocuments(businessId as BusinessId, identity, {
        tenancyRepository: persistence.tenancyRepository,
        documentRepository: persistence.documentRepository,
        invoices: persistence.invoiceRepository,
        jobs: persistence.jobRepository,
      });
      others = await listOtherDocuments(businessId as BusinessId, identity, {}, { tenancyRepository: persistence.tenancyRepository, documentRepository: persistence.documentRepository });
    } catch (error) {
      if (!(error instanceof DocumentError) && !(error instanceof PurchasesError) && !(error instanceof AuthorizationError)) throw error;
      loadError = true;
    }
  }
  /** How it stands, when that is not simply being in the books. Thrown away or cancelled is said before anything else. */
  const standing = (document: DocumentListItem): DocumentRowProps["badge"] => {
    if (document.discarded) return { tone: "neutral", text: messages[locale].invoices.badgeDiscarded };
    if (document.voided) return { tone: "neutral", text: messages[locale].invoices.stateVoided };
    switch (document.status) {
      case "approved": return null;
      case "needs_review": return { tone: "warning", text: copy.statusNeedsReview };
      case "failed": return { tone: "negative", text: copy.statusFailed };
      case "processing": return { tone: "neutral", text: copy.statusProcessing };
      default: return { tone: "neutral", text: copy.statusUploaded };
    }
  };
  const uploadedOn = (createdAt: string) => copy.uploadedOn.replace("{date}", formatDate(createdAt, locale));
  const empty = documents.length === 0 && others.length === 0;
  // One list at a time; asked for the one that is empty, the other is shown.
  const showOthers = others.length > 0 && (wanted === "other" || documents.length === 0);

  return (
    <div className="lh-page">
      <PageHeader title={copy.title} />
      {loadError ? (
        <Notice tone="error" action={<ButtonLink variant="secondary" href={`/business/${businessId}/documents?${query}`}>{copy.tryAgain}</ButtonLink>}>{copy.loadError}</Notice>
      ) : empty ? (
        <EmptyState title={copy.empty} body={copy.emptyBody} action={canEdit ? <ButtonLink variant="primary" href={uploadHref}>{copy.upload}</ButtonLink> : undefined} />
      ) : (
        <>
          {documents.length > 0 && others.length > 0 ? (
            <InvoiceFilters
              label={copy.filterLabel} value={showOthers ? "other" : "invoices"}
              options={[
                { value: "invoices", label: copy.papersFilter.replace("{n}", String(documents.length)), href: `/business/${businessId}/documents?${query}` },
                { value: "other", label: copy.othersFilter.replace("{n}", String(others.length)), href: `/business/${businessId}/documents?${query}&papers=other` },
              ]}
            />
          ) : null}
          {showOthers ? (
            <section id="other-papers" aria-label={copy.otherPapersTitle}>
              <SearchableRows
                key="other" label={copy.otherPapersTitle} searchLabel={copy.search}
                rows={others.map((document) => {
                  const detail = [labelFrom(types, document.documentType ?? "other", types.other), document.documentYear, uploadedOn(document.createdAt)].filter(Boolean).join(" · ");
                  return { id: document.id, text: `${document.originalFileName} ${detail}`, row: <OtherPaperRow key={document.id} businessId={businessId} locale={locale} canEdit={canEdit} id={document.id} fileName={document.originalFileName} mimeType={document.originalMimeType} detail={detail} /> };
                })}
              />
            </section>
          ) : (
            <SearchableRows
              key="invoices" label={copy.title} searchLabel={copy.search}
              rows={documents.map((document) => {
                const badge = standing(document);
                const day = document.paperDate ? formatDate(document.paperDate, locale) : uploadedOn(document.createdAt);
                return {
                  id: document.id, text: [document.supplier, document.originalFileName, totalText(document), badge?.text, day].filter(Boolean).join(" "), row: (
                    <DocumentRow
                      key={document.id} businessId={businessId} locale={locale} canEdit={canEdit} id={document.id} fileName={document.originalFileName} mimeType={document.originalMimeType} supplier={document.supplier}
                      detail={[day, document.supplier ? document.originalFileName : null].filter(Boolean).join(" · ")} uploaded={uploadedOn(document.createdAt)} badge={badge} amount={totalText(document)}
                      invoiceId={document.invoiceId} inBooks={document.status === "approved" && !document.voided} canRemove={document.status !== "approved"} failed={document.status === "failed"} canRetry={document.canRetry}
                      canRefile={!document.discarded && document.status !== "approved" && document.status !== "processing"}
                    />
                  ),
                };
              })}
            />
          )}
        </>
      )}
    </div>
  );
}

/** Everything it shows is read asking the database each question once. */
export default function DocumentsPage(props: { params: Promise<{ businessId: string }>; searchParams?: Promise<{ locale?: string; papers?: string }> }) {
  return readOnce(() => drawDocumentsPage(props));
}
