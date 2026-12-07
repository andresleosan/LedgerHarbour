import type { SupportedLocale } from "../../i18n/config";
import { formatPence } from "../accounting/money";
import type { StatementQuestion } from "./questions";
import { t } from "./text";

/**
 * "What was this £240.00 to GARAGE LTD for?": a sentence, never a form field. Kept apart from `questions.ts`
 * so the pages that run in the browser import it without pulling in the bank's services.
 */
export function questionSentence(question: Pick<StatementQuestion, "direction" | "amountPence" | "narrative">, locale: SupportedLocale): string {
  const amount = `£${formatPence(question.amountPence)}`;
  if (question.narrative === "") return t(locale, question.direction === "out" ? "question.outUnnamed" : "question.inUnnamed", { amount });
  return t(locale, question.direction === "out" ? "question.out" : "question.in", { amount, who: question.narrative });
}
