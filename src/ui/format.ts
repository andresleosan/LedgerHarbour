import type { SupportedLocale } from "@/i18n/config";

const INTL_LOCALE: Record<SupportedLocale, string> = { en: "en-GB", es: "es-ES" };

/** Pounds written the same way in both languages: pound sign first, comma thousands, point decimals, minus before the sign. */
export function formatMoney(pence: number): string {
  const absolute = Math.abs(pence);
  const pounds = Math.trunc(absolute / 100).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  const fraction = String(absolute % 100).padStart(2, "0");
  return `${pence < 0 && absolute !== 0 ? "-" : ""}£${pounds}.${fraction}`;
}

const dayFormatters = new Map<string, Intl.DateTimeFormat>();
function dayFormatter(locale: SupportedLocale): Intl.DateTimeFormat {
  let formatter = dayFormatters.get(locale);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat(INTL_LOCALE[locale], { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
    dayFormatters.set(locale, formatter);
  }
  return formatter;
}

function utcDate(isoDate: string): Date {
  const [year, month, day] = isoDate.slice(0, 10).split("-").map(Number);
  return new Date(Date.UTC(year, (month || 1) - 1, day || 1));
}

/** "7 Dec 2026" / "7 dic 2026". A calendar date is formatted in UTC from its YYYY-MM-DD, so no timezone moves it. */
export function formatDate(isoDate: string, locale: SupportedLocale): string {
  return dayFormatter(locale).format(utcDate(isoDate)).replace(/\./g, "").replace(/\s+/g, " ");
}

/** A timestamp in Europe/London (Jersey time). */
export function formatDateTime(iso: string, locale: SupportedLocale): string {
  const formatter = new Intl.DateTimeFormat(INTL_LOCALE[locale], { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", hourCycle: "h23", timeZone: "Europe/London" });
  return formatter.format(new Date(iso)).replace(/\./g, "").replace(/\s+/g, " ");
}

/** "2026-12" -> "December 2026" / "diciembre de 2026". */
export function formatMonth(month: string, locale: SupportedLocale): string {
  const [year, number] = month.split("-").map(Number);
  return new Intl.DateTimeFormat(INTL_LOCALE[locale], { month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(Date.UTC(year, (number || 1) - 1, 1)));
}

export function formatDateRange(from: string, to: string, locale: SupportedLocale): string {
  return `${formatDate(from, locale)} – ${formatDate(to, locale)}`;
}
