"use client";

import Link from "next/link";

import { DataTable, EmptyState, ErrorState, LoadingState } from "@/ui/primitives";

import compact from "../calendar/compact.module.css";
import { dateText, fill, invoiceNumber, poundsText } from "./money-format";
import type { InvoiceView, SalesCopy } from "./sales-api";
import styles from "./sales.module.css";

type Props = {
  copy: SalesCopy;
  locale: string;
  businessId: string;
  invoices: InvoiceView[];
  loaded: boolean;
  loadFailed: boolean;
  onRetry: () => void;
  hrefFor: (path: string) => string;
};

export function WrittenOffSection({ copy, locale, businessId, invoices, loaded, loadFailed, onRetry, hrefFor }: Props) {
  const text = copy.writtenOff;
  const written = invoices.filter((invoice) => invoice.writtenOffOn).sort((a, b) => (b.writtenOffOn ?? "").localeCompare(a.writtenOffOn ?? ""));
  const relief = (invoice: InvoiceView) => (invoice.reliefAcceptedOn ? fill(text.reliefDone, { date: dateText(invoice.reliefAcceptedOn, locale) }) : invoice.badDebtGstPence === 0 ? text.reliefNone : text.reliefPending);

  let list;
  if (loadFailed && !loaded) list = <ErrorState title={copy.loadError} body={copy.loadErrorBody} retry={{ label: copy.retry, onClick: onRetry }} />;
  else if (!loaded) list = <LoadingState label={copy.loading} />;
  else {
    list = (
      <div className={compact.table}>
        <DataTable
          caption={text.tableCaption}
          captionHidden
          rows={written}
          rowKey={(invoice) => invoice.id}
          empty={<EmptyState title={text.emptyTitle} body={text.empty} />}
          columns={[
            {
              key: "number", header: text.columns.customer, primary: true,
              cell: (invoice) => (
                <Link className={styles.rowLink} href={hrefFor(`/business/${businessId}/sales/invoices/${invoice.id}`)}>
                  <span className="sr-only">{text.open} {invoiceNumber(invoice)}: </span>
                  <span>{invoice.customerName}</span>
                  <span className={styles.subtle}>{invoiceNumber(invoice)}</span>
                </Link>
              ),
            },
            { key: "writtenOffOn", header: text.columns.writtenOffOn, nowrap: true, cell: (invoice) => dateText(invoice.writtenOffOn!, locale) },
            { key: "lost", header: text.columns.lost, align: "end", cell: (invoice) => poundsText(invoice.badDebtNetPence) },
            { key: "gst", header: text.columns.gst, align: "end", cell: (invoice) => poundsText(invoice.reliefAcceptedOn ? 0 : invoice.badDebtGstPence) },
            { key: "relief", header: text.columns.relief, cell: relief },
          ]}
        />
      </div>
    );
  }

  return (
    <section className={compact.stack} aria-labelledby="written-off-title">
      <h2 className="sr-only" id="written-off-title">{text.title}</h2>
      {written.length > 0 ? <p className={compact.muted}>{text.intro}</p> : null}
      {list}
    </section>
  );
}
