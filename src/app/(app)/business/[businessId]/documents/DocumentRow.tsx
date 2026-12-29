"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";

import { messages, type SupportedLocale } from "@/i18n/config";
import { Badge, Row, RowMore, type BadgeProps } from "@/ui/primitives";

import rowStyles from "../invoices/_components/invoice-rows.module.css";
import { NotAnInvoice } from "../upload/NotAnInvoice";
import DocumentActions from "./DocumentActions";
import { downloadHref, openingText, openPaper } from "./open-paper";
import { useRemovePaper } from "./RemovePaper";

export interface DocumentRowProps {
  businessId: string;
  locale: SupportedLocale;
  canEdit: boolean;
  id: string;
  fileName: string;
  mimeType: string;
  /** null until it is read. */
  supplier: string | null;
  detail: string;
  /** "Uploaded 29 Dec 2026". */
  uploaded: string;
  /** How it stands, only when it is out of the ordinary. */
  badge: { tone: BadgeProps["tone"]; text: string } | null;
  amount: string;
  invoiceId: string | null;
  /** Its invoice is in the books: that one goes first. */
  inBooks: boolean;
  canRemove: boolean;
  failed: boolean;
  canRetry: boolean;
  canRefile: boolean;
}

/** An invoice's or a receipt's paper: its line opens the paper, and its invoice is the first thing in «⋯». */
export function DocumentRow({ businessId, locale, canEdit, id, fileName, mimeType, supplier, detail, uploaded, badge, amount, invoiceId, inBooks, canRemove, failed, canRetry, canRefile }: DocumentRowProps) {
  const router = useRouter();
  const copy = messages[locale].documentList;
  const { upload, removePaper } = messages[locale].capture;
  const [refiling, setRefiling] = useState(false);
  const rowId = `doc-${id}`;
  const { remove, busy, refusal } = useRemovePaper({ businessId, documentId: id, fileName, from: () => document.getElementById(rowId) });
  const title = supplier ?? fileName;
  const stuck = canEdit && failed;
  return (
    <Row
      id={rowId} testId="document-row" detail={detail} badge={badge ? <Badge tone={badge.tone}>{badge.text}</Badge> : undefined} amount={amount}
      title={<>{title}<span className="sr-only"> {supplier ? `${fileName}. ` : null}{openingText(mimeType, locale)}</span></>}
      onSelect={() => openPaper(id, mimeType)}
      action={(
        <RowMore
          name={title} disabled={busy}
          actions={[
            ...(invoiceId ? [{ label: copy.seeInvoice, href: `/business/${businessId}/invoices/${invoiceId}?locale=${locale}` }] : []),
            { label: copy.download, href: downloadHref(id) },
            ...(canEdit && canRefile ? [{ label: upload.notInvoice, onSelect: () => setRefiling(true) }] : []),
            ...(canEdit && canRemove ? [{ label: removePaper.button, onSelect: () => void remove() }] : []),
          ]}
        >
          <p className={rowStyles.meta}>{supplier ? `${fileName} · ` : null}{uploaded}</p>
          {canEdit && inBooks ? <p className={rowStyles.meta}>{copy.voidFirst}</p> : null}
        </RowMore>
      )}
      below={stuck || refiling || refusal ? (
        <>
          {stuck ? <DocumentActions businessId={businessId} documentId={id} fileName={fileName} invoiceId={invoiceId} failed canRetry={canRetry} locale={locale} copy={copy} /> : null}
          {stuck && !canRetry && !invoiceId ? <p className={rowStyles.meta}>{copy.noAttemptsLeft}</p> : null}
          {refiling ? <NotAnInvoice businessId={businessId} documentId={id} fileName={fileName} startOpen onClose={() => setRefiling(false)} onKept={() => router.refresh()} /> : null}
          {refusal}
        </>
      ) : undefined}
    />
  );
}
