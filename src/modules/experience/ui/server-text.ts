import type { SupportedLocale } from "../../../i18n/config";
import { formatDate, formatMoney, formatMonth } from "../../../ui/format";
import type { InboxItem } from "../../registry/contract";

const ISO_DATE = /\b\d{4}-\d{2}-\d{2}\b/g;
// A month key such as 2026-11, but not inside a code (REF-2026-11, A2026-11) or a date.
const MONTH_KEY = /(?<![\w-])\d{4}-(0[1-9]|1[0-2])(?![\w-])/g;
// Pounds written without the comma for thousands.
const PLAIN_POUNDS = /£(\d{4,})\.(\d{2})(?!\d)/g;

function isRealDate(text: string): boolean {
  const [year, month, day] = text.split("-").map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
}

/** Replaces every YYYY-MM-DD inside a sentence built on the server with formatDate(), every YYYY-MM with formatMonth() and pounds with formatMoney(). Nothing else is changed. */
export function humanizeServerText(text: string, locale: SupportedLocale): string {
  return text
    .replace(ISO_DATE, (match) => (isRealDate(match) ? formatDate(match, locale) : match))
    .replace(MONTH_KEY, (match) => formatMonth(match, locale))
    .replace(PLAIN_POUNDS, (_match, pounds: string, pence: string) => formatMoney(Number(pounds) * 100 + Number(pence)));
}

/** The sentences of an inbox item in the reader's language. */
export function inboxItemText(item: InboxItem, locale: SupportedLocale): InboxItem["es"] {
  const { title, why, ifSkipped } = locale === "es" ? item.es : item;
  return { title: humanizeServerText(title, locale), why: humanizeServerText(why, locale), ifSkipped: humanizeServerText(ifSkipped, locale) };
}
