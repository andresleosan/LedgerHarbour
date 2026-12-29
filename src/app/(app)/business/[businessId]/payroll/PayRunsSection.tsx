"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";

import { messages, type SupportedLocale } from "@/i18n/config";
import type { PayRun } from "@/modules/payroll/repository";
import type { EmployeeView } from "@/modules/payroll/service";
import { withLocale } from "@/i18n/locale";
import { formatDate, formatMoney, formatMonth } from "@/ui/format";
import { Badge, Button, ButtonLink, EmptyState, Field, focusFirstInvalid, Notice, Row, Rows, TextInput, useConfirm, useToast } from "@/ui/primitives";

import compact from "../calendar/compact.module.css";
import { FigureLink } from "../gst/FigureLink";
import { fill, todayIso } from "../sales/money-format";
import { AlreadyThere, type Already } from "./AlreadyThere";
import {
  cancelledLast,
  capital,
  decimalPoint,
  errorCopyOf,
  missingNumbers,
  monthToDo,
  payrollErrorText,
  returnDue,
  runLines,
  validateRunForm,
  type PayrollCopy,
  type ReturnDates,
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
  returns: ReadonlyMap<string, ReturnDates>;
  joinedOn: string | null;
  send: Send;
  reload(): Promise<void>;
  onAddNumbers(employeeId: string): void;
  onAddEmployee(): void;
  onShowReturn(period: string): void;
}

const FIGURES = [
  { key: "net", figure: "payroll.net", pence: (run: PayRun) => run.netPence },
  { key: "gross", figure: "payroll.gross", pence: (run: PayRun) => run.grossPence },
  { key: "tax", figure: "payroll.tax", pence: (run: PayRun) => run.itisPence },
  { key: "contributions", figure: "payroll.contributions", pence: (run: PayRun) => run.primaryPence },
  { key: "employer", figure: "payroll.employer", pence: (run: PayRun) => run.secondaryPence },
] as const;

export function PayRunsSection({ businessId, api, locale, copy, employees, runs, returns, joinedOn, send, reload, onAddNumbers, onAddEmployee, onShowReturn }: PayRunsSectionProps) {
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
  /** The runs of that month in the books which the one being added, `id`, may correct. */
  const [already, setAlready] = useState<(Already & { id: string }) | null>(null);
  const [openRuns, setOpenRuns] = useState<Record<string, boolean>>({});
  /** The run that has just gone into the books: open, with the focus on it, so what comes next is in sight. */
  const focusPosted = useRef<string | null>(null);
  /** The run whose wages the owner has just said the bank already paid: it is not told to pay them. */
  const [wagesPaid, setWagesPaid] = useState<string | null>(null);
  const formRef = useRef<HTMLFormElement>(null);

  useEffect(() => {
    if (invalidTick > 0 && formRef.current) focusFirstInvalid(formRef.current);
  }, [invalidTick]);

  useEffect(() => {
    if (!focusPosted.current) return;
    const title = document.getElementById(`run-${focusPosted.current}`)?.querySelector<HTMLElement>(".lh-row-title");
    if (!title) return;
    focusPosted.current = null;
    title.focus();
  }, [runs]);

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

  const enter = async (run: PayRun, replaces?: string[] | null) => {
    setActing({ id: run.id, action: "post" });
    setRunError(null);
    setAlready(null);
    const path = `/runs/${encodeURIComponent(run.id)}/post`;
    const answer = replaces === undefined ? {} : { replaces };
    let result = await send("POST", path, answer);
    let alreadyPaid = false;
    if (!result.ok && result.lines) {
      const paidBy = await askWages(result.lines, run);
      if (paidBy === null) { setActing(null); return; }
      alreadyPaid = paidBy.length > 0;
      result = await send("POST", path, { ...answer, paidBy });
    }
    setActing(null);
    if (!result.ok) { setRunError({ id: run.id, text: payrollErrorText(result.code, result, errorCopyOf(copy)) }); return; }
    const asked = (result.json as { already?: Already } | null)?.already;
    if (asked) { setAlready({ id: run.id, ...asked }); return; }
    const posted = result.json as PayRun;
    if (alreadyPaid) setWagesPaid(posted.id);
    setOpenRuns((current) => ({ ...current, [posted.id]: true }));
    focusPosted.current = posted.id;
    await reload();
    // Cancelling it leaves the books as they were, unless it took the place of others: those would not come back.
    const undo = replaces?.length ? undefined : { label: messages[locale].ui.common.undo, run: () => void cancel({ ...run, status: "posted" }) };
    toast.show({ message: fill(text.done.posted, { month: monthOf(run) }), action: undo });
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
    toast.show({ message: fill(run.status === "posted" ? text.done.voidedPosted : text.done.voided, { month }) });
  };

  const tone = (run: PayRun) => (run.status === "void" ? "neutral" : "warning");
  const statusText = (run: PayRun) => (run.status === "posted" ? text.posted : run.status === "void" ? text.voidStatus : text.draft);

  const newestPosted = runs.filter((run) => run.status === "posted").sort((a, b) => b.period.localeCompare(a.period))[0];
  /** What is left to do about the month of a run, when it is due; null when nothing is, or when it is not known. */
  const dueOf = (run: PayRun) => returnDue(returns.get(run.period), todayIso(), joinedOn, locale);
  const dueLabel = (due: { text: string; late: boolean }) => <span className={due.late ? "lh-late" : undefined}>{due.text}</span>;

  /** The app moves no money and sends nothing: who has just added a run is told what is theirs to do. */
  const nextSteps = (run: PayRun) => {
    const dates = returns.get(run.period);
    if (run.status !== "posted" || (dates ? dates.filedOn && dates.paidOn : run.id !== newestPosted?.id)) return null;
    const due = dueOf(run);
    const paid = dates?.paidOn ? fill(copy.next.paidOn, { date: formatDate(dates.paidOn, locale) }) : due ? dueLabel(due) : undefined;
    const month = runs.filter((other) => other.status === "posted" && other.period === run.period);
    const tax = month.reduce((sum, other) => sum + other.itisPence, 0);
    const social = month.reduce((sum, other) => sum + other.primaryPence + other.secondaryPence, 0);
    return (
      <div className={compact.tight}>
        <h3 className={compact.subtitle} id={`next-${run.id}`}>{copy.next.title}</h3>
        <Rows labelledBy={`next-${run.id}`}>
          {run.id === wagesPaid ? null : <Row title={copy.next.staff} amount={formatMoney(run.netPence)} below={run.lines.length > 1 ? (
            <dl className={styles.people}>{run.lines.map((line) => <div key={line.id}><dt>{nameOf(line.employeeId)}</dt><dd>{formatMoney(line.netPence)}</dd></div>)}</dl>
          ) : undefined} />}
          {tax === 0 ? null : <Row title={copy.next.tax} detail={paid} amount={formatMoney(tax)} />}
          {social === 0 ? null : <Row title={copy.next.social} detail={paid} amount={formatMoney(social)} />}
          <Row title={copy.next.return} detail={dates?.filedOn ? fill(copy.next.sentOn, { date: formatDate(dates.filedOn, locale) }) : due ? dueLabel(due) : undefined} onSelect={() => onShowReturn(run.period)} />
        </Rows>
        <div><ButtonLink variant="quiet" href={withLocale(`/business/${businessId}/filings`, "", locale)}>{copy.next.mark}</ButtonLink></div>
      </div>
    );
  };

  const runBody = (run: PayRun) => {
    const warnings = run.lines.flatMap((line) => line.warnings.map((code) => ({ key: `${line.id}-${code}`, text: `${nameOf(line.employeeId)}: ${copy.warnings[code]}` })));
    const busyHere = acting?.id === run.id ? acting.action : null;
    return (
      <div className={compact.stack}>
        {nextSteps(run)}
        <dl className={styles.figures}>
          {FIGURES.map(({ key, figure, pence }) => (
            <div className={key === "net" ? styles.net : undefined} key={key}>
              <dt>{text[key]}</dt>
              <dd><FigureLink businessId={businessId} figureKey={figure} pence={pence(run)} locale={locale} context={text[key]} /></dd>
            </div>
          ))}
        </dl>
        {warnings.length > 0 ? (
          <Notice tone="warning"><ul className={styles.plain}>{warnings.map((warning) => <li key={warning.key}>{warning.text}</li>)}</ul></Notice>
        ) : null}
        {already?.id === run.id ? <AlreadyThere already={already} text={text.already} many={copy.alreadyMany} locale={locale} onAnswer={(replaces) => void enter(run, replaces)} /> : null}
        {runError?.id === run.id ? <Notice tone="error">{runError.text}</Notice> : null}
        {run.status === "draft" && already?.id !== run.id ? (
          <div className="lh-actions">
            <Button variant="primary" busy={busyHere === "post"} busyLabel={copy.common.working} disabled={acting !== null} onClick={() => void enter(run)}>{text.post}</Button>
          </div>
        ) : null}
        {run.source === "calculated" && run.lines.length > 0 ? (
          <div>
            <h3 className={compact.subtitle}>{text.payslips}</h3>
            <ul className={styles.payslips}>
              {run.lines.map((line) => (
                <li key={line.id}>
                  <ButtonLink variant="quiet" target="_blank" rel="noopener" href={`${api}/runs/${encodeURIComponent(run.id)}/payslips/${encodeURIComponent(line.employeeId)}`}>
                    <span className="sr-only">{text.payslip}: </span>{nameOf(line.employeeId)}<span className="sr-only"> {copy.common.opensNewTab}</span>
                  </ButtonLink>
                </li>
              ))}
            </ul>
          </div>
        ) : null}
        {run.status !== "void" ? (
          <div><Button variant="quiet" busy={busyHere === "void"} busyLabel={copy.common.working} disabled={acting !== null} onClick={() => void cancel(run)}>{text.void}</Button></div>
        ) : null}
      </div>
    );
  };

  // What is waiting to go into the books comes first; everything else is a line below.
  const waiting = runs.find((run) => run.status === "draft");
  const others = cancelledLast(runs.filter((run) => run !== waiting));
  const waitingDue = waiting ? dueOf(waiting) : null;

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
          {waitingDue ? <p className={waitingDue.late ? "lh-late" : compact.muted}>{fill(text.dueLine, { due: waitingDue.text })}</p> : null}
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
          <Rows labelledBy="runs-title">
            {others.map((run) => {
              const due = run.status === "posted" ? dueOf(run) : null;
              return (
                <Row
                  key={run.id}
                  id={`run-${run.id}`}
                  title={<>{capital(monthOf(run))}{run.status === "posted" ? <span className="sr-only"> {statusText(run)}</span> : null}</>}
                  detail={<>{text.net}{due ? <> · {dueLabel(due)}</> : null}</>}
                  amount={formatMoney(run.netPence)}
                  badge={run.status === "posted" ? undefined : <Badge tone={tone(run)}>{statusText(run)}</Badge>}
                  open={openRuns[run.id] ?? false}
                  onToggle={(open) => setOpenRuns((current) => ({ ...current, [run.id]: open }))}
                >
                  {run.source === "imported" ? <p className={compact.muted}>{text.imported}</p> : null}
                  {runBody(run)}
                </Row>
              );
            })}
          </Rows>
        </div>
      ) : null}
    </section>
  );
}
