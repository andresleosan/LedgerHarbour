import { messages, type SupportedLocale } from "../../../i18n/config";
import { formatDate, formatMonth } from "../../../ui/format";
import type { InboxItem } from "../../registry/contract";

const ISO_DATE = /\b\d{4}-\d{2}-\d{2}\b/g;
// A month key such as 2026-11, but not inside a code (REF-2026-11, A2026-11) or a date.
const MONTH_KEY = /(?<![\w-])\d{4}-(0[1-9]|1[0-2])(?![\w-])/g;

function isRealDate(text: string): boolean {
  const [year, month, day] = text.split("-").map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
}

/** Replaces every YYYY-MM-DD inside a sentence built on the server with formatDate(), and every YYYY-MM with formatMonth(). Nothing else is changed. */
export function humanizeServerText(text: string, locale: SupportedLocale): string {
  return text
    .replace(ISO_DATE, (match) => (isRealDate(match) ? formatDate(match, locale) : match))
    .replace(MONTH_KEY, (match) => formatMonth(match, locale));
}

/** The sentences of an inbox item. The server writes them in English; the one that asks to set up the business is translated. */
export function inboxItemText(item: Pick<InboxItem, "kind" | "title" | "why" | "ifSkipped">, locale: SupportedLocale): Pick<InboxItem, "title" | "why" | "ifSkipped"> {
  if (item.kind === "setup") return messages[locale].setup.inbox;
  return { title: humanizeServerText(item.title, locale), why: humanizeServerText(item.why, locale), ifSkipped: humanizeServerText(item.ifSkipped, locale) };
}
