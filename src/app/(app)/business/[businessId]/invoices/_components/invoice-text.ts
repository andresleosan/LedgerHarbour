import type { SupportedLocale } from "@/i18n/config";
import { formatDate, formatMoney } from "@/ui/format";

import { inForeignCurrency } from "../[invoiceId]/capture-shared";
import { ISO_DAY, penceOf } from "../[invoiceId]/review-shared";

/** The total as money when the invoice is in pounds and the number is clean, otherwise as it was read; below zero on a credit note, which is money back. */
export function totalText(invoice: { total: string | null; currencyReference: string | null; kind?: string; warnings?: readonly { code: string }[] }): string {
  const read = invoice.total?.trim() ?? "";
  if (!read) return "";
  const total = invoice.kind === "credit_note" && !read.startsWith("-") ? `-${read}` : read;
  const currency = invoice.currencyReference?.trim() ?? "";
  if (!currency && inForeignCurrency(invoice.warnings)) return total;
  const pence = penceOf(total.replace(/,/g, ""));
  if (pence !== null && ["", "GBP", "£"].includes(currency.toUpperCase())) return formatMoney(pence);
  return currency ? `${total} ${currency}` : total;
}

/** A receipt was paid when it was given: approved with no answer it is no debt, it only lacks how it was paid. */
export const lacksPayment = (invoice: { reviewState: string; paymentStatus?: string | null; voidedAt?: string | null; readerPaper?: { kind?: string } | null }): boolean =>
  invoice.reviewState === "approved" && !invoice.voidedAt && invoice.paymentStatus === "unpaid" && invoice.readerPaper?.kind === "receipt";

/** An approved credit note nobody has refunded yet: the supplier owes it to the owner. */
export const inYourFavour = (invoice: { reviewState: string; paymentStatus?: string | null; voidedAt?: string | null; kind?: string }): boolean =>
  invoice.reviewState === "approved" && !invoice.voidedAt && invoice.paymentStatus === "unpaid" && invoice.kind === "credit_note";

export const dateText = (date: string | null, locale: SupportedLocale) => (date ? (ISO_DAY.test(date) ? formatDate(date, locale) : date) : "");
