"use client";

import { ButtonLink, DataTable, EmptyState, ErrorState, LoadingState } from "@/ui/primitives";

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
      <div className={styles.tableBox}>
        <DataTable
          caption={text.tableCaption}
          captionHidden
          actionsHeader={text.columns.actions}
          rows={written}
          rowKey={(invoice) => invoice.id}
          empty={<EmptyState title={text.emptyTitle} body={text.empty} />}
          columns={[
            { key: "number", header: text.columns.number, primary: true, cell: (invoice) => invoiceNumber(invoice) },
            { key: "customer", header: text.columns.customer, cell: (invoice) => invoice.customerName },
            { key: "writtenOffOn", header: text.columns.writtenOffOn, cell: (invoice) => dateText(invoice.writtenOffOn!, locale) },
            { key: "lost", header: text.columns.lost, align: "end", cell: (invoice) => poundsText(invoice.badDebtNetPence) },
            { key: "gst", header: text.columns.gst, align: "end", cell: (invoice) => poundsText(invoice.reliefAcceptedOn ? 0 : invoice.badDebtGstPence) },
            { key: "relief", header: text.columns.relief, cell: relief },
          ]}
          actions={(invoice) => (
            <div className="lh-row-actions">
              <ButtonLink variant="secondary" href={hrefFor(`/business/${businessId}/sales/invoices/${invoice.id}`)}>{text.open}<span className="sr-only"> {invoiceNumber(invoice)}</span></ButtonLink>
            </div>
          )}
        />
      </div>
    );
  }

  return (
    <section className={`lh-card ${styles.card}`} aria-labelledby="written-off-title">
      <h2 className={styles.title} id="written-off-title">{text.title}</h2>
      <p className={styles.intro}>{text.intro}</p>
      {list}
    </section>
  );
}
