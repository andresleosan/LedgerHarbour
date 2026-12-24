"use client";

import type { SupportedLocale } from "@/i18n/config";
import type { ReviewQueue } from "@/modules/bank/review";
import { formatDate } from "@/ui/format";
import { Button, Notice } from "@/ui/primitives";

import { fill } from "../movements-shared";
import { SignedAmount, signedText } from "../SignedAmount";
import styles from "./pending-lines.module.css";
import type { ReviewCopy } from "./pending-lines-shared";

/** What went in without the owner, by a rule or by the reader, each with its way back. */
export function PlacedLines({ queue, copy, locale, canEdit, busy, error, amounts, onUndo }: {
  queue: ReviewQueue; copy: ReviewCopy; locale: SupportedLocale; canEdit: boolean; busy: boolean; error: string | null;
  /** The words for money in and out. */
  amounts: Parameters<typeof signedText>[1]; onUndo: (id: string) => void;
}) {
  const placed = [
    ...queue.byRule.map((line) => ({ ...line, reader: false, how: fill(copy.byRule, { text: line.ruleText, heading: line.headingName }) })),
    ...(queue.byReader ?? []).map((line) => ({ ...line, reader: true, how: fill(copy.byReader, { heading: line.headingName }) })),
  ].sort((left, right) => right.date.localeCompare(left.date) || left.movementId.localeCompare(right.movementId));
  if (placed.length === 0) return null;
  return (
    <section className="lh-card" aria-label={copy.placedTitle} data-testid="review-placed">
      <details className={`lh-disclosure ${styles.plain}`}>
        <summary>{fill(copy.placedCount, { count: placed.length })}</summary>
        <p className={styles.muted}>{copy.placedHint}</p>
        {error && <Notice tone="error">{error}</Notice>}
        <ul className={styles.placed}>
          {placed.map((line) => {
            const title = line.narrative || copy.noDescription;
            return (
              <li key={line.movementId} data-automatic={line.reader ? "true" : undefined}>
                <div className={styles.main}>
                  <span className={styles.name}>{title}</span>
                  <p className={styles.meta}>{formatDate(line.date, locale)} · {line.how}</p>
                </div>
                <span className={styles.amount}><SignedAmount pence={line.amountPence} copy={amounts} /></span>
                {canEdit && <Button variant="quiet" disabled={busy} onClick={() => onUndo(line.movementId)}>{copy.undo}<span className="sr-only"> {title}, {signedText(line.amountPence, amounts)}</span></Button>}
              </li>
            );
          })}
        </ul>
      </details>
    </section>
  );
}
