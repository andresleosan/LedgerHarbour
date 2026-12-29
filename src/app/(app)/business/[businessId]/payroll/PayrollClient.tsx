"use client";

import { useCallback, useEffect, useState } from "react";

import { messages } from "@/i18n/config";
import type { FilingRow } from "@/modules/filings/service";
import type { PayRun } from "@/modules/payroll/repository";
import type { WageLine } from "@/modules/payroll/wage-payments";
import type { EmployeeView } from "@/modules/payroll/service";
import { ErrorState, LoadingState, Notice, PageHeader } from "@/ui/primitives";
import { useUrlLocale } from "@/ui/useUrlLocale";

import compact from "../calendar/compact.module.css";
import { goToSection } from "../calendar/Fold";
import { standingRecord } from "../filings/rows";
import type { ViewerAccess } from "../sales/access-rules";
import { todayIso } from "../sales/money-format";
import { EmployeesSection, type EditTarget } from "./EmployeesSection";
import { EmployerReturnSection } from "./EmployerReturnSection";
import { ImportSummarySection } from "./ImportSummarySection";
import { PayRunsSection } from "./PayRunsSection";
import type { ApiResult, ReturnDates, Send } from "./employee-form";

export function PayrollClient({ businessId, access, joinedOn }: { businessId: string; access: ViewerAccess; /** The day the business came in: what was due before is not called overdue. */ joinedOn: string | null }) {
  const { locale } = useUrlLocale();
  const copy = messages[locale].payroll;
  const api = `/api/businesses/${businessId}/payroll`;
  const [status, setStatus] = useState<"loading" | "ready" | "forbidden" | "error">(access.canManagePayroll ? "loading" : "forbidden");
  const [employees, setEmployees] = useState<EmployeeView[]>([]);
  const [runs, setRuns] = useState<PayRun[]>([]);
  const [editing, setEditing] = useState<EditTarget | null>(null);
  const [addRequest, setAddRequest] = useState(0);
  /** The employer return of each month, by "YYYY-MM": empty when it could not be read, and then no date is shown. */
  const [returns, setReturns] = useState<ReadonlyMap<string, ReturnDates>>(new Map());
  const [pickedMonth, setPickedMonth] = useState<string | null>(null);

  // Every call to the payroll API goes through here, so a request that never gets an answer is an answer too.
  const send = useCallback<Send>(async (method, path, body) => {
    try {
      const response = await fetch(`${api}${path}`, {
        method,
        headers: body === undefined ? undefined : { "Content-Type": "application/json" },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
      if (response.ok) return { ok: true, status: response.status, json: await response.json().catch(() => null) } satisfies ApiResult;
      const { error, lines } = (await response.json().catch(() => ({}))) as { error?: { code?: string; row?: number; employeeIds?: string[]; saved?: unknown }; lines?: WageLine[] };
      // The role changed while the page was open: the page says so instead of failing one button at a time.
      if (response.status === 403 && !path.endsWith("/identifiers")) setStatus("forbidden");
      return { ok: false, status: response.status, code: error?.code, row: error?.row, employeeIds: error?.employeeIds, saved: error?.saved, lines } satisfies ApiResult;
    } catch {
      return { ok: false, status: 0, code: "NETWORK" } satisfies ApiResult;
    }
  }, [api]);

  const loadReturns = useCallback(async () => {
    try {
      const response = await fetch(`/api/businesses/${businessId}/filings`);
      if (!response.ok) return;
      const { rows } = await response.json() as { rows: FilingRow[] };
      setReturns(new Map(rows.filter((row) => row.kind === "employer_return").map((row) => [row.periodKey, { dueDate: row.dueDate, ...standingRecord({ status: row.obligationStatus, filedOn: row.filedOn, paidOn: row.paidOn }) }])));
    } catch { /* The dates only help: the page works without them. */ }
  }, [businessId]);

  const load = useCallback(async (initial: boolean) => {
    const [employeeResult, runResult] = await Promise.all([send("GET", "/employees"), send("GET", "/runs")]);
    if (employeeResult.ok && runResult.ok) {
      setEmployees((employeeResult.json as { employees: EmployeeView[] }).employees);
      setRuns((runResult.json as { runs: PayRun[] }).runs.slice().reverse());
      setStatus("ready");
      void loadReturns();
    } else if (initial) {
      setStatus((current) => (current === "forbidden" ? current : "error"));
    }
  }, [send, loadReturns]);

  useEffect(() => {
    if (!access.canManagePayroll) return;
    void load(true);
  }, [access.canManagePayroll, load]);

  const reload = useCallback(() => load(false), [load]);

  const addNumbers = (employeeId: string) => {
    const employee = employees.find((candidate) => candidate.id === employeeId);
    if (!employee) return;
    setEditing((current) => ({ id: employeeId, focus: employee.tin === null ? "tin" : "ssn", tick: (current?.id === employeeId ? current.tick : 0) + 1 }));
  };

  // The month to declare is the last one in the books, unless another was chosen.
  const returnMonth = pickedMonth ?? runs.filter((run) => run.status === "posted").map((run) => run.period).sort().at(-1) ?? todayIso().slice(0, 7);
  const showReturn = (period: string) => { setPickedMonth(period); goToSection("return"); };

  return (
    <div className="lh-page">
      <PageHeader title={copy.title} description={copy.description} />
      {status === "forbidden" ? <Notice tone="info">{copy.forbidden}</Notice> : null}
      {status === "loading" ? <LoadingState label={copy.loading} /> : null}
      {status === "error" ? <ErrorState title={copy.loadError} body={copy.loadErrorBody} retry={{ label: copy.retry, onClick: () => { setStatus("loading"); void load(true); } }} /> : null}
      {status === "ready" ? (
        <>
          {employees.length === 0 && runs.length === 0 ? null : <PayRunsSection
            businessId={businessId}
            api={api}
            locale={locale}
            copy={copy}
            employees={employees}
            runs={runs}
            returns={returns}
            joinedOn={joinedOn}
            send={send}
            reload={reload}
            onAddNumbers={addNumbers}
            onShowReturn={showReturn}
            onAddEmployee={() => setAddRequest((count) => count + 1)}
          />}
          {employees.length === 0 && runs.length === 0 ? null : <div className={`lh-card ${compact.folds}`}>
            <EmployerReturnSection locale={locale} copy={copy} employees={employees} runs={runs} dates={returns.get(returnMonth) ?? null} joinedOn={joinedOn} month={returnMonth} setMonth={setPickedMonth} canReadIdentifiers={access.canReadIdentifiers} send={send} onAddNumbers={addNumbers} />
          </div>}
          <EmployeesSection copy={copy} employees={employees} canReadIdentifiers={access.canReadIdentifiers} send={send} reload={reload} editing={editing} setEditing={setEditing} addRequest={addRequest} />
          <div className={`lh-card ${compact.folds}`}>
            <ImportSummarySection copy={copy} locale={locale} send={send} reload={reload} />
          </div>
        </>
      ) : null}
    </div>
  );
}
