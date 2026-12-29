"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";

import { messages } from "@/i18n/config";
import { withLocale } from "@/i18n/locale";
import { Badge, ButtonLink, DataTable, EmptyState, ErrorState, LoadingState, Notice, PageHeader, useToast } from "@/ui/primitives";
import { dueText } from "@/ui/due-text";
import { useUrlLocale } from "@/ui/useUrlLocale";

import compact from "../../../calendar/compact.module.css";
import type { ViewerAccess } from "../../access-rules";
import { statusOf } from "../../invoice-status";
import { dateText, fill, invoiceNumber, poundsText, todayIso } from "../../money-format";
import { callApi, errorText, type InvoiceView } from "../../sales-api";
import styles from "../../sales.module.css";
import { InvoiceActions } from "./InvoiceActions";
import { SharePdf } from "./SharePdf";

type Failure = { notFound: boolean; message: string };

export function InvoiceDetailClient({ businessId, invoiceId, access }: { businessId: string; invoiceId: string; access: ViewerAccess }) {
  const { locale, searchParams } = useUrlLocale();
  const copy = messages[locale].sales;
  const text = copy.detail;
  const api = `/api/businesses/${businessId}/sales/invoices`;
  const toast = useToast();
  const rootRef = useRef<HTMLDivElement>(null);
  const [invoice, setInvoice] = useState<InvoiceView | null>(null);
  const [original, setOriginal] = useState<InvoiceView | null>(null);
  const [failure, setFailure] = useState<Failure | null>(null);
  const [forbidden, setForbidden] = useState(false);
  // Counts the actions that worked: it remounts the action list, so every disclosure is closed again after one.
  const [actionsVersion, setActionsVersion] = useState(0);
  const canEdit = access.canEdit && !forbidden;
  // Back to the list as it was left (tab, search), without the mark of a new invoice.
  const listParams = new URLSearchParams(searchParams.toString());
  listParams.delete("new");
  const salesHref = withLocale(`/business/${businessId}/sales`, listParams, locale);
  const plainHref = (path: string) => withLocale(`/business/${businessId}/${path}`, "", locale);

  const load = async () => {
    const result = await callApi<InvoiceView>(`${api}/${encodeURIComponent(invoiceId)}`);
    if (!result.ok) { setFailure({ notFound: result.code === "INVOICE_NOT_FOUND", message: errorText(result.code, copy) }); return; }
    setInvoice(result.data);
    setFailure(null);
    if (result.data.kind === "credit_note" && result.data.creditForId) {
      const parent = await callApi<InvoiceView>(`${api}/${encodeURIComponent(result.data.creditForId)}`);
      setOriginal(parent.ok ? parent.data : null);
    }
  };

  useEffect(() => { void load(); }, [businessId, invoiceId]);

  /** An action worked: say so, show the new state and put the reader back at the top, where the new status is. */
  const done = async (message: string) => {
    toast.show({ message });
    await load();
    setActionsVersion((current) => current + 1);
    window.setTimeout(() => {
      const heading = rootRef.current?.querySelector<HTMLElement>("h1");
      if (!heading) return;
      heading.tabIndex = -1;
      heading.focus();
    }, 0);
  };

  const back = { href: salesHref, label: text.back };
  const backToSales = <ButtonLink variant="secondary" href={salesHref}>{text.backToSales}</ButtonLink>;

  if (!invoice) {
    return (
      <div className="lh-page" ref={rootRef}>
        {failure?.notFound ? (
          <>
            <PageHeader title={copy.title} back={back} />
            <EmptyState title={text.notFound} body={text.notFoundBody} action={backToSales} />
          </>
        ) : failure ? (
          <>
            <PageHeader title={copy.title} back={back} />
            <ErrorState title={failure.message} body={copy.loadErrorBody} retry={{ label: copy.retry, onClick: () => void load() }} />
            <div className="lh-actions">{backToSales}</div>
          </>
        ) : (
          <>
            <PageHeader title={copy.title} back={back} />
            <LoadingState label={text.loading} />
          </>
        )}
      </div>
    );
  }

  const number = invoiceNumber(invoice);
  const credit = invoice.kind === "credit_note";
  const sign = credit ? -1 : 1;
  const today = todayIso();
  const state = statusOf(invoice, copy, today);
  const owed = invoice.outstandingPence > 0;
  const due = invoice.dueDate ? dueText(invoice.dueDate, today, locale) : null;
  const pdfUrl = `${api}/${invoice.id}/pdf`;

  return (
    <div className="lh-page" ref={rootRef}>
      <PageHeader
        title={fill(credit ? copy.common.creditNoteNumber : copy.common.invoiceNumber, { number })}
        back={back}
        status={!owed || state.label === copy.status.part_paid ? <Badge tone={state.tone}>{state.label}</Badge> : undefined}
        actions={owed ? undefined : <ButtonLink variant="secondary" href={pdfUrl} target="_blank" rel="noopener">{text.openPdf}<span className="sr-only"> ({copy.common.opensNewTab})</span></ButtonLink>}
      />
      {!canEdit && <Notice tone="info">{copy.readOnly}</Notice>}
      {canEdit && owed && actionsVersion === 0 && searchParams.get("new") === "1" && <Notice tone="success">{fill(text.ready, { number, customer: invoice.customerName })}</Notice>}

      {owed && (
        <section className={`lh-card ${styles.card}`} aria-labelledby="detail-owed-title">
          <div>
            <h2 className={styles.owedNow} id="detail-owed-title">{fill(text.owedNow, { amount: poundsText(invoice.outstandingPence) })}</h2>
            <p className={compact.muted}><span className={due?.late ? "lh-late" : undefined}>{due ? due.text : text.noDueDate}</span></p>
          </div>
          <SharePdf url={pdfUrl} number={number} shareLabel={text.sharePdf} openLabel={text.openPdf} opensNewTab={copy.common.opensNewTab} />
          {canEdit && (
            <details className="lh-disclosure" open={due?.late ?? false}>
              <summary>{fill(text.paidQuestion, { customer: invoice.customerName })}</summary>
              <div className={styles.paidHow}>
                <p><strong>{text.paidBankLead}</strong> {text.paidBank}</p>
                <div className="lh-actions">
                  <ButtonLink href={plainHref("movements/import")}>{text.importStatement}</ButtonLink>
                  <ButtonLink variant="quiet" href={plainHref("movements/review")}>{text.toReview}</ButtonLink>
                </div>
                <p><strong>{text.paidCashLead}</strong> {text.paidCash}</p>
              </div>
            </details>
          )}
        </section>
      )}

      <section className={`lh-card ${styles.card}`} aria-labelledby="detail-title">
        <h2 className="sr-only" id="detail-title">{text.detailsTitle}</h2>
        {credit && invoice.creditForId && original && (
          <p className={styles.intro}>
            {fill(text.creditFor, { number: invoiceNumber(original) })}{" "}
            <Link href={withLocale(`/business/${businessId}/sales/invoices/${original.id}`, listParams, locale)}>{copy.common.view}<span className="sr-only"> {invoiceNumber(original)}</span></Link>
          </p>
        )}
        <dl className={styles.detailGrid}>
          <div><dt>{text.customer}</dt><dd>{invoice.customerName}</dd></div>
          <div><dt>{text.issueDate}</dt><dd>{dateText(invoice.issueDate, locale)}</dd></div>
          {!credit && <div><dt>{text.dueDate}</dt><dd>{invoice.dueDate ? dateText(invoice.dueDate, locale) : text.noDueDate}</dd></div>}
          {invoice.reference && <div><dt>{text.reference}</dt><dd>{invoice.reference}</dd></div>}
          {invoice.notes && <div><dt>{text.notes}</dt><dd>{invoice.notes}</dd></div>}
        </dl>
        <div className={`${compact.table} ${compact.plain} ${styles.invoiceLines}`}>
          <DataTable
            caption={text.linesCaption}
            captionHidden
            rows={invoice.lines}
            rowKey={(line) => String(line.lineNo)}
            empty={null}
            columns={[
              { key: "description", header: text.columns.description, primary: true, cell: (line) => line.description },
              { key: "net", header: text.columns.net, align: "end", cell: (line) => poundsText(sign * line.netPence) },
              { key: "gst", header: text.columns.gst, align: "end", hideOnPhone: true, cell: (line) => poundsText(sign * line.gstPence) },
              { key: "total", header: text.columns.total, align: "end", hideOnPhone: true, cell: (line) => poundsText(sign * (line.netPence + line.gstPence)) },
            ]}
          />
        </div>
        <dl className={styles.totals}>
          <div><dt>{text.net}</dt><dd>{poundsText(sign * invoice.netPence)}</dd></div>
          <div><dt>{text.gst}</dt><dd>{poundsText(sign * invoice.gstPence)}</dd></div>
          <div className={styles.totalsStrong}><dt>{text.total}</dt><dd>{poundsText(sign * invoice.grossPence)}</dd></div>
          {!credit && invoice.status === "issued" && (
            <>
              {invoice.creditedPence !== 0 && <div><dt>{text.takenOff}</dt><dd>{poundsText(invoice.creditedPence)}</dd></div>}
              {invoice.paidPence !== 0 && <div><dt>{text.paid}</dt><dd>{poundsText(invoice.paidPence)}</dd></div>}
              {owed && invoice.outstandingPence !== invoice.grossPence && <div className={styles.totalsStrong}><dt>{text.owed}</dt><dd>{poundsText(invoice.outstandingPence)}</dd></div>}
            </>
          )}
        </dl>
        {invoice.writtenOffOn && (
          <Notice tone="warning">
            {fill(text.writtenOffNote, { date: dateText(invoice.writtenOffOn, locale), net: poundsText(invoice.badDebtNetPence), gst: poundsText(invoice.reliefAcceptedOn ? 0 : invoice.badDebtGstPence) })}
            {invoice.reliefAcceptedOn && <> {fill(text.reliefDoneNote, { date: dateText(invoice.reliefAcceptedOn, locale) })}</>}
          </Notice>
        )}
      </section>

      {canEdit && invoice.status !== "void" && (
        <section className={`lh-card ${styles.card}`} aria-labelledby="detail-actions-title">
          <h2 className={compact.title} id="detail-actions-title">{credit ? text.actionsTitleNote : text.actionsTitle}</h2>
          <InvoiceActions key={actionsVersion} copy={copy} locale={locale} businessId={businessId} invoice={invoice} onForbidden={() => setForbidden(true)} onDone={done} />
        </section>
      )}
    </div>
  );
}
