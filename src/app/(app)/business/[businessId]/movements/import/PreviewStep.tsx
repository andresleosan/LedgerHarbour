"use client";

import { useEffect, useRef, useState } from "react";

import { messages, type SupportedLocale } from "@/i18n/config";
import type { FinancialYear } from "@/modules/accounting/money-repository";
import type { DateFormat } from "@/modules/accounting/statement-csv";
import type { StatementPreview } from "@/modules/accounting/statement-import-service";
import { formatDate, formatDateRange, formatMoney } from "@/ui/format";
import { Badge, Button, ButtonLink, Field, Notice, Row, Rows, Select } from "@/ui/primitives";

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
  /** What has to be chosen before anything can go in: the columns, or how the dates are written. */
  asking: string | null;
  year: FinancialYear | null;
  yearHref: string;
  movementsHref: string;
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
  onOtherFile: () => void;
}

/** Step 2: the columns we found, the first lines as they will be recorded, and the import button. */
export function PreviewStep({ preview, columns, dateFormat, busy, asking, year, yearHref, movementsHref, starts, locale, copy, movementCopy, bankCopy, onColumns, onDateFormat, onStarts, onImport, onOtherFile }: PreviewStepProps) {
  const headers = preview.headers;
  const skipped = preview.counts.skipped.zero + preview.counts.skipped.notSterling + preview.counts.skipped.notCompleted;
  const rejected = preview.rejected ?? [];
  const { opening, period } = preview;
  const balances = messages[locale].bank.statements;
  // Dates of another year are read well: no column would put them right.
  const outside = preview.errors.filter(({ reason }) => reason === "OUTSIDE_OPEN_YEAR");
  const others = preview.errors.filter(({ reason }) => reason !== "OUTSIDE_OPEN_YEAR");
  const count = preview.counts.toImport;
  // The columns are asked about only when they were not found, or something in the file does not fit them.
  const asks = !preview.mapping || preview.needsDateFormat || others.length > 0;
  const columnsRef = useRef<HTMLDetailsElement>(null);
  const [columnsOpen, setColumnsOpen] = useState(asks);
  useEffect(() => { if (asks) setColumnsOpen(true); }, [asks]);
  /** The button always answers: with something still to choose, it leads there. */
  const showColumns = () => {
    setColumnsOpen(true);
    window.setTimeout(() => [...columnsRef.current?.querySelectorAll("select") ?? []].find((select) => select.value === "")?.focus(), 0);
  };
  const otherFile = <Button variant="primary" disabled={busy} onClick={onOtherFile}>{copy.otherFile}</Button>;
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

  if (!preview.mapping && headers.length < 3) {
    return (
      <section className={`lh-card ${styles.narrow}`} aria-labelledby="statement-preview-title">
        <div className={styles.stack}>
          <h2 className="sr-only" id="statement-preview-title" tabIndex={-1}>{copy.stepPreview}</h2>
          <Notice tone="error">{copy.notStatement}</Notice>
          <div className="lh-actions">{otherFile}</div>
        </div>
      </section>
    );
  }

  return (
    <section className={`lh-card ${styles.narrow}`} aria-labelledby="statement-preview-title">
      <div className={styles.stack}>
        <h2 className={`${styles.sectionTitle} ${local.focusTarget}`} id="statement-preview-title" tabIndex={-1}>{copy.stepPreview}</h2>
        {rejected.length > 0 && (
          <Notice tone="warning">
            <p className={styles.line}>
              {rejected.length === 1 ? bankCopy.rejectedOne : fill(bankCopy.rejectedMany, { count: rejected.length })}
              {" "}{fill(bankCopy.rejectedLines, { lines: rejected.map((item) => item.line).join(", ") })}
            </p>
          </Notice>
        )}

        {outside.length > 0 && year && (
          <Notice tone="warning" action={<ButtonLink variant="secondary" href={yearHref}>{copy.notReadyLink}</ButtonLink>}>
            <p className={styles.line}><strong>{fill(outside.length === 1 ? copy.outsideOne : copy.outsideMany, { n: outside.length, range: formatDateRange(year.startDate, year.endDate, locale) })}</strong></p>
            <p className={styles.line}>{copy.outsideFix}</p>
            <details>
              <summary className={local.outsideLines}>{copy.outsideLines}</summary>
              <p className={styles.line}>{outside.map((error) => error.line).join(", ")}</p>
            </details>
          </Notice>
        )}

        {others.length > 0 && (
          <Notice tone="error" title={copy.errorsTitle}>
            <ul className={local.summary}>
              {others.map((error) => <li key={`${error.line}-${error.reason}`}>{fill(copy.errorLine, { line: error.line, reason: copy.reasons[error.reason] })}</li>)}
            </ul>
            <p className={styles.line}>{copy.nothingImported}</p>
          </Notice>
        )}

        {!preview.mapping && <p className={styles.muted}>{copy.columnsNeeded}</p>}

        {asking === null && preview.errors.length === 0 && (
          <div className={styles.stackTight}>
            {count > 0 && (
              <p className={styles.line}>
                <strong>{count === 1 ? copy.summary.newOne : fill(copy.summary.new, { count })}</strong>
                {period && period.openingPence !== null && period.closingPence !== null && <> · {balances.opening} {formatMoney(period.openingPence)} · {balances.closing} {formatMoney(period.closingPence)}</>}
              </p>
            )}
            {preview.counts.alreadyImported > 0 && <p className={styles.muted}>{fill(copy.summary.alreadyImported, { count: preview.counts.alreadyImported })}</p>}
            {preview.counts.alreadyRecorded > 0 && <p className={styles.muted}>{fill(copy.summary.alreadyRecorded, { count: preview.counts.alreadyRecorded })}</p>}
            {skipped > 0 && <p className={styles.muted}>{fill(copy.summary.skipped, { count: skipped, ...preview.counts.skipped })}</p>}
          </div>
        )}

        {opening && count > 0 && (
          <label className="lh-choice"><input type="checkbox" checked={starts} disabled={busy} onChange={(event) => onStarts(event.target.checked)} /><span>{fill(messages[locale].statementPdf.startsWith, { amount: formatMoney(opening.pence), date: formatDate(opening.date, locale) })}</span></label>
        )}

        {preview.errors.length > 0 ? <div className="lh-actions">{otherFile}</div>
          : asking !== null ? (
            <div className={styles.stackTight}>
              <div className="lh-actions"><Button variant="primary" disabled={busy} aria-describedby="statement-blocked" onClick={showColumns}>{copy.link}</Button></div>
              <p className={styles.muted} id="statement-blocked">{asking}</p>
            </div>
          )
          : preview.alsoIn ? null
          : count === 0 ? (
            <div className={styles.stackTight}>
              {/* Lines left out for another reason are not lines they already have. */}
              <p className={styles.line}>{skipped + rejected.length === 0 && preview.counts.alreadyImported + preview.counts.alreadyRecorded > 0 ? copy.nothingNew : copy.blocked.nothing}</p>
              <div className="lh-actions"><ButtonLink href={movementsHref}>{copy.back}</ButtonLink></div>
            </div>
          )
          : <div className="lh-actions"><Button variant="primary" disabled={busy} onClick={onImport}>{count === 1 ? copy.importOne : fill(copy.importButton, { count })}</Button></div>}

        {/* With something wrong in the file none of them is recorded. */}
        {preview.rows.length > 0 && preview.errors.length === 0 && (
          <div className={styles.stackTight}>
            <h3 className={styles.subTitle} id="statement-sample-title">{copy.firstLines}</h3>
            <Rows labelledBy="statement-sample-title">
              {preview.rows.map((row) => (
                <Row key={row.line} title={row.description || copy.noDescription} detail={formatDate(row.date, locale)} amount={<SignedAmount pence={row.amountPence} copy={movementCopy} />}
                  badge={row.outcome === "new" ? undefined : <Badge tone="neutral">{copy.outcomes[row.outcome]}</Badge>} />
              ))}
            </Rows>
          </div>
        )}

        <details ref={columnsRef} className={`lh-disclosure ${local.columns}`} open={columnsOpen} onToggle={(event) => setColumnsOpen(event.currentTarget.open)}>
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
      </div>
    </section>
  );
}
