"use client";

import Link from "next/link";

import { dateText, fill, invoiceNumber, poundsText } from "./money-format";
import type { InvoiceView, SalesCopy } from "./sales-api";
import styles from "./sales.module.css";

type Props = { copy: SalesCopy; locale: string; businessId: string; invoices: InvoiceView[]; hrefFor: (path: string) => string };

export function WrittenOffSection({ copy, locale, businessId, invoices, hrefFor }: Props) {
  const text = copy.writtenOff;
  const written = invoices.filter((invoice) => invoice.writtenOffOn).sort((a, b) => (b.writtenOffOn ?? "").localeCompare(a.writtenOffOn ?? ""));
  const relief = (invoice: InvoiceView) => (invoice.reliefAcceptedOn ? fill(text.reliefDone, { date: dateText(invoice.reliefAcceptedOn, locale) }) : invoice.badDebtGstPence === 0 ? text.reliefNone : text.reliefPending);

  return (
    <section className="page-card" aria-labelledby="written-off-title">
      <h2 id="written-off-title">{text.title}</h2>
      <p className="money-hint">{text.intro}</p>
      {written.length === 0 ? (
        <p className="page-empty">{text.empty}</p>
      ) : (
        <div className={styles.tableWrap} role="region" aria-label={text.tableCaption} tabIndex={0}>
          <table className={styles.table}>
            <caption>{text.tableCaption}</caption>
            <thead>
              <tr>
                <th scope="col">{text.columns.number}</th>
                <th scope="col">{text.columns.customer}</th>
                <th scope="col">{text.columns.writtenOffOn}</th>
                <th scope="col" className={styles.numeric}>{text.columns.lost}</th>
                <th scope="col" className={styles.numeric}>{text.columns.gst}</th>
                <th scope="col">{text.columns.relief}</th>
                <th scope="col">{text.columns.actions}</th>
              </tr>
            </thead>
            <tbody>
              {written.map((invoice) => (
                <tr key={invoice.id}>
                  <th scope="row" className={styles.nowrap}>{invoiceNumber(invoice)}</th>
                  <td>{invoice.customerName}</td>
                  <td className={styles.nowrap}>{dateText(invoice.writtenOffOn!, locale)}</td>
                  <td className={styles.numeric}>{poundsText(invoice.badDebtNetPence)}</td>
                  <td className={styles.numeric}>{invoice.reliefAcceptedOn ? poundsText(0) : poundsText(invoice.badDebtGstPence)}</td>
                  <td>{relief(invoice)}</td>
                  <td>
                    <div className={styles.rowActions}>
                      <Link className={styles.linkText} href={hrefFor(`/business/${businessId}/sales/invoices/${invoice.id}`)}>{text.open}<span className="sr-only"> {invoiceNumber(invoice)}</span></Link>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
