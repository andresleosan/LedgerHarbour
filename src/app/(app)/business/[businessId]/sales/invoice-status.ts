import type { BadgeProps } from "@/ui/primitives";

import type { InvoiceView, SalesCopy } from "./sales-api";

/** Whether money is still owed after the day it was due. */
export const isLate = (invoice: Pick<InvoiceView, "outstandingPence" | "dueDate">, today: string) => invoice.outstandingPence > 0 && invoice.dueDate !== null && invoice.dueDate < today;

/** Who owes first: what is late from the oldest due date, then what is still owed (with no date, at the end), then the rest from the newest. */
export function byOwed(today: string) {
  const rank = (invoice: InvoiceView) => (isLate(invoice, today) ? 0 : invoice.outstandingPence > 0 ? 1 : 2);
  return (a: InvoiceView, b: InvoiceView): number =>
    rank(a) - rank(b)
    || (rank(a) < 2 ? (a.dueDate ?? "9999").localeCompare(b.dueDate ?? "9999") : 0)
    || b.issueDate.localeCompare(a.issueDate) || b.serialNumber - a.serialNumber;
}

/** The state an owner reads on an invoice. `today` is a YYYY-MM-DD date: an invoice past its due date with money still owed is Overdue. */
export function statusOf(invoice: InvoiceView, copy: SalesCopy, today: string): { label: string; tone: BadgeProps["tone"] } {
  if (invoice.status === "void") return { label: copy.status.void, tone: "neutral" };
  if (invoice.writtenOffOn) return { label: copy.status.writtenOff, tone: "neutral" };
  if (invoice.kind === "credit_note") return { label: copy.status.issued, tone: "neutral" };
  if (invoice.status === "issued" && invoice.outstandingPence > 0 && invoice.dueDate && invoice.dueDate < today) return { label: copy.status.overdue, tone: "negative" };
  return { label: copy.status[invoice.paymentStatus], tone: invoice.paymentStatus === "paid" ? "positive" : "warning" };
}
