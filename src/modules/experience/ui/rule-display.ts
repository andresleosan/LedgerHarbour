import { messages, type SupportedLocale } from "../../../i18n/config";
import { formatMoney } from "../../../ui/format";
import { labelFrom } from "../../../ui/labels/human-label";

const INTL_LOCALE: Record<SupportedLocale, string> = { en: "en-GB", es: "es-ES" };

export function ruleTitle(ruleKey: string, locale: SupportedLocale): string {
  const explain = messages[locale].experience.explain;
  return labelFrom(explain.ruleNames as Record<string, string>, ruleKey.replace(/\./g, "_"), explain.ruleFallback);
}

function dayAndMonth(month: number, day: number, locale: SupportedLocale): string {
  return new Intl.DateTimeFormat(INTL_LOCALE[locale], { day: "numeric", month: "short", timeZone: "UTC" }).format(new Date(Date.UTC(2026, month - 1, day))).replace(/\./g, "").replace(/\s+/g, " ");
}

/** The rules whose value is a phrase in the official tables: each has its own words in both languages. */
const PHRASES: Record<string, keyof typeof messages.en.experience.explain.phrases> = {
  "last day of the month after the period; 30 days after the period end when it does not end at a month end": "returnDue",
  "11-30 in the year; 05-31 after; balance 11-30 after": "paymentDates",
};

/** A rule value as an owner reads it: a ratio as a percentage, pounds as money, a count as days, MM-DD as day and month. */
export function ruleValue(value: string, locale: SupportedLocale): string {
  const explain = messages[locale].experience.explain;
  if (PHRASES[value]) return explain.phrases[PHRASES[value]];
  const ratio = /^(\d+)\/(\d+)$/.exec(value);
  if (ratio) return `${Math.round((Number(ratio[1]) * 1000) / Number(ratio[2])) / 10}%`;
  if (/^\d+\.\d{2}$/.test(value)) return formatMoney(Math.round(Number(value) * 100));
  if (/^\d+$/.test(value)) return Number(value) === 1 ? explain.day : explain.days.replace("{count}", value);
  return value.replace(/\b(\d{2})-(\d{2})\b/g, (whole, month: string, day: string) => (Number(month) >= 1 && Number(month) <= 12 && Number(day) >= 1 && Number(day) <= 31 ? dayAndMonth(Number(month), Number(day), locale) : whole));
}
