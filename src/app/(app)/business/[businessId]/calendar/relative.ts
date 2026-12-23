import type { SupportedLocale } from "@/i18n/config";

const DAY_MS = 86_400_000;
const INTL_LOCALE: Record<SupportedLocale, string> = { en: "en-GB", es: "es-ES" };

/** How far a day is from today, in words: "en 24 días", "hace 3 meses", "hoy". Both are YYYY-MM-DD. */
export function relativeDay(day: string, today: string, locale: SupportedLocale): string {
  const days = Math.round((Date.parse(`${day.slice(0, 10)}T00:00:00Z`) - Date.parse(`${today.slice(0, 10)}T00:00:00Z`)) / DAY_MS);
  const format = new Intl.RelativeTimeFormat(INTL_LOCALE[locale], { numeric: Math.abs(days) <= 1 ? "auto" : "always" });
  const text = Math.abs(days) < 45 ? format.format(days, "day") : Math.abs(days) < 700 ? format.format(Math.round(days / 30.44), "month") : format.format(Math.round(days / 365.25), "year");
  return text.replace(/^dentro de /, "en ");
}
