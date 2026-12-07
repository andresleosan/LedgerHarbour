import type { SupportedLocale } from "../../../i18n/config";
import type { QuestionAnswer, StatementQuestion } from "../questions";
import { questionSentence } from "../sentence";
import { longDate, localeHref } from "./format";
import { t } from "../text";
import styles from "./experience.module.css";

export interface QuestionCardProps {
  question: StatementQuestion;
  locale: SupportedLocale;
  businessId: string;
  busy: boolean;
  onAnswer(question: StatementQuestion, answer: QuestionAnswer): void;
}

/** EXP-2: one bank line as a question in plain words, with the likely answers as buttons. */
export function QuestionCard({ question, locale, businessId, busy, onAnswer }: QuestionCardProps) {
  const sentence = questionSentence(question, locale);
  return (
    <li className={styles.item} data-testid="statement-question" data-movement={question.movementId}>
      <p className={styles.sentence}>{sentence}</p>
      <p className={styles.muted}>{t(locale, "inbox.on", { date: longDate(question.date, locale) })}</p>
      <div className={styles.answers} role="group" aria-label={sentence}>
        {question.answers.map((answer) => (
          <button key={answer.kind === "heading" ? answer.headingId : `${answer.source}:${answer.itemId}`} type="button" className={`${styles.button} ${styles.buttonPrimary}`} disabled={busy} onClick={() => onAnswer(question, answer)}>{answer.label}</button>
        ))}
        <a className={styles.button} href={localeHref(`/business/${businessId}/movements`, locale)}>{t(locale, "inbox.somethingElse")}</a>
      </div>
      {question.answers.length === 0 && <p className={styles.muted}>{t(locale, "inbox.noSuggestion")}</p>}
    </li>
  );
}
