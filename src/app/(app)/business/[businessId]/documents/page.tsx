import Link from "next/link";

import { getCurrentIdentity } from "@/modules/auth/session";
import { DocumentError, type Document } from "@/modules/documents/document-service";
import { listDocuments, type DocumentListItem } from "@/modules/documents/document-list-service";
import { messages, type SupportedLocale } from "@/i18n/config";
import { AuthorizationError } from "@/modules/permissions/authorize";
import { getPersistenceContext } from "@/modules/persistence/repository-factory";
import { listOtherDocuments } from "@/modules/purchases/purchases-service";
import { PurchasesError } from "@/modules/purchases/repository";
import type { BusinessId } from "@/modules/tenancy/types";
import { formatDate, formatDateTime } from "@/ui/format";
import { labelFrom } from "@/ui/labels/human-label";
import { Badge, ButtonLink, EmptyState, Notice, PageHeader } from "@/ui/primitives";

import styles from "../_money/money.module.css";
import { viewerCanEdit } from "../_money/viewer-access";
import rowStyles from "../invoices/_components/invoice-rows.module.css";
import { totalText } from "../invoices/_components/invoice-text";
import DocumentActions from "./DocumentActions";
import DocumentMore from "./DocumentMore";
import OtherPapersTable from "./OtherPapersTable";
import RefileDocument from "./RefileDocument";

const STATUS_TONE: Record<DocumentListItem["status"], "positive" | "negative" | "warning" | "neutral"> = {
  uploaded: "neutral", processing: "neutral", needs_review: "warning", approved: "positive", failed: "negative",
};

export default async function DocumentsPage({ params, searchParams }: { params: Promise<{ businessId: string }>; searchParams?: Promise<{ locale?: string }> }) {
  const { businessId } = await params;
  const locale: SupportedLocale = (await searchParams)?.locale === "es" ? "es" : "en";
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
  const statusLabel: Record<DocumentListItem["status"], string> = {
    uploaded: copy.statusUploaded,
    processing: copy.statusProcessing,
    needs_review: copy.statusNeedsReview,
    approved: copy.statusApproved,
    failed: copy.statusFailed,
  };
  /** The supplier and the amount once they are known: the name of the file says nothing to its owner. */
  const titleOf = (document: DocumentListItem) => (document.supplier ? [document.supplier, totalText(document)].filter(Boolean).join(" · ") : document.originalFileName);
  const empty = documents.length === 0 && others.length === 0;

  return (
    <div className={styles.page}>
      <PageHeader
        title={copy.title}
        actions={!loadError && !empty ? <ButtonLink variant="primary" href={uploadHref}>{copy.upload}</ButtonLink> : undefined}
      />
      {loadError ? (
        <Notice tone="error" action={<ButtonLink variant="secondary" href={`/business/${businessId}/documents?${query}`}>{copy.tryAgain}</ButtonLink>}>{copy.loadError}</Notice>
      ) : empty ? (
        <EmptyState title={copy.empty} body={copy.emptyBody} action={<ButtonLink variant="primary" href={uploadHref}>{copy.upload}</ButtonLink>} />
      ) : (
        <>
          {documents.length > 0 && (
            <ul className={rowStyles.list} aria-label={copy.title}>
              {documents.map((document) => (
                <li className={rowStyles.row} key={document.id} data-testid="document-row">
                  <div className={rowStyles.main}>
                    {document.invoiceId
                      ? <Link className={rowStyles.name} href={`/business/${businessId}/invoices/${document.invoiceId}?${query}`}>{titleOf(document)}<span className="sr-only"> {copy.openReview}</span></Link>
                      : <p className={styles.rowTitle}>{document.originalFileName}</p>}
                    <p className={rowStyles.meta}>
                      {document.supplier ? `${document.originalFileName} · ` : null}
                      <time dateTime={document.createdAt}>{copy.uploadedOn.replace("{date}", formatDate(document.createdAt, locale))}</time>
                      {document.status === "failed" && !document.canRetry && !document.invoiceId ? ` · ${copy.noAttemptsLeft}` : null}
                    </p>
                  </div>
                  <DocumentMore
                    label={copy.more} fileName={document.originalFileName}
                    status={document.discarded ? <Badge tone="neutral">{messages[locale].invoices.badgeDiscarded}</Badge> : <Badge tone={STATUS_TONE[document.status]}>{statusLabel[document.status]}</Badge>}
                    actions={canEdit ? <DocumentActions businessId={businessId} documentId={document.id} fileName={document.originalFileName} invoiceId={document.invoiceId} failed={document.status === "failed"} canRetry={document.canRetry} locale={locale} copy={copy} /> : null}
                  >
                    <div><ButtonLink href={`/api/documents/${document.id}/download`}>{copy.download}<span className="sr-only"> {document.originalFileName}</span></ButtonLink></div>
                    {canEdit && !document.discarded && document.status !== "approved" && document.status !== "processing" ? <RefileDocument businessId={businessId} documentId={document.id} fileName={document.originalFileName} /> : null}
                  </DocumentMore>
                </li>
              ))}
            </ul>
          )}
          {others.length > 0 && (
            <section className="lh-card" id="other-papers" aria-labelledby="other-papers-title">
              <div className={styles.stack}>
                <div className={styles.stackTight}>
                  <h2 className={styles.subTitle} id="other-papers-title">{copy.otherPapersTitle}</h2>
                  <p className={styles.muted}>{copy.otherPapersHelp}</p>
                </div>
                <OtherPapersTable
                  rows={others.map((document) => ({
                    id: document.id,
                    fileName: document.originalFileName,
                    typeLabel: labelFrom(types, document.documentType ?? "other", types.other),
                    year: document.documentYear === undefined ? "" : String(document.documentYear),
                    uploaded: formatDateTime(document.createdAt, locale),
                  }))}
                  copy={{ caption: copy.otherPapersTitle, colFile: copy.colFile, colType: copy.colType, colYear: copy.colYear, colUploaded: copy.colUploaded, download: copy.download }}
                />
              </div>
            </section>
          )}
        </>
      )}
    </div>
  );
}
