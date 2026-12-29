import { messages, type SupportedLocale } from "@/i18n/config";
import { incompleteText, type IncompleteText } from "@/modules/experience/ui/incomplete-text";
import type { GstBlocker } from "@/modules/gst/checks";

import type { BooksGap } from "../reports/useBooksGap";

export interface GstPending {
  key: GstBlocker["key"];
  /** Every blocker this one step settles, the shown one first. */
  blockers: GstBlocker[];
}

/** The things left to do before the return: blockers settled on the same screen (lines with no category) are one thing, not two. `apart`: the money with no category is not settled there. */
export function pendingSteps(blockers: readonly GstBlocker[], apart = false): GstPending[] {
  const steps: GstPending[] = [];
  const place = (key: GstBlocker["key"]) => (key === "tray_not_empty" && !apart ? "uncoded_lines" : key);
  for (const blocker of blockers) {
    const same = steps.find((step) => place(step.key) === place(blocker.key));
    if (same) same.blockers.push(blocker);
    else steps.push({ key: blocker.key, blockers: [blocker] });
  }
  return steps;
}

/**
 * Money of the period outside every category when no bank line waits for one: why, and the page that settles it.
 * «To review» would be empty. What neither the workbook nor the app explains (a GST correction, for one) is seen and moved in Books.
 */
export function unsortedText({ status, gap }: BooksGap, locale: SupportedLocale): IncompleteText {
  if (gap?.fix) return incompleteText(gap, locale);
  const { blockers, unsortedHint } = messages[locale].gst.review;
  return status === "loading" ? { text: blockers.uncoded_lines } : { text: blockers.uncoded_lines, note: unsortedHint, path: "/ledger" };
}
