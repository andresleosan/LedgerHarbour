"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";

import type { SupportedLocale } from "@/i18n/config";
import { OFFICIAL_URLS } from "@/modules/filings/kinds/official-urls";
import type { PayRun } from "@/modules/payroll/repository";
import type { EmployeeView } from "@/modules/payroll/service";
import { formatDate, formatMonth } from "@/ui/format";
import { Badge, Button, ButtonLink, CopyButton, EmptyState, Field, Notice, TextInput } from "@/ui/primitives";

import compact from "../calendar/compact.module.css";
import { Fold } from "../calendar/Fold";
import { fill, todayIso } from "../sales/money-format";
import { blockedEmployees, capital, errorCopyOf, isMonth, missingNumbers, payrollErrorText, returnDue, type PayrollCopy, type ReturnDates, type Send } from "./employee-form";
import styles from "./payroll.module.css";

/** Chosen from a list in the online return: there is nowhere to paste them. */
const FROM_A_LIST: ReadonlySet<string> = new Set(["Employment type", "More than one rate used in the month", "Class 1 or Class 2 contributions", "Licensed permission used", "Contract type"]);

export interface EmployerReturnSectionProps {
  locale: SupportedLocale;
  copy: PayrollCopy;
  employees: EmployeeView[];
  runs: PayRun[];
  dates: ReturnDates | null;
  joinedOn: string | null;
  month: string;
  setMonth(month: string): void;
  canReadIdentifiers: boolean;
  send: Send;
  onAddNumbers(employeeId: string): void;
}

export function EmployerReturnSection({ locale, copy, employees, runs, dates, joinedOn, month, setMonth, canReadIdentifiers, send, onAddNumbers }: EmployerReturnSectionProps) {
  const text = copy.return;
  const [rows, setRows] = useState<Array<Record<string, string>> | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // The ids the server named when it refused the return: the safety net for a list this page had out of date.
  const [serverIds, setServerIds] = useState<string[] | null>(null);

  const latest = useRef(0);

  useEffect(() => { setServerIds(null); }, [employees]);
  // The rows belong to one month and to the runs it had: with either changed they are asked for again.
  useEffect(() => { latest.current += 1; setRows(null); setServerIds(null); setError(null); setBusy(false); }, [month, runs]);

  const blocked = blockedEmployees(employees, runs, month);
  const listed: Array<{ key: string; employee: EmployeeView | null }> = blocked.length > 0
    ? blocked.map((employee) => ({ key: employee.id, employee }))
    : (serverIds ?? []).map((id) => ({ key: id, employee: employees.find((employee) => employee.id === id) ?? null }));
  const inMonth = (status: PayRun["status"]) => runs.some((run) => run.period === month && run.status === status);
  const waiting = inMonth("draft") && !inMonth("posted");
  const due = returnDue(dates, todayIso(), joinedOn, locale);
  const monthName = isMonth(month) ? formatMonth(month, locale) : month;

  const show = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (blocked.length > 0) return;
    const ticket = ++latest.current;
    setBusy(true);
    setError(null);
    setServerIds(null);
    const result = await send("GET", `/employer-return?month=${encodeURIComponent(month)}`);
    if (ticket !== latest.current) return;
    setBusy(false);
    if (!result.ok) {
      setRows(null);
      if (result.code === "IDENTIFIERS_MISSING") setServerIds(result.employeeIds ?? []);
      else setError(payrollErrorText(result.code, result, errorCopyOf(copy)));
      return;
    }
    setRows((result.json as { rows: Array<Record<string, string>> }).rows);
  };

  const line = (employee: EmployeeView | null): string => {
    if (!employee) return text.unknownEmployee;
    const missing = missingNumbers(employee);
    return missing === "both" ? fill(text.missingBoth, { name: employee.fullName }) : missing === "tin" ? fill(text.missingTin, { name: employee.fullName }) : missing === "ssn" ? fill(text.missingSsn, { name: employee.fullName }) : employee.fullName;
  };

  return (
    <Fold id="return" title={text.title} side={blocked.length > 0 ? <Badge tone="warning">{copy.employees.identifiersMissing}</Badge> : monthName}>
        <div>
          <p className={compact.muted}>{text.description}</p>
          {due ? <p className={compact.muted}><span className={due.late ? "lh-late" : undefined}>{due.text}</span></p> : null}
          {dates?.filedOn ? <p className={compact.muted}>{fill(copy.next.sentOn, { date: formatDate(dates.filedOn, locale) })}</p> : null}
        </div>
        <form noValidate onSubmit={(event) => void show(event)} className={compact.stack}>
          <div className={compact.bar}>
          <Field label={text.month}>
            {(control) => <TextInput {...control} type="month" value={month} onChange={(event) => setMonth(event.target.value)} />}
          </Field>
          {waiting ? null : <Button variant="secondary" type="submit" disabled={blocked.length > 0} aria-describedby={blocked.length > 0 ? "return-blocked" : undefined} busy={busy} busyLabel={copy.common.working}>{text.show}</Button>}
          </div>
          <div><ButtonLink variant="secondary" external href={OFFICIAL_URLS.employerReturn}>{text.official}</ButtonLink></div>
          {listed.length > 0 ? (
            <div id="return-blocked">
              <Notice tone="warning" title={fill(text.blockedTitle, { month: monthName })}>
                <ul className={styles.blockedList}>
                  {listed.map(({ key, employee }) => (
                    <li className={styles.blockedRow} key={key}>
                      <span>{line(employee)}</span>
                      {employee ? <Button variant="secondary" onClick={() => onAddNumbers(employee.id)}>{copy.employees.addNumbers}<span className="sr-only"> {employee.fullName}</span></Button> : null}
                    </li>
                  ))}
                </ul>
              </Notice>
            </div>
          ) : null}
          {error ? <Notice tone="error">{error}</Notice> : null}
        </form>

        {waiting ? <EmptyState title={capital(fill(text.draftTitle, { month: monthName }))} body={text.draftBody} /> : null}
        {rows ? (rows.length === 0 ? <EmptyState title={text.emptyTitle} body={text.empty} /> : (
          <div className={styles.stack}>
            <p className={styles.muted}>{text.fieldNames}{text.fieldNamesEs ? ` ${text.fieldNamesEs}` : ""}</p>
            {canReadIdentifiers ? null : <p className={styles.muted}>{text.maskedNote}</p>}
            {rows.map((row, index) => (
              <dl className={styles.returnRow} key={index}>
                {Object.entries(row).filter(([, value]) => value !== "").map(([field, value]) => (
                  <div className={styles.pair} key={field}><dt>{field}</dt><dd>{value}</dd>{value.includes("*") || FROM_A_LIST.has(field) ? null : <dd><CopyButton text={value} what={field} /></dd>}</div>
                ))}
              </dl>
            ))}
          </div>
        )) : null}
    </Fold>
  );
}
