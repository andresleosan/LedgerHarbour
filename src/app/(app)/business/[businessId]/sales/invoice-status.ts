import type { BadgeProps } from "@/ui/primitives";

import type { InvoiceView, SalesCopy } from "./sales-api";

/** The state an owner reads on an invoice. `today` is a YYYY-MM-DD date: an invoice past its due date with money still owed is Overdue. */
export function statusOf(invoice: InvoiceView, copy: SalesCopy, today: string): { label: string; tone: BadgeProps["tone"] } {
  if (invoice.status === "void") return { label: copy.status.void, tone: "neutral" };
  if (invoice.writtenOffOn) return { label: copy.status.writtenOff, tone: "neutral" };
  if (invoice.kind === "credit_note") return { label: copy.status.issued, tone: "neutral" };
  if (invoice.status === "issued" && invoice.outstandingPence > 0 && invoice.dueDate && invoice.dueDate < today) return { label: copy.status.overdue, tone: "negative" };
  return { label: copy.status[invoice.paymentStatus], tone: invoice.paymentStatus === "paid" ? "positive" : "warning" };
}
