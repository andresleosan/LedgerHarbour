"use client";

import { Button } from "@/ui/primitives";

import styles from "./capture.module.css";

export interface CheckAnswerRow {
  /** Stable key, also used to bring focus back to this row after a change. */
  key: string;
  label: string;
  /** "" shows the "not given" words. */
  value: string;
  missingText: string;
  changeText: string;
  /** "Change the total", for screen readers: the visible text is only "Change". */
  changeLabel: string;
  onChange?(): void;
}

export interface CheckAnswersProps {
  groups: { title: string; rows: CheckAnswerRow[] }[];
}

/**
 * "Check your answers" (GOV.UK): label and answer pairs in groups, each with "Change"; an empty optional answer reads
 * "Not given". Changing one answer opens only that question and comes back here, focus on the same row.
 */
export function CheckAnswers({ groups }: CheckAnswersProps) {
  return (
    <div className={styles.check}>
      {groups.filter((group) => group.rows.length > 0).map((group) => (
        <section key={group.title} className={styles.checkGroup} aria-labelledby={`check-${group.title.replace(/\W+/g, "-")}`}>
          <h2 className={styles.checkGroupTitle} id={`check-${group.title.replace(/\W+/g, "-")}`}>{group.title}</h2>
          <dl className={styles.checkList}>
            {group.rows.map((row) => (
              <div className={styles.checkRow} key={row.key} data-check-row={row.key}>
                <dt className={styles.checkKey}>{row.label}</dt>
                <dd className={`${styles.checkValue} ${row.value.trim() === "" ? styles.checkValueMissing : ""}`}>{row.value.trim() === "" ? row.missingText : row.value}</dd>
                {row.onChange ? (
                  <dd className={styles.checkAction}>
                    <Button variant="quiet" onClick={row.onChange}>
                      {row.changeText}<span className="sr-only"> {row.changeLabel}</span>
                    </Button>
                  </dd>
                ) : null}
              </div>
            ))}
          </dl>
        </section>
      ))}
    </div>
  );
}
