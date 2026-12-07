"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";

import type { SupportedLocale } from "@/i18n/config";
import { ExplainLink } from "@/modules/experience/ui/ExplainLink";
import type { PayRun } from "@/modules/payroll/repository";
import type { EmployeeView } from "@/modules/payroll/service";
import { formatMoney, formatMonth } from "@/ui/format";
import { Badge, Button, ButtonLink, EmptyState, Field, focusFirstInvalid, Notice, TextInput, useConfirm, useToast } from "@/ui/primitives";

import { fill, todayIso } from "../sales/money-format";
import {
  errorCopyOf,
  missingNumbers,
  payrollErrorText,
  runLines,
  validateRunForm,
  type PayrollCopy,
  type RunFormErrors,
  type RunFormState,
  type Send,
} from "./employee-form";
import styles from "./payroll.module.css";

export interface PayRunsSectionProps {
  businessId: string;
  api: string;
  locale: SupportedLocale;
  copy: PayrollCopy;
  employees: EmployeeView[];
  /** Newest first. */
  runs: PayRun[];
  send: Send;
  reload(): Promise<void>;
  onAddNumbers(employeeId: string): void;
  onAddEmployee(): void;
}

const FIGURES = [
  { key: "gross", figure: "payroll.gross", pence: (run: PayRun) => run.grossPence },
  { key: "tax", figure: "payroll.tax", pence: (run: PayRun) => run.itisPence },
  { key: "contributions", figure: "payroll.contributions", pence: (run: PayRun) => run.primaryPence },
  { key: "employer", figure: "payroll.employer", pence: (run: PayRun) => run.secondaryPence },
  { key: "net", figure: "payroll.net", pence: (run: PayRun) => run.netPence },
] as const;

export function PayRunsSection({ businessId, api, locale, copy, employees, runs, send, reload, onAddNumbers, onAddEmployee }: PayRunsSectionProps) {
  const text = copy.runs;
  const toast = useToast();
  const confirm = useConfirm();
  const [form, setForm] = useState<RunFormState>(() => ({ period: todayIso().slice(0, 7), runDate: todayIso(), included: {}, hours: {} }));
  const [errors, setErrors] = useState<RunFormErrors>({});
  const [submitted, setSubmitted] = useState(false);
  const [invalidTick, setInvalidTick] = useState(0);
  const [calculating, setCalculating] = useState(false);
  const [calculateError, setCalculateError] = useState<string | null>(null);
  // One id per submission: sending it again recalculates the same draft instead of adding a run.
  const [runId, setRunId] = useState(() => crypto.randomUUID());
  const [acting, setActing] = useState<{ id: string; action: "post" | "void" } | null>(null);
  const [runError, setRunError] = useState<{ id: string; text: string } | null>(null);
  const formRef = useRef<HTMLFormElement>(null);

  useEffect(() => {
    if (invalidTick > 0 && formRef.current) focusFirstInvalid(formRef.current);
  }, [invalidTick]);

  const active = employees.filter((employee) => employee.isActive);
  const nameOf = (id: string) => employees.find((employee) => employee.id === id)?.fullName ?? id;
  const monthOf = (run: PayRun) => formatMonth(run.period, locale);

  const change = (patch: Partial<RunFormState>) => {
    const next = { ...form, ...patch };
    setForm(next);
    if (submitted) setErrors(validateRunForm(next, employees, text.validation));
  };

  const calculate = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const found = validateRunForm(form, employees, text.validation);
    setSubmitted(true);
    setErrors(found);
    if (Object.keys(found).length > 0) { setInvalidTick((tick) => tick + 1); return; }
    setCalculating(true);
    setCalculateError(null);
    const result = await send("POST", "/runs", { payRunId: runId, period: form.period, runDate: form.runDate, lines: runLines(form, employees) });
    setCalculating(false);
    if (!result.ok) { setCalculateError(payrollErrorText(result.code, result, errorCopyOf(copy))); return; }
    await reload();
    setRunId(crypto.randomUUID());
    toast.show({ message: text.done.calculated });
  };

  const post = async (run: PayRun) => {
    const month = monthOf(run);
    const agreed = await confirm({ title: fill(text.confirm.postTitle, { month }), body: fill(text.confirm.postBody, { amount: formatMoney(run.netPence) }), confirmLabel: text.post, cancelLabel: text.confirm.postNo, tone: "default" });
    if (!agreed) return;
    setActing({ id: run.id, action: "post" });
    setRunError(null);
    const result = await send("POST", `/runs/${encodeURIComponent(run.id)}/post`, {});
    setActing(null);
    if (!result.ok) { setRunError({ id: run.id, text: payrollErrorText(result.code, result, errorCopyOf(copy)) }); return; }
    await reload();
    toast.show({ message: fill(text.done.posted, { month }) });
  };

  const cancel = async (run: PayRun) => {
    const month = monthOf(run);
    const agreed = await confirm({ title: fill(text.confirm.voidTitle, { month }), body: run.status === "posted" ? text.confirm.voidPostedBody : text.confirm.voidDraftBody, confirmLabel: text.void, cancelLabel: text.confirm.voidKeep, tone: "danger" });
    if (!agreed) return;
    setActing({ id: run.id, action: "void" });
    setRunError(null);
    const result = await send("POST", `/runs/${encodeURIComponent(run.id)}/void`, {});
    setActing(null);
    if (!result.ok) { setRunError({ id: run.id, text: payrollErrorText(result.code, result, errorCopyOf(copy)) }); return; }
    await reload();
    toast.show({ message: fill(text.done.voided, { month }) });
  };

  const tone = (run: PayRun) => (run.status === "posted" ? "positive" : run.status === "void" ? "neutral" : "warning") as "positive" | "neutral" | "warning";
  const statusText = (run: PayRun) => (run.status === "posted" ? text.posted : run.status === "void" ? text.voidStatus : text.draft);

  const runBody = (run: PayRun) => {
    const warnings = run.lines.flatMap((line) => line.warnings.map((code) => ({ key: `${line.id}-${code}`, text: `${nameOf(line.employeeId)}: ${copy.warnings[code]}` })));
    const busyHere = acting?.id === run.id ? acting.action : null;
    return (
      <div className={styles.stack}>
        <dl className={styles.figures}>
          {FIGURES.map(({ key, figure, pence }) => (
            <div className={`lh-inset ${styles.figure}`} key={key}>
              <dt>{text[key]}</dt>
              <dd>
                <span className={styles.amount}>{formatMoney(pence(run))}</span>
                <span className={styles.explain}><ExplainLink businessId={businessId} figureKey={figure} locale={locale} /></span>
              </dd>
            </div>
          ))}
        </dl>
        {warnings.length > 0 ? (
          <Notice tone="warning"><ul className={styles.plain}>{warnings.map((warning) => <li key={warning.key}>{warning.text}</li>)}</ul></Notice>
        ) : null}
        {runError?.id === run.id ? <Notice tone="error">{runError.text}</Notice> : null}
        {run.status !== "void" ? (
          <div className="lh-actions">
            {run.status === "draft" ? <Button variant="primary" busy={busyHere === "post"} busyLabel={copy.common.working} disabled={acting !== null} onClick={() => void post(run)}>{text.post}</Button> : null}
            <Button variant="danger" busy={busyHere === "void"} busyLabel={copy.common.working} disabled={acting !== null} onClick={() => void cancel(run)}>{text.void}</Button>
          </div>
        ) : null}
        {run.source === "calculated" && run.lines.length > 0 ? (
          <div className={styles.stack}>
            <p className={styles.groupTitle}>{text.payslips}</p>
            <div className="lh-actions">
              {run.lines.map((line) => (
                <ButtonLink key={line.id} variant="secondary" target="_blank" rel="noopener" href={`${api}/runs/${encodeURIComponent(run.id)}/payslips/${encodeURIComponent(line.employeeId)}`}>
                  {text.payslip}: {nameOf(line.employeeId)}<span className="sr-only"> {copy.common.opensNewTab}</span>
                </ButtonLink>
              ))}
            </div>
          </div>
        ) : null}
      </div>
    );
  };

  const [newest, ...older] = runs;

  return (
    <section className="lh-card" aria-labelledby="runs-title">
      <div className={styles.stack}>
        <h2 className={styles.cardTitle} id="runs-title">{text.title}</h2>
        <Notice tone="info">{copy.payments.note}</Notice>

        {active.length === 0 ? (
          <EmptyState title={text.noEmployeesTitle} body={text.noEmployees} action={<Button variant="primary" onClick={onAddEmployee}>{text.noEmployeesAction}</Button>} />
        ) : (
          <form ref={formRef} noValidate onSubmit={(event) => void calculate(event)} className={styles.stack} aria-label={text.new}>
            <fieldset className={styles.bare} disabled={calculating}>
              <div className={styles.stack}>
                <h3 className={styles.subTitle}>{text.new}</h3>
                <div className={styles.formGrid}>
                  <Field label={text.period} error={errors.period}>
                    {(control) => <TextInput {...control} type="month" value={form.period} onChange={(event) => change({ period: event.target.value })} />}
                  </Field>
                  <Field label={text.payDate} error={errors.runDate}>
                    {(control) => <TextInput {...control} type="date" value={form.runDate} onChange={(event) => change({ runDate: event.target.value })} />}
                  </Field>
                </div>

                <fieldset className={styles.bare} aria-describedby={errors.none ? "runs-none-error" : undefined}>
                  <legend className={styles.legend}>{text.who}</legend>
                  <div className={styles.stack}>
                    {active.map((employee, index) => {
                      const included = Boolean(form.included[employee.id]);
                      const missing = missingNumbers(employee) !== null;
                      const invalid = index === 0 && errors.none !== undefined;
                      return (
                        <div className={styles.person} key={employee.id}>
                          <label className="lh-choice">
                            <input type="checkbox" checked={included} aria-invalid={invalid ? true : undefined} aria-describedby={invalid ? "runs-none-error" : undefined} onChange={(event) => change({ included: { ...form.included, [employee.id]: event.target.checked } })} />
                            <span>{text.include}: {employee.fullName}</span>
                          </label>
                          {missing ? (
                            <div className={styles.warnLine}>
                              <p className={styles.warnText}>{text.numbersWarning}</p>
                              <Button variant="quiet" onClick={() => onAddNumbers(employee.id)}>{copy.employees.addNumbers}<span className="sr-only"> {employee.fullName}</span></Button>
                            </div>
                          ) : null}
                          {employee.payBasis === "hourly" && included ? (
                            <Field label={`${text.hours}: ${employee.fullName}`} error={errors.hours?.[employee.id]}>
                              {(control) => <TextInput {...control} inputMode="decimal" autoComplete="off" value={form.hours[employee.id] ?? ""} onChange={(event) => change({ hours: { ...form.hours, [employee.id]: event.target.value } })} />}
                            </Field>
                          ) : null}
                        </div>
                      );
                    })}
                  </div>
                  {errors.none ? <p className="lh-field-error" id="runs-none-error" role="alert"><span>{errors.none}</span></p> : null}
                </fieldset>

                {calculateError ? <Notice tone="error">{calculateError}</Notice> : null}
                <div className="lh-actions">
                  <Button variant="primary" type="submit" busy={calculating} busyLabel={copy.common.working}>{text.create}</Button>
                </div>
              </div>
            </fieldset>
          </form>
        )}

        {runs.length === 0 ? <p className={styles.muted}>{text.empty}</p> : (
          <div className={styles.stack}>
            <div className={styles.runHead}>
              <h3 className={styles.subTitle}>{monthOf(newest)}</h3>
              <Badge tone={tone(newest)}>{statusText(newest)}</Badge>
              <span className={styles.muted}>{newest.source === "imported" ? text.imported : text.calculated}</span>
            </div>
            {runBody(newest)}
            {older.map((run) => (
              <details className="lh-disclosure" key={run.id}>
                <summary>
                  <span className={styles.runSummary}>
                    <strong>{monthOf(run)}</strong>
                    <span>{fill(text.payToStaffLine, { amount: formatMoney(run.netPence) })}</span>
                    <Badge tone={tone(run)}>{statusText(run)}</Badge>
                  </span>
                </summary>
                <div className={styles.disclosureBody}>
                  <p className={styles.muted}>{run.source === "imported" ? text.imported : text.calculated}</p>
                  {runBody(run)}
                </div>
              </details>
            ))}
          </div>
        )}
      </div>
    </section>
  );
}
