import type { SupportedLocale } from "../../../i18n/config";
import { formatPence } from "../../accounting/money";

/** `£240.00` in both languages: amounts keep the decimal point the rest of the app prints. */
export const pounds = (pence: number): string => `£${formatPence(pence)}`;

export function longDate(isoDate: string, locale: SupportedLocale): string {
  return new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeZone: "UTC" }).format(new Date(`${isoDate.slice(0, 10)}T00:00:00Z`));
}

export function dateTime(iso: string, locale: SupportedLocale): string {
  return new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeStyle: "short", timeZone: "UTC" }).format(new Date(iso));
}

/** Adds `locale` to an in-app address that may already carry a query. */
export function localeHref(href: string, locale: SupportedLocale): string {
  return `${href}${href.includes("?") ? "&" : "?"}locale=${locale}`;
}
