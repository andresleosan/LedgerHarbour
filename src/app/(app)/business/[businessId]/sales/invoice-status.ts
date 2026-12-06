import type { InvoiceView, SalesCopy } from "./sales-api";
import styles from "./sales.module.css";

export function statusOf(invoice: InvoiceView, copy: SalesCopy): { label: string; tone: string } {
  if (invoice.status === "void") return { label: copy.status.void, tone: styles.pillGone };
  if (invoice.writtenOffOn) return { label: copy.status.writtenOff, tone: styles.pillGone };
  if (invoice.kind === "credit_note") return { label: copy.status.issued, tone: "" };
  const tone = invoice.paymentStatus === "paid" ? styles.pillPaid : styles.pillOpen;
  return { label: copy.status[invoice.paymentStatus], tone };
}
