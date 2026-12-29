import type { SupportedLocale } from "../../../i18n/config";
import type { ProfitGap } from "../../ledger/profit-gap";
import { t } from "../text";

/** `path` is inside the business; without it there is nothing the reader can open to put it right. */
export interface IncompleteText { text: string; note?: string; path?: string }

/** Why some figures are short, in the one wording every page uses. `null`: something is missing and the cause is not known. */
export function incompleteText(gap: Pick<ProfitGap, "fix" | "count"> | null, locale: SupportedLocale): IncompleteText {
  if (!gap) return { text: t(locale, "incomplete.unknown") };
  if (gap.fix === "books_behind") return { text: t(locale, "incomplete.books") };
  if (gap.fix === "link_headings") {
    return { text: t(locale, gap.count === 1 ? "incomplete.linkOne" : "incomplete.link", { count: gap.count ?? 0 }), note: t(locale, "incomplete.linkNote"), path: "/settings/chart" };
  }
  return { text: t(locale, "incomplete.sort"), path: "/movements/review" };
}
