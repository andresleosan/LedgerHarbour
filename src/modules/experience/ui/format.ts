import type { SupportedLocale } from "../../../i18n/config";
import { formatDate, formatDateTime, formatMoney } from "../../../ui/format";

/** `£240.00` and `£1,250.00` in both languages, with the minus before the pound sign. */
export const pounds = (pence: number): string => formatMoney(pence);

export function longDate(isoDate: string, locale: SupportedLocale): string {
  return formatDate(isoDate.slice(0, 10), locale);
}

/** A timestamp in Jersey time (Europe/London). */
export function dateTime(iso: string, locale: SupportedLocale): string {
  return formatDateTime(iso, locale);
}

/** Adds `locale` to an in-app address that may already carry a query. */
export function localeHref(href: string, locale: SupportedLocale): string {
  return `${href}${href.includes("?") ? "&" : "?"}locale=${locale}`;
}

/** For a sentence that begins with a month, which Spanish writes in small letters. */
export const capitalised = (text: string): string => text.charAt(0).toUpperCase() + text.slice(1);
