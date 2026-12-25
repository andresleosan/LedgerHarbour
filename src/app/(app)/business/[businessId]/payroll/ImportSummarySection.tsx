"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";

import type { SupportedLocale } from "@/i18n/config";
import type { PayRun } from "@/modules/payroll/repository";
import { formatDate, formatMoney } from "@/ui/format";
import { Button, Field, focusFirstInvalid, Notice, Textarea, TextInput, useToast } from "@/ui/primitives";

import { Fold } from "../calendar/Fold";
import { fill, todayIso } from "../sales/money-format";
import { errorCopyOf, isMonth, payrollErrorText, type PayrollCopy, type Send } from "./employee-form";
import styles from "./payroll.module.css";

export interface ImportSummarySectionProps {
  copy: PayrollCopy;
  locale: SupportedLocale;
  send: Send;
  reload(): Promise<void>;
}

type Errors = { period?: string; runDate?: string; csv?: string };

export function ImportSummarySection({ copy, locale, send, reload }: ImportSummarySectionProps) {
  const text = copy.import;
  const toast = useToast();
  const [period, setPeriod] = useState(() => todayIso().slice(0, 7));
  const [runDate, setRunDate] = useState(() => todayIso());
  const [csv, setCsv] = useState("");
  const [errors, setErrors] = useState<Errors>({});
  const [invalidTick, setInvalidTick] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /** The run of that month this file may correct: asked once, with the two answers. */
  const [already, setAlready] = useState<{ id: string; runDate: string; netPence: number } | null>(null);
  const formRef = useRef<HTMLFormElement>(null);

  useEffect(() => {
    if (invalidTick > 0 && formRef.current) focusFirstInvalid(formRef.current);
  }, [invalidTick]);

  const submit = async (event: FormEvent<HTMLFormElement> | null, replaces?: string | null) => {
    event?.preventDefault();
    const found: Errors = {};
    if (!isMonth(period)) found.period = copy.runs.validation.month;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(runDate)) found.runDate = copy.runs.validation.date;
    if (!csv.trim()) found.csv = text.validation.csv;
    setErrors(found);
    if (Object.keys(found).length > 0) { setInvalidTick((tick) => tick + 1); return; }
    setBusy(true);
    setError(null);
    setAlready(null);
    // The server finds the same file for the same month by its checksum, so this body carries no key.
    const result = await send("POST", "/imports", { period, runDate, csv, ...(replaces === undefined ? {} : { replaces }) });
    setBusy(false);
    if (!result.ok) { setError(payrollErrorText(result.code, result, errorCopyOf(copy))); return; }
    const asked = (result.json as { already?: { id: string; runDate: string; netPence: number } } | null)?.already;
    if (asked) { setAlready(asked); return; }
    setCsv("");
    await reload();
    toast.show({ message: (result.json as PayRun).status === "draft" ? text.waiting : text.done });
  };

  return (
    <Fold id="import" title={text.title}>
          <form ref={formRef} noValidate onSubmit={(event) => void submit(event)} className={styles.stack} aria-label={text.title}>
            <fieldset className={styles.bare} disabled={busy}>
              <div className={styles.stack}>
                <p className={styles.muted}>{text.description}</p>
                <div className={styles.formGrid}>
                  <Field label={text.month} error={errors.period}>
                    {(control) => <TextInput {...control} type="month" value={period} onChange={(event) => { setPeriod(event.target.value); setAlready(null); }} />}
                  </Field>
                  <Field label={text.payDate} error={errors.runDate}>
                    {(control) => <TextInput {...control} type="date" value={runDate} onChange={(event) => { setRunDate(event.target.value); setAlready(null); }} />}
                  </Field>
                </div>
                <Field label={text.csv} error={errors.csv}>
                  {(control) => <Textarea {...control} rows={5} spellCheck={false} value={csv} onChange={(event) => { setCsv(event.target.value); setAlready(null); }} />}
                </Field>
                {already ? (
                  <Notice
                    tone="warning"
                    title={text.already.title}
                    action={(
                      <div className="lh-actions">
                        <Button variant="primary" onClick={() => void submit(null, already.id)}>{text.already.replace}</Button>
                        <Button variant="quiet" onClick={() => void submit(null, null)}>{text.already.another}</Button>
                      </div>
                    )}
                  >
                    {fill(text.already.body, { date: formatDate(already.runDate, locale), amount: formatMoney(already.netPence) })}
                  </Notice>
                ) : null}
                {error ? <Notice tone="error">{error}</Notice> : null}
                <div className="lh-actions">
                  <Button variant="secondary" type="submit" busy={busy} busyLabel={copy.common.working}>{text.submit}</Button>
                </div>
              </div>
            </fieldset>
          </form>
    </Fold>
  );
}
