"use client";

import { useEffect, useState } from "react";

import { messages, type SupportedLocale } from "@/i18n/config";
import type { DateFormat } from "@/modules/accounting/statement-csv";
import type { StatementPreview } from "@/modules/accounting/statement-import-service";
import { formatDate, formatMoney } from "@/ui/format";
import { Badge, Button, Field, Notice, Select } from "@/ui/primitives";

import styles from "../../_money/money.module.css";
import { SignedAmount } from "../SignedAmount";
import local from "./import.module.css";
import { fill, type Columns, type Copy } from "./import-shared";

type ColumnName = "date" | "description" | "amount" | "moneyIn" | "moneyOut";

export interface PreviewStepProps {
  preview: StatementPreview;
  columns: Columns;
  dateFormat: DateFormat | "";
  busy: boolean;
  blocked: string | null;
  /** Whether the account begins with the balance the statement opens at, when it can (`preview.opening`). */
  starts: boolean;
  locale: SupportedLocale;
  copy: Copy;
  movementCopy: (typeof messages)["en"]["movements"];
  bankCopy: (typeof messages)["en"]["bank"]["import"];
  onColumns: (patch: Partial<Columns>) => void;
  onDateFormat: (value: DateFormat | "") => void;
  onStarts: (value: boolean) => void;
  onImport: () => void;
}

/** Step 2: the columns we found, the first lines as they will be recorded, and the import button. */
export function PreviewStep({ preview, columns, dateFormat, busy, blocked, starts, locale, copy, movementCopy, bankCopy, onColumns, onDateFormat, onStarts, onImport }: PreviewStepProps) {
  const headers = preview.headers;
  const skipped = preview.counts.skipped.zero + preview.counts.skipped.notSterling + preview.counts.skipped.notCompleted;
  const rejected = preview.rejected ?? [];
  const { opening, period } = preview;
  const balances = messages[locale].bank.statements;
  // The columns are asked about only when they were not found, or something in the file does not fit them.
  const asks = !preview.mapping || preview.needsDateFormat || preview.errors.length > 0;
  const [columnsOpen, setColumnsOpen] = useState(asks);
  useEffect(() => { if (asks) setColumnsOpen(true); }, [asks]);
  const columnSelect = (name: ColumnName, label: string) => (
    <Field label={label}>
      {(control) => (
        <Select {...control} value={columns[name]} disabled={busy} onChange={(event) => onColumns({ [name]: event.target.value, ...(name === "description" ? { reference: undefined } : {}) })}>
          <option value="">{copy.chooseColumn}</option>
          {headers.map((header, index) => <option key={index} value={String(index)}>{header || `#${index + 1}`}</option>)}
        </Select>
      )}
    </Field>
  );

  return (
    <section className={`lh-card ${styles.narrow}`} aria-labelledby="statement-preview-title">
      <div className={styles.stack}>
        <h2 className={`${styles.sectionTitle} ${local.focusTarget}`} id="statement-preview-title" tabIndex={-1}>{copy.stepPreview}</h2>
        {!preview.mapping && <p className={styles.muted}>{copy.columnsNeeded}</p>}
        <details className={`lh-disclosure ${local.columns}`} open={columnsOpen} onToggle={(event) => setColumnsOpen(event.currentTarget.open)}>
        <summary>{copy.columnsHelp}</summary>
        <div className={styles.rowForm}>
          <div className={styles.grid2}>
            {columnSelect("date", copy.dateColumn)}
            {columnSelect("description", copy.descriptionColumn)}
          </div>
          <Field label={copy.amountKind}>
            {(control) => (
              <Select {...control} value={columns.kind} disabled={busy} onChange={(event) => onColumns({ kind: event.target.value as Columns["kind"], amount: "", moneyIn: "", moneyOut: "" })}>
                <option value="single">{copy.amountKinds.single}</option>
                <option value="pair">{copy.amountKinds.pair}</option>
              </Select>
            )}
          </Field>
          {columns.kind === "single"
            ? columnSelect("amount", copy.amountColumn)
            : <div className={styles.grid2}>{columnSelect("moneyIn", copy.moneyInColumn)}{columnSelect("moneyOut", copy.moneyOutColumn)}</div>}
          {(preview.needsDateFormat || preview.dateFormat !== null) && (
            <Field label={copy.dateFormat} hint={preview.needsDateFormat ? copy.dateFormatNeeded : undefined}>
              {(control) => (
                <Select {...control} value={dateFormat} disabled={busy} onChange={(event) => onDateFormat(event.target.value as DateFormat | "")}>
                  <option value="">{copy.chooseDateFormat}</option>
                  <option value="day_first">{copy.dateFormats.day_first}</option>
                  <option value="month_first">{copy.dateFormats.month_first}</option>
                </Select>
              )}
            </Field>
          )}
        </div>
        </details>

        {preview.rows.length > 0 && (
          <div className={styles.stackTight}>
            <h3 className={styles.subTitle}>{copy.firstLines}</h3>
            <ul className={styles.rows}>
              {preview.rows.map((row) => (
                <li className={styles.row} key={row.line}>
                  <div className={styles.rowHead}>
                    <strong className={styles.rowTitle}>{row.description || copy.noDescription}</strong>
                    <span className={styles.amount}><SignedAmount pence={row.amountPence} copy={movementCopy} /></span>
                  </div>
                  <p className={styles.rowMeta}>{formatDate(row.date, locale)}</p>
                  <div className={styles.badges}><Badge tone={row.outcome === "new" ? "positive" : "neutral"}>{copy.outcomes[row.outcome]}</Badge></div>
                </li>
              ))}
            </ul>
          </div>
        )}

        <div className={`lh-inset ${styles.stackTight}`}>
          <h3 className={styles.subTitle}>{copy.summaryTitle}</h3>
          <ul className={local.summary}>
            <li>{fill(copy.summary.new, { count: preview.counts.toImport })}</li>
            {period && period.openingPence !== null && period.closingPence !== null && <li>{balances.opening} {formatMoney(period.openingPence)} · {balances.closing} {formatMoney(period.closingPence)}</li>}
            {preview.counts.alreadyImported > 0 && <li>{fill(copy.summary.alreadyImported, { count: preview.counts.alreadyImported })}</li>}
            {preview.counts.alreadyRecorded > 0 && <li>{fill(copy.summary.alreadyRecorded, { count: preview.counts.alreadyRecorded })}</li>}
            {skipped > 0 && <li>{fill(copy.summary.skipped, { count: skipped, ...preview.counts.skipped })}</li>}
          </ul>
        </div>

        {rejected.length > 0 && (
          <Notice tone="warning">
            <p className={styles.line}>
              {rejected.length === 1 ? bankCopy.rejectedOne : fill(bankCopy.rejectedMany, { count: rejected.length })}
              {" "}{fill(bankCopy.rejectedLines, { lines: rejected.map((item) => item.line).join(", ") })}
            </p>
          </Notice>
        )}

        {preview.errors.length > 0 && (
          <Notice tone="error" title={copy.errorsTitle}>
            <ul className={local.summary}>
              {preview.errors.map((error) => <li key={`${error.line}-${error.reason}`}>{fill(copy.errorLine, { line: error.line, reason: copy.reasons[error.reason] })}</li>)}
            </ul>
            <p className={styles.line}>{copy.nothingImported}</p>
          </Notice>
        )}

        {opening && preview.counts.toImport > 0 && (
          <label className="lh-choice"><input type="checkbox" checked={starts} disabled={busy} onChange={(event) => onStarts(event.target.checked)} /><span>{fill(messages[locale].statementPdf.startsWith, { amount: formatMoney(opening.pence), date: formatDate(opening.date, locale) })}</span></label>
        )}

        <div className={styles.stackTight}>
          <div className="lh-actions">
            <Button variant="primary" disabled={busy || blocked !== null} aria-describedby={blocked ? "statement-blocked" : undefined} onClick={onImport}>
              {preview.counts.toImport === 1 ? copy.importOne : fill(copy.importButton, { count: preview.counts.toImport })}
            </Button>
          </div>
          {blocked && <p className={styles.muted} id="statement-blocked">{blocked}</p>}
        </div>
      </div>
    </section>
  );
}
