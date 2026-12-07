import type { SupportedLocale } from "../../../i18n/config";
import { Button, ButtonLink } from "../../../ui/primitives/Button";
import { Notice } from "../../../ui/primitives/Notice";
import type { QuestionAnswer, StatementQuestion } from "../questions";
import { questionSentence } from "../sentence";
import { t } from "../text";
import { localeHref, longDate } from "./format";
import styles from "./home.module.css";

export interface QuestionCardProps {
  question: StatementQuestion;
  locale: SupportedLocale;
  businessId: string;
  busy: boolean;
  /** Why the last answer for this line was not saved, shown directly above the answers. */
  error?: string | null;
  onAnswer(question: StatementQuestion, answer: QuestionAnswer): void;
}

/** EXP-2: one bank line as a question in plain words, with the likely answers as buttons. */
export function QuestionCard({ question, locale, businessId, busy, error, onAnswer }: QuestionCardProps) {
  const sentence = questionSentence(question, locale);
  return (
    <li className="lh-inset" data-testid="statement-question" data-movement={question.movementId}>
      <div className={styles.stack}>
        <p className={styles.questionSentence}>{sentence}</p>
        <p className={styles.muted}>{t(locale, "inbox.on", { date: longDate(question.date, locale) })}</p>
        {error ? <Notice tone="error">{error}</Notice> : null}
        <div className={styles.answers} role="group" aria-label={sentence}>
          {question.answers.map((answer) => (
            <Button key={answer.kind === "heading" ? answer.headingId : `${answer.source}:${answer.itemId}`} variant="secondary" disabled={busy} onClick={() => onAnswer(question, answer)}>{answer.label}</Button>
          ))}
          <ButtonLink variant="quiet" href={localeHref(`/business/${businessId}/movements`, locale)}>{t(locale, "inbox.somethingElse")}</ButtonLink>
        </div>
        {question.answers.length === 0 && <p className={styles.muted}>{t(locale, "inbox.noSuggestion")}</p>}
      </div>
    </li>
  );
}
