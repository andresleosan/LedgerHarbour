import type { SupportedLocale } from "@/i18n/config";
import { formatDate, formatMoney } from "@/ui/format";

import { ISO_DAY, penceOf } from "../[invoiceId]/review-shared";

/** The total as money when the invoice is in pounds and the number is clean, otherwise as it was read. */
export function totalText(invoice: { total: string | null; currencyReference: string | null }): string {
  const total = invoice.total?.trim() ?? "";
  if (!total) return "";
  const currency = invoice.currencyReference?.trim() ?? "";
  const pence = penceOf(total.replace(/,/g, ""));
  if (pence !== null && ["", "GBP", "£"].includes(currency.toUpperCase())) return formatMoney(pence);
  return currency ? `${total} ${currency}` : total;
}

export const dateText = (date: string | null, locale: SupportedLocale) => (date ? (ISO_DAY.test(date) ? formatDate(date, locale) : date) : "");
