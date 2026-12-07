"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";

import { Button, Field, focusFirstInvalid, Notice, Textarea, TextInput, useToast } from "@/ui/primitives";

import { todayIso } from "../sales/money-format";
import { errorCopyOf, isMonth, payrollErrorText, type PayrollCopy, type Send } from "./employee-form";
import styles from "./payroll.module.css";

export interface ImportSummarySectionProps {
  copy: PayrollCopy;
  send: Send;
  reload(): Promise<void>;
}

type Errors = { period?: string; runDate?: string; csv?: string };

export function ImportSummarySection({ copy, send, reload }: ImportSummarySectionProps) {
  const text = copy.import;
  const toast = useToast();
  const [period, setPeriod] = useState(() => todayIso().slice(0, 7));
  const [runDate, setRunDate] = useState(() => todayIso());
  const [csv, setCsv] = useState("");
  const [errors, setErrors] = useState<Errors>({});
  const [invalidTick, setInvalidTick] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const formRef = useRef<HTMLFormElement>(null);

  useEffect(() => {
    if (invalidTick > 0 && formRef.current) focusFirstInvalid(formRef.current);
  }, [invalidTick]);

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const found: Errors = {};
    if (!isMonth(period)) found.period = copy.runs.validation.month;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(runDate)) found.runDate = copy.runs.validation.date;
    if (!csv.trim()) found.csv = text.validation.csv;
    setErrors(found);
    if (Object.keys(found).length > 0) { setInvalidTick((tick) => tick + 1); return; }
    setBusy(true);
    setError(null);
    // The server finds the same file for the same month by its checksum, so this body carries no key.
    const result = await send("POST", "/imports", { period, runDate, csv });
    setBusy(false);
    if (!result.ok) { setError(payrollErrorText(result.code, result, errorCopyOf(copy))); return; }
    setCsv("");
    await reload();
    toast.show({ message: text.done });
  };

  return (
    <section className="lh-card" aria-label={text.title}>
      <details className={`lh-disclosure ${styles.flush}`}>
        <summary>{text.title}</summary>
        <div className={styles.disclosureBody}>
          <form ref={formRef} noValidate onSubmit={(event) => void submit(event)} className={styles.stack} aria-label={text.title}>
            <fieldset className={styles.bare} disabled={busy}>
              <div className={styles.stack}>
                <p className={styles.muted}>{text.description}</p>
                <div className={styles.formGrid}>
                  <Field label={text.month} error={errors.period}>
                    {(control) => <TextInput {...control} type="month" value={period} onChange={(event) => setPeriod(event.target.value)} />}
                  </Field>
                  <Field label={text.payDate} error={errors.runDate}>
                    {(control) => <TextInput {...control} type="date" value={runDate} onChange={(event) => setRunDate(event.target.value)} />}
                  </Field>
                </div>
                <Field label={text.csv} error={errors.csv}>
                  {(control) => <Textarea {...control} rows={5} spellCheck={false} value={csv} onChange={(event) => setCsv(event.target.value)} />}
                </Field>
                {error ? <Notice tone="error">{error}</Notice> : null}
                <div className="lh-actions">
                  <Button variant="secondary" type="submit" busy={busy} busyLabel={copy.common.working}>{text.submit}</Button>
                </div>
              </div>
            </fieldset>
          </form>
        </div>
      </details>
    </section>
  );
}
