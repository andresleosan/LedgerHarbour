"use client";

import Link from "next/link";
import { use, useEffect, useState } from "react";

import { messages } from "@/i18n/config";
import { useUrlLocale } from "@/ui/useUrlLocale";

import { dateText, fill, invoiceNumber, poundsText } from "../../money-format";
import { callApi, errorText, type InvoiceView } from "../../sales-api";
import styles from "../../sales.module.css";
import { statusOf } from "../../invoice-status";
import { InvoiceActions } from "./InvoiceActions";

export default function InvoiceDetailPage({ params }: { params: Promise<{ businessId: string; invoiceId: string }> }) {
  const { businessId, invoiceId } = use(params);
  const { locale, hrefFor } = useUrlLocale();
  const copy = messages[locale].sales;
  const text = copy.detail;
  const api = `/api/businesses/${businessId}/sales/invoices`;
  const [invoice, setInvoice] = useState<InvoiceView | null>(null);
  const [original, setOriginal] = useState<InvoiceView | null>(null);
  const [loadError, setLoadError] = useState("");
  const [readOnly, setReadOnly] = useState(false);
  const [message, setMessage] = useState("");

  const load = async () => {
    const result = await callApi<InvoiceView>(`${api}/${encodeURIComponent(invoiceId)}`);
    if (!result.ok) { setLoadError(result.code === "INVOICE_NOT_FOUND" ? text.notFound : errorText(result.code, copy)); return; }
    setInvoice(result.data);
    setLoadError("");
    if (result.data.kind === "credit_note" && result.data.creditForId) {
      const parent = await callApi<InvoiceView>(`${api}/${encodeURIComponent(result.data.creditForId)}`);
      setOriginal(parent.ok ? parent.data : null);
    }
  };

  useEffect(() => { void load(); }, [businessId, invoiceId]);

  const done = async (doneMessage: string) => {
    setMessage(doneMessage);
    await load();
  };

  const number = invoice ? invoiceNumber(invoice) : "";
  const credit = invoice?.kind === "credit_note";
  const sign = credit ? -1 : 1;
  const state = invoice ? statusOf(invoice, copy) : null;

  return (
    <main className="operational-page settings-page">
      <div className="page-shell invoice-shell money-shell">
        <Link className="page-back" href={hrefFor(`/business/${businessId}/sales`)}>{copy.brand} / {text.back}</Link>
        {loadError && <section className="page-card"><p className="page-error" role="alert">{loadError}</p></section>}
        {!invoice && !loadError && <section className="page-card"><p className="page-empty" role="status">{text.loading}</p></section>}
        {invoice && state && (
          <>
            <section className="page-card" aria-labelledby="detail-title">
              <p className="page-eyebrow">{text.eyebrow}</p>
              <h1 className="page-title" id="detail-title">{fill(credit ? copy.common.creditNoteNumber : copy.common.invoiceNumber, { number })}</h1>
              <p><span className={`${styles.pill} ${state.tone}`}>{state.label}</span></p>
              {credit && invoice.creditForId && (
                <p className="page-description">
                  {original ? <>{fill(text.creditFor, { number: invoiceNumber(original) })} <Link className="money-link" href={hrefFor(`/business/${businessId}/sales/invoices/${original.id}`)}>{copy.common.view}<span className="sr-only"> {invoiceNumber(original)}</span></Link></> : null}
                </p>
              )}
              <dl className={styles.detailGrid}>
                <div><dt>{text.customer}</dt><dd>{invoice.customerName}</dd></div>
                <div><dt>{text.issueDate}</dt><dd>{dateText(invoice.issueDate, locale)}</dd></div>
                {!credit && <div><dt>{text.dueDate}</dt><dd>{invoice.dueDate ? dateText(invoice.dueDate, locale) : copy.common.none}</dd></div>}
                {invoice.reference && <div><dt>{text.reference}</dt><dd>{invoice.reference}</dd></div>}
                {invoice.notes && <div><dt>{text.notes}</dt><dd>{invoice.notes}</dd></div>}
              </dl>
              <div className="page-actions">
                <a className={`tertiary-button ${styles.anchorButton}`} href={`${api}/${invoice.id}/pdf`} target="_blank" rel="noopener">{text.openPdf}<span className="sr-only"> ({copy.common.opensNewTab})</span></a>
              </div>
            </section>

            <section className="page-card" aria-labelledby="detail-lines-title">
              <h2 id="detail-lines-title">{text.linesTitle}</h2>
              <div className={styles.tableWrap} role="region" aria-label={text.linesCaption} tabIndex={0}>
                <table className={styles.table}>
                  <caption>{text.linesCaption}</caption>
                  <thead>
                    <tr>
                      <th scope="col">{text.columns.description}</th>
                      <th scope="col" className={styles.numeric}>{text.columns.net}</th>
                      <th scope="col" className={styles.numeric}>{text.columns.gst}</th>
                      <th scope="col" className={styles.numeric}>{text.columns.total}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {invoice.lines.map((line) => (
                      <tr key={line.lineNo}>
                        <td>{line.description}</td>
                        <td className={styles.numeric}>{poundsText(sign * line.netPence)}</td>
                        <td className={styles.numeric}>{poundsText(sign * line.gstPence)}</td>
                        <td className={styles.numeric}>{poundsText(sign * (line.netPence + line.gstPence))}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <h3>{text.totalsTitle}</h3>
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
              {invoice.writtenOffOn && (
                <p className={styles.note}>
                  {fill(text.writtenOffNote, { date: dateText(invoice.writtenOffOn, locale), net: poundsText(invoice.badDebtNetPence), gst: poundsText(invoice.reliefAcceptedOn ? 0 : invoice.badDebtGstPence) })}
                  {invoice.reliefAcceptedOn && <> {fill(text.reliefDoneNote, { date: dateText(invoice.reliefAcceptedOn, locale) })}</>}
                </p>
              )}
            </section>

            {!readOnly && (
              <section className="page-card" aria-labelledby="detail-actions-title">
                <h2 id="detail-actions-title">{text.actionsTitle}</h2>
                <InvoiceActions copy={copy} businessId={businessId} invoice={invoice} onForbidden={() => setReadOnly(true)} onDone={done} />
                <p className="page-feedback" role="status" aria-live="polite">{message}</p>
              </section>
            )}
            {readOnly && <section className="page-card"><p className="page-empty" role="status">{copy.readOnly}</p></section>}
          </>
        )}
      </div>
    </main>
  );
}
