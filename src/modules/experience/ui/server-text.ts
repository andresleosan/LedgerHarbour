import type { SupportedLocale } from "../../../i18n/config";
import { formatDate } from "../../../ui/format";

const ISO_DATE = /\b\d{4}-\d{2}-\d{2}\b/g;

function isRealDate(text: string): boolean {
  const [year, month, day] = text.split("-").map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
}

/** Replaces every YYYY-MM-DD inside a sentence built on the server with formatDate(). Nothing else is changed. */
export function humanizeServerText(text: string, locale: SupportedLocale): string {
  return text.replace(ISO_DATE, (match) => (isRealDate(match) ? formatDate(match, locale) : match));
}
