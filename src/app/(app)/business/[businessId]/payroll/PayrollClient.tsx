"use client";

import { useCallback, useEffect, useState } from "react";

import { messages } from "@/i18n/config";
import type { PayRun } from "@/modules/payroll/repository";
import type { EmployeeView } from "@/modules/payroll/service";
import { ButtonLink, ErrorState, LoadingState, Notice, PageHeader } from "@/ui/primitives";
import { useUrlLocale } from "@/ui/useUrlLocale";

import type { ViewerAccess } from "../sales/access-rules";
import { EmployeesSection, type EditTarget } from "./EmployeesSection";
import { EmployerReturnSection } from "./EmployerReturnSection";
import { ImportSummarySection } from "./ImportSummarySection";
import { PayRunsSection } from "./PayRunsSection";
import type { ApiResult, Send } from "./employee-form";
import styles from "./payroll.module.css";

export function PayrollClient({ businessId, access }: { businessId: string; access: ViewerAccess }) {
  const { locale } = useUrlLocale();
  const copy = messages[locale].payroll;
  const api = `/api/businesses/${businessId}/payroll`;
  const [status, setStatus] = useState<"loading" | "ready" | "forbidden" | "error">(access.canManagePayroll ? "loading" : "forbidden");
  const [employees, setEmployees] = useState<EmployeeView[]>([]);
  const [runs, setRuns] = useState<PayRun[]>([]);
  const [editing, setEditing] = useState<EditTarget | null>(null);
  const [addRequest, setAddRequest] = useState(0);

  // Every call to the payroll API goes through here, so a request that never gets an answer is an answer too.
  const send = useCallback<Send>(async (method, path, body) => {
    try {
      const response = await fetch(`${api}${path}`, {
        method,
        headers: body === undefined ? undefined : { "Content-Type": "application/json" },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
      if (response.ok) return { ok: true, status: response.status, json: await response.json().catch(() => null) } satisfies ApiResult;
      const error = ((await response.json().catch(() => ({}))) as { error?: { code?: string; row?: number; employeeIds?: string[] } }).error;
      // The role changed while the page was open: the page says so instead of failing one button at a time.
      if (response.status === 403 && !path.endsWith("/identifiers")) setStatus("forbidden");
      return { ok: false, status: response.status, code: error?.code, row: error?.row, employeeIds: error?.employeeIds } satisfies ApiResult;
    } catch {
      return { ok: false, status: 0, code: "NETWORK" } satisfies ApiResult;
    }
  }, [api]);

  const load = useCallback(async (initial: boolean) => {
    const [employeeResult, runResult] = await Promise.all([send("GET", "/employees"), send("GET", "/runs")]);
    if (employeeResult.ok && runResult.ok) {
      setEmployees((employeeResult.json as { employees: EmployeeView[] }).employees);
      setRuns((runResult.json as { runs: PayRun[] }).runs.slice().reverse());
      setStatus("ready");
    } else if (initial) {
      setStatus((current) => (current === "forbidden" ? current : "error"));
    }
  }, [send]);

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

  return (
    <div className={styles.page}>
      <PageHeader title={copy.title} description={copy.description} />
      {status === "forbidden" ? <Notice tone="info">{copy.forbidden}</Notice> : null}
      {status === "loading" ? <LoadingState label={copy.loading} /> : null}
      {status === "error" ? <ErrorState title={copy.loadError} body={copy.loadErrorBody} retry={{ label: copy.retry, onClick: () => { setStatus("loading"); void load(true); } }} /> : null}
      {status === "ready" ? (
        <>
          <nav className={styles.jump} aria-label={copy.sections.label}>
            <ButtonLink variant="quiet" href="#runs-title">{copy.sections.runs}</ButtonLink>
            <ButtonLink variant="quiet" href="#employees-title">{copy.sections.employees}</ButtonLink>
            <ButtonLink variant="quiet" href="#return-title">{copy.sections.return}</ButtonLink>
          </nav>
          <PayRunsSection
            businessId={businessId}
            api={api}
            locale={locale}
            copy={copy}
            employees={employees}
            runs={runs}
            send={send}
            reload={reload}
            onAddNumbers={addNumbers}
            onAddEmployee={() => setAddRequest((count) => count + 1)}
          />
          <EmployeesSection copy={copy} employees={employees} canReadIdentifiers={access.canReadIdentifiers} send={send} reload={reload} editing={editing} setEditing={setEditing} addRequest={addRequest} />
          <EmployerReturnSection locale={locale} copy={copy} employees={employees} runs={runs} canReadIdentifiers={access.canReadIdentifiers} send={send} onAddNumbers={addNumbers} />
          <ImportSummarySection copy={copy} send={send} reload={reload} />
        </>
      ) : null}
    </div>
  );
}
