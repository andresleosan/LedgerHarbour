import { formatPence } from "@/modules/accounting/money";
import type { SupportedLocale } from "@/i18n/config";
import { formatDate, formatMoney } from "@/ui/format";

import { ISO_DAY, penceOf, type CodingLine, type Copy, type Invoice, type Kind } from "./review-shared";
import styles from "./review.module.css";

/** An invoice nobody can write on (approved, voided or discarded), in a few lines: only what it has, and nothing greyed out. Its supplier is the title of the page. */
export function InvoiceSummary({ copy, locale, invoice, kind, coding, categoryName }: {
  copy: Copy; locale: SupportedLocale; invoice: Invoice; kind: Kind; coding: CodingLine[]; categoryName(headingId: string): string;
}) {
  const inPounds = ["", "GBP"].includes((invoice.currencyReference ?? "").trim().toUpperCase());
  const amount = (text: string | null) => {
    const pence = penceOf(text);
    return pence === null ? text ?? "" : inPounds ? formatMoney(pence) : `${formatPence(pence)} ${invoice.currencyReference}`;
  };
  const day = (text: string | null) => (text && ISO_DAY.test(text) ? formatDate(text, locale) : text ?? "");
  const categories = coding.map((line) => `${categoryName(line.headingId)}${coding.length > 1 ? ` ${formatMoney(penceOf(line.amount) ?? 0)}` : ""}`).join(", ");
  const rows: [string, string][] = [
    [copy.kindLabel, kind === "credit_note" ? copy.kindCreditNote : ""], [copy.invoiceNumber, invoice.invoiceNumber ?? ""], [copy.invoiceDate, day(invoice.invoiceDate)],
    [copy.dueDate, invoice.paymentStatus === "unpaid" ? day(invoice.dueDate) : ""], [copy.taxAmount, penceOf(invoice.taxAmount) === 0 ? "" : amount(invoice.taxAmount)], [copy.total, amount(invoice.total)],
    [copy.code, categories], [copy.notes, invoice.notes ?? ""],
  ];
  return (
    <dl className={styles.summary} data-testid="invoice-summary">
      {rows.filter(([, value]) => value.trim() !== "").map(([label, value]) => (
        <div className={styles.summaryRow} key={label}><dt>{label}</dt><dd>{value}</dd></div>
      ))}
    </dl>
  );
}
