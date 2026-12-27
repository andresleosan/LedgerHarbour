"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";

import type { SupportedLocale } from "@/i18n/config";
import type { PayRun } from "@/modules/payroll/repository";
import type { EmployeeView } from "@/modules/payroll/service";
import { formatDate, formatMoney, formatMonth } from "@/ui/format";
import { Badge, Button, ButtonLink, EmptyState, Field, focusFirstInvalid, Notice, TextInput, useConfirm, useToast } from "@/ui/primitives";

import compact from "../calendar/compact.module.css";
import { FigureLink } from "../gst/FigureLink";
import { fill, todayIso } from "../sales/money-format";
import {
  cancelledLast,
  decimalPoint,
  errorCopyOf,
  missingNumbers,
  monthToDo,
  payrollErrorText,
  runLines,
  validateRunForm,
  type PayrollCopy,
  type RunFormErrors,
  type RunFormState,
  type Send,
} from "./employee-form";
import styles from "./payroll.module.css";
import { useWagePayments } from "./useWagePayments";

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
  const [askWages, wagesDialog] = useWagePayments(locale, copy);
  // Only what the person changed: the month to do, today and everybody on the payroll are already filled in.
  const [picked, setPicked] = useState<Partial<RunFormState>>({});
  const [errors, setErrors] = useState<RunFormErrors>({});
  const [submitted, setSubmitted] = useState(false);
  const [invalidTick, setInvalidTick] = useState(0);
  const [calculating, setCalculating] = useState(false);
  const [calculateError, setCalculateError] = useState<string | null>(null);
  // One id per submission: sending it again recalculates the same draft instead of adding a run.
  const [runId, setRunId] = useState(() => crypto.randomUUID());
  const [acting, setActing] = useState<{ id: string; action: "post" | "void" } | null>(null);
  const [runError, setRunError] = useState<{ id: string; text: string } | null>(null);
  /** The run of that month in the books which the one being added may correct: asked once, with the two answers. */
  const [already, setAlready] = useState<{ id: string; run: { id: string; runDate: string; netPence: number } } | null>(null);
  const formRef = useRef<HTMLFormElement>(null);

  useEffect(() => {
    if (invalidTick > 0 && formRef.current) focusFirstInvalid(formRef.current);
  }, [invalidTick]);

  const active = employees.filter((employee) => employee.isActive);
  const nameOf = (id: string) => employees.find((employee) => employee.id === id)?.fullName ?? id;
  const monthOf = (run: PayRun) => formatMonth(run.period, locale);

  const next = monthToDo(runs, todayIso());
  const form: RunFormState = {
    period: picked.period ?? next.period,
    runDate: picked.runDate ?? todayIso(),
    included: Object.fromEntries(active.map((employee) => [employee.id, picked.included?.[employee.id] ?? true])),
    hours: picked.hours ?? {},
  };

  const change = (patch: Partial<RunFormState>) => {
    const next = { ...form, ...patch };
    setPicked((current) => ({ ...current, ...patch }));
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
    setPicked({});
    setSubmitted(false);
    toast.show({ message: text.done.calculated });
  };

  const post = async (run: PayRun) => {
    const month = monthOf(run);
    const agreed = await confirm({ title: fill(text.confirm.postTitle, { month }), body: fill(text.confirm.postBody, { amount: formatMoney(run.netPence) }), confirmLabel: text.post, cancelLabel: text.confirm.postNo, tone: "default" });
    if (agreed) await enter(run);
  };

  const enter = async (run: PayRun, replaces?: string | null) => {
    setActing({ id: run.id, action: "post" });
    setRunError(null);
    setAlready(null);
    const path = `/runs/${encodeURIComponent(run.id)}/post`;
    const answer = replaces === undefined ? {} : { replaces };
    let result = await send("POST", path, answer);
    if (!result.ok && result.lines) {
      const paidBy = await askWages(result.lines, run);
      if (paidBy === null) { setActing(null); return; }
      result = await send("POST", path, { ...answer, paidBy });
    }
    setActing(null);
    if (!result.ok) { setRunError({ id: run.id, text: payrollErrorText(result.code, result, errorCopyOf(copy)) }); return; }
    const asked = (result.json as { already?: { id: string; runDate: string; netPence: number } } | null)?.already;
    if (asked) { setAlready({ id: run.id, run: asked }); return; }
    await reload();
    toast.show({ message: fill(text.done.posted, { month: monthOf(run) }) });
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
      <div className={compact.stack}>
        <dl className={styles.figures}>
          {FIGURES.map(({ key, figure, pence }) => (
            <div className={key === "net" ? compact.strong : undefined} key={key}>
              <dt>{text[key]}</dt>
              <dd><FigureLink businessId={businessId} figureKey={figure} pence={pence(run)} locale={locale} context={text[key]} /></dd>
            </div>
          ))}
        </dl>
        {warnings.length > 0 ? (
          <Notice tone="warning"><ul className={styles.plain}>{warnings.map((warning) => <li key={warning.key}>{warning.text}</li>)}</ul></Notice>
        ) : null}
        {already?.id === run.id ? (
          <Notice
            tone="warning"
            title={text.already.title}
            action={(
              <div className="lh-actions">
                <Button variant="primary" onClick={() => void enter(run, already.run.id)}>{text.already.replace}</Button>
                <Button variant="quiet" onClick={() => void enter(run, null)}>{text.already.another}</Button>
              </div>
            )}
          >
            {fill(text.already.body, { date: formatDate(already.run.runDate, locale), amount: formatMoney(already.run.netPence) })}
          </Notice>
        ) : null}
        {runError?.id === run.id ? <Notice tone="error">{runError.text}</Notice> : null}
        {run.status !== "void" ? (
          <div className="lh-actions">
            {run.status === "draft" && already?.id !== run.id ? <Button variant="primary" busy={busyHere === "post"} busyLabel={copy.common.working} disabled={acting !== null} onClick={() => void post(run)}>{text.post}</Button> : null}
            <Button variant="quiet" busy={busyHere === "void"} busyLabel={copy.common.working} disabled={acting !== null} onClick={() => void cancel(run)}>{text.void}</Button>
          </div>
        ) : null}
        {run.source === "calculated" && run.lines.length > 0 ? (
          <div className={styles.payslips}>
            {run.lines.map((line) => (
              <ButtonLink key={line.id} variant="secondary" target="_blank" rel="noopener" href={`${api}/runs/${encodeURIComponent(run.id)}/payslips/${encodeURIComponent(line.employeeId)}`}>
                {text.payslip}: {nameOf(line.employeeId)}<span className="sr-only"> {copy.common.opensNewTab}</span>
              </ButtonLink>
            ))}
          </div>
        ) : null}
      </div>
    );
  };

  // What is waiting to go into the books comes first; everything else is a line below.
  const waiting = runs.find((run) => run.status === "draft");
  const others = cancelledLast(runs.filter((run) => run !== waiting));

  return (
    <section className={compact.stack} aria-labelledby="runs-title">
      <h2 className="sr-only" id="runs-title">{text.title}</h2>
      {wagesDialog}
      {waiting ? (
        <div className={`lh-card ${compact.stack}`}>
          <div className={styles.runHead}>
            <h2 className={compact.title}>{monthOf(waiting)}</h2>
            <Badge tone={tone(waiting)}>{statusText(waiting)}</Badge>
          </div>
          {runBody(waiting)}
        </div>
      ) : null}

      {active.length === 0 ? (
        <EmptyState title={text.noEmployeesTitle} body={text.noEmployees} action={<Button variant="primary" onClick={onAddEmployee}>{text.noEmployeesAction}</Button>} />
      ) : (
        <div className={`lh-card ${compact.folds}`}>
          <details className={`lh-disclosure ${styles.flush}`} open={!waiting && next.due}>
          <summary><h3 className={compact.subtitle}>{text.new}: {formatMonth(next.period, locale)}</h3></summary>
          <form ref={formRef} noValidate onSubmit={(event) => void calculate(event)} className={styles.runForm} aria-label={text.new}>
            <fieldset className={styles.bare} disabled={calculating}>
              <div className={styles.stack}>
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
                            <span><span className="sr-only">{text.include}: </span>{employee.fullName}</span>
                          </label>
                          {missing ? (
                            <div className={styles.warnLine}>
                              <p className={styles.warnText}>{text.numbersWarning}</p>
                              <Button variant="quiet" onClick={() => onAddNumbers(employee.id)}>{copy.employees.addNumbers}<span className="sr-only"> {employee.fullName}</span></Button>
                            </div>
                          ) : null}
                          {employee.payBasis === "hourly" && included ? (
                            <Field label={`${text.hours}: ${employee.fullName}`} error={errors.hours?.[employee.id]}>
                              {(control) => <TextInput {...control} inputMode="decimal" autoComplete="off" value={form.hours[employee.id] ?? ""} onChange={(event) => change({ hours: { ...form.hours, [employee.id]: decimalPoint(event.target.value) } })} />}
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
          </details>
        </div>
      )}

      {others.length > 0 ? (
        <div className={`lh-card ${compact.folds}`}>
            {others.map((run) => (
              <details className={`lh-disclosure ${styles.run}`} key={run.id}>
                <summary>
                  <span className={styles.runSummary}>
                    <strong>{monthOf(run)}</strong>
                    <span className={compact.muted}>{fill(text.payToStaffLine, { amount: formatMoney(run.netPence) })}</span>
                    <Badge tone={tone(run)}>{statusText(run)}</Badge>
                  </span>
                </summary>
                <div className={styles.disclosureBody}>
                  <p className={compact.muted}>{run.source === "imported" ? text.imported : text.calculated}</p>
                  {runBody(run)}
                </div>
              </details>
            ))}
        </div>
      ) : null}
      <p className={compact.muted}>{copy.payments.note}</p>
    </section>
  );
}
