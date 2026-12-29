import { messages, type SupportedLocale } from "@/i18n/config";
import { formatDate } from "@/ui/format";

export interface DueText { text: string; late: boolean }

/** "Due 15 Sep", "Due today" or "Overdue since 15 Sep 2025". Both days are YYYY-MM-DD; the year only shows when it is not today's. */
export function dueText(day: string, today: string, locale: SupportedLocale): DueText {
  const copy = messages[locale].ui.due;
  if (day === today) return { text: copy.today, late: false };
  const late = day < today;
  const full = formatDate(day, locale);
  const date = day.slice(0, 4) === today.slice(0, 4) ? full.replace(/ \d{4}$/, "") : full;
  return { text: (late ? copy.late : copy.on).replace("{date}", date), late };
}
