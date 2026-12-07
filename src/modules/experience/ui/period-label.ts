import { messages, type SupportedLocale } from "../../../i18n/config";
import { formatMonth } from "../../../ui/format";
import { labelFrom } from "../../../ui/labels/human-label";

const INTL_LOCALE: Record<SupportedLocale, string> = { en: "en-GB", es: "es-ES" };
const NO_PERIOD = new Set(["business_name_renewal", "business_licence_renewal"]);

function fill(text: string, values: Record<string, string | number>): string {
  return text.replace(/\{(\w+)\}/g, (whole, key: string) => (key in values ? String(values[key]) : whole));
}

function shortMonth(month: number, locale: SupportedLocale): string {
  return new Intl.DateTimeFormat(INTL_LOCALE[locale], { month: "short", timeZone: "UTC" }).format(new Date(Date.UTC(2026, month - 1, 1))).replace(/\./g, "");
}

/** The period of an obligation in words, or "" when there is nothing to add. Never returns the key. */
export function periodLabel(kind: string, periodKey: string, locale: SupportedLocale): string {
  const copy = messages[locale].profile;
  const words = copy.periodLabels;
  if (NO_PERIOD.has(kind)) return "";
  if (kind === "personal_tax_payment") {
    const match = /^(\d{4})-(\w+)$/.exec(periodKey);
    const word = match ? (copy.periodWords as Record<string, string>)[match[2]] : undefined;
    return match && word ? fill(words.paymentYear, { year: match[1], word }) : match ? match[1] : "";
  }
  if (kind === "manpower_return") {
    const match = /^(\d{4})-(\d+)$/.exec(periodKey);
    if (!match) return "";
    const year = match[1];
    const index = Number(match[2]);
    if (index === 1) return fill(words.manpowerFirst, { year });
    if (index === 2) return fill(words.manpowerSecond, { year });
    return fill(words.manpowerNth, { n: index, year });
  }
  if (/^\d{4}$/.test(periodKey)) return periodKey;
  if (/^\d{4}-(0[1-9]|1[0-2])$/.test(periodKey)) return formatMonth(periodKey, locale);
  const quarter = /^(\d{4})-Q([1-4])$/.exec(periodKey);
  if (quarter) {
    const first = (Number(quarter[2]) - 1) * 3 + 1;
    return fill(words.quarter, { from: shortMonth(first, locale), to: shortMonth(first + 2, locale), year: quarter[1] });
  }
  return "";
}

/** "Class 2 contribution, December 2026": the kind name, a comma, then periodLabel (omitted when ""). */
export function obligationTitle(kind: string, periodKey: string, locale: SupportedLocale): string {
  const copy = messages[locale].profile;
  const name = labelFrom(copy.kinds as Record<string, string>, kind, copy.calendar.kindUnknown);
  const period = periodLabel(kind, periodKey, locale);
  return period ? `${name}, ${period}` : name;
}
