"use client";

import type { Ref } from "react";

import type { SupportedLocale, messages } from "@/i18n/config";
import type { AccountHeading, HeadingGroup } from "@/modules/accounting/heading-service";
import { parsePounds } from "@/modules/accounting/money";
import type { TrayMovement } from "@/modules/accounting/statement-import-service";
import { formatDate, formatMoney } from "@/ui/format";
import { Badge, Button, EmptyState, Field, Notice } from "@/ui/primitives";

import { CategorySelect } from "../../_money/CategorySelect";
import styles from "../../_money/money.module.css";
import local from "./import.module.css";
import { fill, type Copy, type RowError } from "./import-shared";

export interface TrayStepProps {
  tray: TrayMovement[];
  shown: TrayMovement[];
  choices: Record<string, string>;
  rowErrors: Record<string, RowError>;
  busy: string | null;
  readOnly: boolean;
  /** Headings already filtered to the ones that can be used. */
  headings: AccountHeading[];
  groupLabels: Record<HeadingGroup, string>;
  locale: SupportedLocale;
  copy: Copy;
  movementCopy: (typeof messages)["en"]["movements"];
  headingRef: Ref<HTMLHeadingElement>;
  listRef: Ref<HTMLUListElement>;
  onChoose: (rowId: string, headingId: string) => void;
  onSave: (row: TrayMovement) => void;
  onDelete: (row: TrayMovement) => void;
  onSaveAll: () => void;
  onShowMore: () => void;
}

/** Step 3: every statement line that still has no category. */
export function TrayStep({ tray, shown, choices, rowErrors, busy, readOnly, headings, groupLabels, locale, copy, movementCopy, headingRef, listRef, onChoose, onSave, onDelete, onSaveAll, onShowMore }: TrayStepProps) {
  const signed = (pence: number) => fill(pence < 0 ? movementCopy.amountOut : movementCopy.amountIn, { amount: formatMoney(Math.abs(pence)) });
  return (
    <section className="lh-card" aria-labelledby="statement-tray-title">
      <div className={styles.stack}>
        <div className={local.trayTop}>
          <h2 className={`${styles.sectionTitle} ${local.focusTarget}`} id="statement-tray-title" tabIndex={-1} ref={headingRef}>{copy.trayTitle}</h2>
          <p className={styles.muted}>{copy.trayHelp}</p>
          {!readOnly && tray.length > 0 && <p className={styles.muted}>{movementCopy.categoryHint}</p>}
          {/* LH-082: the reader is still giving some of these a category by itself; nothing here waits for it. */}
          {tray.some((row) => row.classifying) && <div data-testid="tray-classifying"><Notice tone="info">{copy.trayClassifying}</Notice></div>}
          {!readOnly && tray.some((row) => row.suggestedHeadingId) && <Button variant="primary" disabled={busy !== null} onClick={onSaveAll}>{copy.saveAllSuggested}</Button>}
        </div>
        {tray.length === 0 ? <EmptyState title={copy.trayEmptyTitle} body={copy.trayEmpty} /> : (
          <ul className={styles.rows} ref={listRef}>
            {shown.map((row) => {
              const pence = parsePounds(row.amount);
              const amount = signed(pence);
              const error = rowErrors[row.id];
              const hintId = `tray-${row.id}-hint`;
              const suggested = row.suggestedHeadingId !== null && choices[row.id] === row.suggestedHeadingId;
              const context = <span className="sr-only"> {row.narrative}, {amount}</span>;
              return (
                <li className={styles.row} key={row.id}>
                  <div className={styles.rowHead}>
                    <strong className={styles.rowTitle}>{row.narrative}</strong>
                    <span className={styles.amount}>{amount}</span>
                  </div>
                  <p className={styles.rowMeta}>{formatDate(row.movementDate, locale)}{row.classifying ? ` · ${copy.classifying}` : ""}</p>
                  {!readOnly && (
                    <div className={local.catRow}>
                      <div className={local.categoryField}>
                        <Field label={copy.code} error={error?.on === "field" ? error.text : null}>
                          {(control) => (
                            <CategorySelect {...control} aria-describedby={[control["aria-describedby"], suggested ? hintId : ""].filter(Boolean).join(" ") || undefined}
                              value={choices[row.id] ?? ""} headings={headings} groupLabels={groupLabels} placeholder={copy.chooseCode} disabled={busy !== null} onChange={(headingId) => onChoose(row.id, headingId)} />
                          )}
                        </Field>
                        {suggested && <div className={styles.badges} id={hintId}><Badge tone="neutral">{copy.suggested}</Badge></div>}
                      </div>
                      <div className="lh-row-actions">
                        <Button variant="secondary" disabled={busy !== null} onClick={() => onSave(row)}>{copy.save}{context}</Button>
                        <Button variant="quiet" disabled={busy !== null} onClick={() => onDelete(row)}>{copy.delete}{context}</Button>
                      </div>
                    </div>
                  )}
                  {error?.on === "row" && <Notice tone="error">{error.text}</Notice>}
                </li>
              );
            })}
          </ul>
        )}
        {tray.length > shown.length && (
          <div className={local.moreRow}>
            <Button variant="secondary" onClick={onShowMore}>{copy.showMore}</Button>
            <p className={styles.muted}>{fill(copy.showing, { shown: shown.length, total: tray.length })}</p>
          </div>
        )}
      </div>
    </section>
  );
}
