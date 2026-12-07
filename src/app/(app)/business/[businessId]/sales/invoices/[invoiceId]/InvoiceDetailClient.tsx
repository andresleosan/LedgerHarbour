"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";

import { messages } from "@/i18n/config";
import { withLocale } from "@/i18n/locale";
import { Badge, ButtonLink, DataTable, EmptyState, ErrorState, LoadingState, Notice, PageHeader, useToast } from "@/ui/primitives";
import { useUrlLocale } from "@/ui/useUrlLocale";

import type { ViewerAccess } from "../../access-rules";
import { statusOf } from "../../invoice-status";
import { dateText, fill, invoiceNumber, poundsText, todayIso } from "../../money-format";
import { callApi, errorText, type InvoiceView } from "../../sales-api";
import styles from "../../sales.module.css";
import { InvoiceActions } from "./InvoiceActions";

type Failure = { notFound: boolean; message: string };

export function InvoiceDetailClient({ businessId, invoiceId, access }: { businessId: string; invoiceId: string; access: ViewerAccess }) {
  const { locale, hrefFor } = useUrlLocale();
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
  const salesHref = hrefFor(`/business/${businessId}/sales`);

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
      <div className={styles.page} ref={rootRef}>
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
  const state = statusOf(invoice, copy, todayIso());

  return (
    <div className={styles.page} ref={rootRef}>
      <PageHeader
        title={fill(credit ? copy.common.creditNoteNumber : copy.common.invoiceNumber, { number })}
        back={back}
        actions={(
          <>
            <Badge tone={state.tone}>{state.label}</Badge>
            <ButtonLink variant="secondary" href={`${api}/${invoice.id}/pdf`} target="_blank" rel="noopener">{text.openPdf}<span className="sr-only"> ({copy.common.opensNewTab})</span></ButtonLink>
          </>
        )}
      />
      {!canEdit && <Notice tone="info">{copy.readOnly}</Notice>}

      <section className={`lh-card ${styles.card}`} aria-labelledby="detail-title">
        <h2 className={styles.title} id="detail-title">{text.detailsTitle}</h2>
        {credit && invoice.creditForId && original && (
          <p className={styles.intro}>
            {fill(text.creditFor, { number: invoiceNumber(original) })}{" "}
            <Link href={hrefFor(`/business/${businessId}/sales/invoices/${original.id}`)}>{copy.common.view}<span className="sr-only"> {invoiceNumber(original)}</span></Link>
          </p>
        )}
        <dl className={styles.detailGrid}>
          <div><dt>{text.customer}</dt><dd>{invoice.customerName}</dd></div>
          <div><dt>{text.issueDate}</dt><dd>{dateText(invoice.issueDate, locale)}</dd></div>
          {!credit && <div><dt>{text.dueDate}</dt><dd>{invoice.dueDate ? dateText(invoice.dueDate, locale) : copy.common.none}</dd></div>}
          {invoice.reference && <div><dt>{text.reference}</dt><dd>{invoice.reference}</dd></div>}
          {invoice.notes && <div><dt>{text.notes}</dt><dd>{invoice.notes}</dd></div>}
        </dl>
      </section>

      <section className={`lh-card ${styles.card}`} aria-labelledby="detail-lines-title">
        <h2 className={styles.title} id="detail-lines-title">{text.linesTitle}</h2>
        <div className={styles.tableBox}>
          <DataTable
            caption={text.linesCaption}
            captionHidden
            rows={invoice.lines}
            rowKey={(line) => String(line.lineNo)}
            empty={null}
            columns={[
              { key: "description", header: text.columns.description, primary: true, cell: (line) => line.description },
              { key: "net", header: text.columns.net, align: "end", cell: (line) => poundsText(sign * line.netPence) },
              { key: "gst", header: text.columns.gst, align: "end", cell: (line) => poundsText(sign * line.gstPence) },
              { key: "total", header: text.columns.total, align: "end", cell: (line) => poundsText(sign * (line.netPence + line.gstPence)) },
            ]}
          />
        </div>
        <h3 className={styles.subtitle}>{text.totalsTitle}</h3>
        <dl className={styles.totals}>
          <div><dt>{text.net}</dt><dd>{poundsText(sign * invoice.netPence)}</dd></div>
          <div><dt>{text.gst}</dt><dd>{poundsText(sign * invoice.gstPence)}</dd></div>
          <div className={styles.totalsStrong}><dt>{text.total}</dt><dd>{poundsText(sign * invoice.grossPence)}</dd></div>
          {!credit && invoice.status === "issued" && (
            <>
              <div><dt>{text.takenOff}</dt><dd>{poundsText(invoice.creditedPence)}</dd></div>
              <div><dt>{text.paid}</dt><dd>{poundsText(invoice.paidPence)}</dd></div>
              <div className={styles.totalsStrong}><dt>{text.owed}</dt><dd>{poundsText(invoice.outstandingPence)}</dd></div>
            </>
          )}
        </dl>
        {!credit && invoice.status === "issued" && (
          <p className={styles.hintLine}>
            {text.howPaid}{" "}
            <Link href={withLocale(`/business/${businessId}/bank`, "", locale)}>{text.howPaidLink}</Link>
          </p>
        )}
        {invoice.writtenOffOn && (
          <Notice tone="warning">
            {fill(text.writtenOffNote, { date: dateText(invoice.writtenOffOn, locale), net: poundsText(invoice.badDebtNetPence), gst: poundsText(invoice.reliefAcceptedOn ? 0 : invoice.badDebtGstPence) })}
            {invoice.reliefAcceptedOn && <> {fill(text.reliefDoneNote, { date: dateText(invoice.reliefAcceptedOn, locale) })}</>}
          </Notice>
        )}
      </section>

      {canEdit && (
        <section className={`lh-card ${styles.card}`} aria-labelledby="detail-actions-title">
          <h2 className={styles.title} id="detail-actions-title">{text.actionsTitle}</h2>
          <InvoiceActions key={actionsVersion} copy={copy} locale={locale} businessId={businessId} invoice={invoice} onForbidden={() => setForbidden(true)} onDone={done} />
        </section>
      )}
    </div>
  );
}
