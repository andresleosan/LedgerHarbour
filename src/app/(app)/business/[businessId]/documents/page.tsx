import { getCurrentIdentity } from "@/modules/auth/session";
import { DocumentError, type Document } from "@/modules/documents/document-service";
import { listDocuments, type DocumentListItem } from "@/modules/documents/document-list-service";
import { messages, type SupportedLocale } from "@/i18n/config";
import { AuthorizationError } from "@/modules/permissions/authorize";
import { getPersistenceContext } from "@/modules/persistence/repository-factory";
import { listOtherDocuments } from "@/modules/purchases/purchases-service";
import { PurchasesError } from "@/modules/purchases/repository";
import type { BusinessId } from "@/modules/tenancy/types";
import { formatDateTime } from "@/ui/format";
import { labelFrom } from "@/ui/labels/human-label";
import { Badge, ButtonLink, EmptyState, Notice, PageHeader } from "@/ui/primitives";

import styles from "../_money/money.module.css";
import DocumentActions from "./DocumentActions";
import OtherPapersTable from "./OtherPapersTable";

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
  const empty = documents.length === 0 && others.length === 0;

  return (
    <div className={styles.page}>
      <PageHeader
        title={copy.title}
        description={copy.description}
        actions={!loadError && !empty ? <ButtonLink variant="primary" href={uploadHref}>{copy.upload}</ButtonLink> : undefined}
      />
      {loadError ? (
        <Notice tone="error" action={<ButtonLink variant="secondary" href={`/business/${businessId}/documents?${query}`}>{copy.tryAgain}</ButtonLink>}>{copy.loadError}</Notice>
      ) : empty ? (
        <EmptyState title={copy.empty} body={copy.emptyBody} action={<ButtonLink variant="primary" href={uploadHref}>{copy.upload}</ButtonLink>} />
      ) : (
        <>
          {documents.length > 0 && (
            <section className="lh-card" aria-label={copy.title}>
              <div className={styles.rows}>
                {documents.map((document) => (
                  <article className={`${styles.row} ${styles.rowWide}`} key={document.id}>
                    <div className={styles.stackTight}>
                      <p className={styles.rowTitle}>{document.originalFileName}</p>
                      <div className={styles.badges}>{document.discarded ? <Badge tone="neutral">{messages[locale].invoices.badgeDiscarded}</Badge> : <Badge tone={STATUS_TONE[document.status]}>{statusLabel[document.status]}</Badge>}</div>
                      <p className={styles.rowMeta}><time dateTime={document.createdAt}>{copy.uploadedOn.replace("{date}", formatDateTime(document.createdAt, locale))}</time></p>
                      {document.status === "failed" && !document.canRetry && !document.invoiceId && <p className={styles.rowMeta}>{copy.noAttemptsLeft}</p>}
                      <div>
                        <ButtonLink variant="quiet" href={`/api/documents/${document.id}/download`}>{copy.download}<span className="sr-only"> {document.originalFileName}</span></ButtonLink>
                      </div>
                    </div>
                    <DocumentActions businessId={businessId} documentId={document.id} fileName={document.originalFileName} invoiceId={document.invoiceId} failed={document.status === "failed"} canRetry={document.canRetry} locale={locale} copy={copy} />
                  </article>
                ))}
              </div>
            </section>
          )}
          {others.length > 0 && (
            <section className="lh-card" id="other-papers" aria-labelledby="other-papers-title">
              <div className={styles.stack}>
                <div className={styles.stackTight}>
                  <h2 className={styles.sectionTitle} id="other-papers-title">{copy.otherPapersTitle}</h2>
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
