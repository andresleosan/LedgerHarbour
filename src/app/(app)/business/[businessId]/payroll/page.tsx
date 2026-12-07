"use client";

import Link from "next/link";
import { use, useCallback, useEffect, useState, type FormEvent } from "react";

import { messages } from "@/i18n/config";
import { formatPence } from "@/modules/accounting/money";
import type { PayRun } from "@/modules/payroll/repository";
import type { EmployeeView } from "@/modules/payroll/service";
import { ExplainLink } from "@/modules/experience/ui/ExplainLink";
import { useUrlLocale } from "@/ui/useUrlLocale";

const emptyEmployee = { fullName: "", tin: "", socialSecurityNumber: "", payBasis: "salary", amount: "", itisRatePercent: "", itisNoticeDate: "", isDirector: false, shareholdingPercent: "0", paymentMethod: "bank_transfer", contractType: "full_time" };

const pounds = (pence: number) => `£${formatPence(pence)}`;

export default function PayrollPage({ params }: { params: Promise<{ businessId: string }> }) {
  const { businessId } = use(params);
  const { locale, hrefFor } = useUrlLocale();
  const copy = messages[locale].payroll;
  const api = `/api/businesses/${businessId}/payroll`;
  const [employees, setEmployees] = useState<EmployeeView[] | null>(null);
  const [runs, setRuns] = useState<PayRun[]>([]);
  const [status, setStatus] = useState<"loading" | "ready" | "forbidden" | "error">("loading");
  const [message, setMessage] = useState("");
  const [employeeForm, setEmployeeForm] = useState(emptyEmployee);
  const [runForm, setRunForm] = useState({ period: new Date().toISOString().slice(0, 7), runDate: new Date().toISOString().slice(0, 10), included: {} as Record<string, boolean>, hours: {} as Record<string, string> });
  // One id per submission: sending it again recalculates the same draft instead of adding a run.
  const [runId, setRunId] = useState(() => crypto.randomUUID());
  // One key per employee the person is adding, kept across a retry and renewed after a save.
  const [employeeKey, setEmployeeKey] = useState(() => crypto.randomUUID());
  const [csv, setCsv] = useState("");
  const [returnMonth, setReturnMonth] = useState(new Date().toISOString().slice(0, 7));
  const [returnRows, setReturnRows] = useState<Array<Record<string, string>> | null>(null);

  const load = useCallback(async () => {
    try {
      const [employeeResponse, runResponse] = await Promise.all([fetch(`${api}/employees`), fetch(`${api}/runs`)]);
      if (employeeResponse.status === 403 || runResponse.status === 403) { setStatus("forbidden"); return; }
      if (!employeeResponse.ok || !runResponse.ok) throw new Error();
      setEmployees(((await employeeResponse.json()) as { employees: EmployeeView[] }).employees);
      setRuns(((await runResponse.json()) as { runs: PayRun[] }).runs.reverse());
      setStatus("ready");
    } catch {
      setStatus("error");
    }
  }, [api]);

  useEffect(() => { void load(); }, [load]);

  const fail = async (response: Response) => {
    const code = ((await response.json().catch(() => ({}))) as { error?: { code?: string } }).error?.code;
    setMessage(code === "PERIOD_LOCKED" ? copy.lockedError : code === "IDENTIFIERS_MISSING" ? copy.blockedError : copy.saveError);
  };

  const send = async (path: string, body: unknown, method = "POST") => {
    setMessage("");
    const response = await fetch(`${api}${path}`, { method, headers: { "Content-Type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
    if (!response.ok) { await fail(response); return false; }
    await load();
    return true;
  };

  const addEmployee = async (event: FormEvent) => {
    event.preventDefault();
    const { amount, ...rest } = employeeForm;
    const saved = await send("/employees", {
      clientKey: employeeKey,
      fullName: rest.fullName,
      tin: rest.tin || undefined,
      socialSecurityNumber: rest.socialSecurityNumber || undefined,
      payBasis: rest.payBasis,
      ...(rest.payBasis === "salary" ? { monthlySalary: amount } : { hourlyRate: amount }),
      itisRatePercent: rest.itisRatePercent || null,
      itisNoticeDate: rest.itisNoticeDate || null,
      isDirector: rest.isDirector,
      shareholdingPercent: rest.shareholdingPercent || "0",
      paymentMethod: rest.paymentMethod,
      contractType: rest.contractType,
    });
    if (saved) { setEmployeeForm(emptyEmployee); setEmployeeKey(crypto.randomUUID()); }
  };

  const createRun = async (event: FormEvent) => {
    event.preventDefault();
    const lines = (employees ?? []).filter((employee) => employee.isActive && runForm.included[employee.id]).map((employee) => ({ employeeId: employee.id, ...(employee.payBasis === "hourly" ? { hours: runForm.hours[employee.id] ?? "" } : {}) }));
    if (lines.length > 0 && await send("/runs", { payRunId: runId, period: runForm.period, runDate: runForm.runDate, lines })) setRunId(crypto.randomUUID());
  };

  const importSummary = async (event: FormEvent) => {
    event.preventDefault();
    if (await send("/imports", { period: runForm.period, runDate: runForm.runDate, csv })) { setCsv(""); setMessage(copy.import.done); }
  };

  const showReturn = async (event: FormEvent) => {
    event.preventDefault();
    setMessage("");
    const response = await fetch(`${api}/employer-return?month=${encodeURIComponent(returnMonth)}`);
    if (!response.ok) { await fail(response); setReturnRows(null); return; }
    setReturnRows(((await response.json()) as { rows: Array<Record<string, string>> }).rows);
  };

  const nameOf = (id: string) => employees?.find((employee) => employee.id === id)?.fullName ?? id;
  const statusText = (run: PayRun) => run.status === "posted" ? copy.runs.posted : run.status === "void" ? copy.runs.voidStatus : copy.runs.draft;

  return (
    <main className="operational-page settings-page">
      <div className="page-shell settings-shell money-shell">
        <Link className="page-back" href={hrefFor(`/business/${businessId}`)}>{copy.brand} / {copy.title}</Link>
        <section className="page-card" aria-labelledby="payroll-title">
          <p className="page-eyebrow">{copy.eyebrow}</p>
          <h1 className="page-title" id="payroll-title">{copy.title}</h1>
          <p className="page-description">{copy.description}</p>
          {status === "forbidden" && <p className="page-empty">{copy.forbidden}</p>}
          {status === "error" && <p className="page-error" role="alert">{copy.loadError}</p>}
          <p className="page-feedback" role="status" aria-live="polite">{message}</p>
        </section>

        {status === "ready" && employees && (
          <>
            <section className="page-card" aria-labelledby="employees-title">
              <h2 id="employees-title">{copy.employees.title}</h2>
              {employees.length === 0 ? <p className="page-empty">{copy.employees.empty}</p> : (
                <ul className="settings-items">
                  {employees.map((employee) => (
                    <li className="settings-item" key={employee.id}>
                      <strong>{employee.fullName}</strong>
                      <span> {copy.basis[employee.payBasis]} £{employee.payBasis === "salary" ? employee.monthlySalary : employee.hourlyRate}</span>
                      <span> · {employee.identifiersComplete ? copy.employees.identifiersOk : copy.employees.identifiersMissing}</span>
                      <span> · {copy.methods[employee.paymentMethod]}</span>
                      {employee.itisRatePercent === null && <span className="money-hint"> · {copy.employees.noNotice}</span>}
                    </li>
                  ))}
                </ul>
              )}
              <h3>{copy.employees.add}</h3>
              <form className="money-form" onSubmit={addEmployee}>
                <label className="money-field">{copy.employees.name}<input className="page-input" required value={employeeForm.fullName} onChange={(event) => setEmployeeForm({ ...employeeForm, fullName: event.target.value })} /></label>
                <label className="money-field">{copy.employees.tin}<input className="page-input" autoComplete="off" value={employeeForm.tin} onChange={(event) => setEmployeeForm({ ...employeeForm, tin: event.target.value })} /></label>
                <label className="money-field">{copy.employees.ssn}<input className="page-input" autoComplete="off" value={employeeForm.socialSecurityNumber} onChange={(event) => setEmployeeForm({ ...employeeForm, socialSecurityNumber: event.target.value })} /></label>
                <label className="money-field">{copy.employees.basis}
                  <select className="page-input" value={employeeForm.payBasis} onChange={(event) => setEmployeeForm({ ...employeeForm, payBasis: event.target.value })}>
                    <option value="salary">{copy.basis.salary}</option><option value="hourly">{copy.basis.hourly}</option>
                  </select>
                </label>
                <label className="money-field">{employeeForm.payBasis === "salary" ? copy.employees.salary : copy.employees.hourly}<input className="page-input" required inputMode="decimal" value={employeeForm.amount} onChange={(event) => setEmployeeForm({ ...employeeForm, amount: event.target.value })} /></label>
                <label className="money-field">{copy.employees.rate}<input className="page-input" inputMode="decimal" value={employeeForm.itisRatePercent} onChange={(event) => setEmployeeForm({ ...employeeForm, itisRatePercent: event.target.value })} /></label>
                <label className="money-field">{copy.employees.noticeDate}<input className="page-input" type="date" value={employeeForm.itisNoticeDate} onChange={(event) => setEmployeeForm({ ...employeeForm, itisNoticeDate: event.target.value })} /></label>
                <label className="money-field">{copy.employees.method}
                  <select className="page-input" value={employeeForm.paymentMethod} onChange={(event) => setEmployeeForm({ ...employeeForm, paymentMethod: event.target.value })}>
                    {(["bank_transfer", "cash", "cheque"] as const).map((method) => <option key={method} value={method}>{copy.methods[method]}</option>)}
                  </select>
                </label>
                <label className="money-field">{copy.employees.contract}
                  <select className="page-input" value={employeeForm.contractType} onChange={(event) => setEmployeeForm({ ...employeeForm, contractType: event.target.value })}>
                    {(["full_time", "part_time", "zero_hours"] as const).map((kind) => <option key={kind} value={kind}>{copy.contracts[kind]}</option>)}
                  </select>
                </label>
                <label className="money-field"><span><input type="checkbox" checked={employeeForm.isDirector} onChange={(event) => setEmployeeForm({ ...employeeForm, isDirector: event.target.checked })} /> {copy.employees.director}</span></label>
                {employeeForm.isDirector && <label className="money-field">{copy.employees.shareholding}<input className="page-input" inputMode="decimal" value={employeeForm.shareholdingPercent} onChange={(event) => setEmployeeForm({ ...employeeForm, shareholdingPercent: event.target.value })} /></label>}
                <div className="page-actions"><button className="primary-button" type="submit">{copy.employees.save}</button></div>
              </form>
            </section>

            <section className="page-card" aria-labelledby="runs-title">
              <h2 id="runs-title">{copy.runs.title}</h2>
              <p className="money-hint">{copy.payments.note}</p>
              {runs.length === 0 ? <p className="page-empty">{copy.runs.empty}</p> : (
                <ul className="settings-items">
                  {runs.map((run) => (
                    <li className="settings-item" key={run.id}>
                      <strong>{run.period}</strong> · {run.source === "imported" ? copy.runs.imported : copy.runs.calculated} · {statusText(run)}
                      <dl>
                        <div><dt>{copy.runs.gross}</dt><dd>{pounds(run.grossPence)} <ExplainLink businessId={businessId} figureKey="payroll.gross" locale={locale} /></dd></div>
                        <div><dt>{copy.runs.tax}</dt><dd>{pounds(run.itisPence)} <ExplainLink businessId={businessId} figureKey="payroll.tax" locale={locale} /></dd></div>
                        <div><dt>{copy.runs.contributions}</dt><dd>{pounds(run.primaryPence)} <ExplainLink businessId={businessId} figureKey="payroll.contributions" locale={locale} /></dd></div>
                        <div><dt>{copy.runs.employer}</dt><dd>{pounds(run.secondaryPence)} <ExplainLink businessId={businessId} figureKey="payroll.employer" locale={locale} /></dd></div>
                        <div><dt>{copy.runs.net}</dt><dd>{pounds(run.netPence)} <ExplainLink businessId={businessId} figureKey="payroll.net" locale={locale} /></dd></div>
                      </dl>
                      <ul>{run.lines.flatMap((line) => line.warnings.map((code) => <li className="money-hint" key={`${line.id}-${code}`}>{nameOf(line.employeeId)}: {copy.warnings[code]}</li>))}</ul>
                      <div className="page-actions">
                        {run.status === "draft" && <button className="primary-button" type="button" onClick={() => void send(`/runs/${encodeURIComponent(run.id)}/post`, {})}>{copy.runs.post}</button>}
                        {run.status !== "void" && <button className="tertiary-button" type="button" onClick={() => void send(`/runs/${encodeURIComponent(run.id)}/void`, {})}>{copy.runs.void}</button>}
                        {run.source === "calculated" && run.lines.map((line) => <a className="money-link" key={line.id} href={`${api}/runs/${encodeURIComponent(run.id)}/payslips/${encodeURIComponent(line.employeeId)}`}>{copy.runs.payslip}: {nameOf(line.employeeId)}</a>)}
                      </div>
                    </li>
                  ))}
                </ul>
              )}
              <h3>{copy.runs.new}</h3>
              <form className="money-form" onSubmit={createRun}>
                <label className="money-field">{copy.runs.period}<input className="page-input" type="month" required value={runForm.period} onChange={(event) => setRunForm({ ...runForm, period: event.target.value })} /></label>
                <label className="money-field">{copy.runs.payDate}<input className="page-input" type="date" required value={runForm.runDate} onChange={(event) => setRunForm({ ...runForm, runDate: event.target.value })} /></label>
                {employees.filter((employee) => employee.isActive).map((employee) => (
                  <div className="money-field" key={employee.id}>
                    <label><input type="checkbox" checked={Boolean(runForm.included[employee.id])} onChange={(event) => setRunForm({ ...runForm, included: { ...runForm.included, [employee.id]: event.target.checked } })} /> {copy.runs.include}: {employee.fullName}</label>
                    {employee.payBasis === "hourly" && <label>{copy.runs.hours}<input className="page-input" inputMode="decimal" value={runForm.hours[employee.id] ?? ""} onChange={(event) => setRunForm({ ...runForm, hours: { ...runForm.hours, [employee.id]: event.target.value } })} /></label>}
                  </div>
                ))}
                <div className="page-actions"><button className="primary-button" type="submit">{copy.runs.create}</button></div>
              </form>
            </section>

            <section className="page-card" aria-labelledby="import-title">
              <h2 id="import-title">{copy.import.title}</h2>
              <p className="page-description">{copy.import.description}</p>
              <form className="money-form" onSubmit={importSummary}>
                <label className="money-field">{copy.import.csv}<textarea className="page-input" rows={5} required value={csv} onChange={(event) => setCsv(event.target.value)} /></label>
                <div className="page-actions"><button className="secondary-button" type="submit">{copy.import.submit}</button></div>
              </form>
            </section>

            <section className="page-card" aria-labelledby="return-title">
              <h2 id="return-title">{copy.return.title}</h2>
              <p className="page-description">{copy.return.description}</p>
              <form className="money-form" onSubmit={showReturn}>
                <label className="money-field">{copy.return.month}<input className="page-input" type="month" required value={returnMonth} onChange={(event) => setReturnMonth(event.target.value)} /></label>
                <div className="page-actions"><button className="secondary-button" type="submit">{copy.return.show}</button></div>
              </form>
              {returnRows && (returnRows.length === 0 ? <p className="page-empty">{copy.return.empty}</p> : (
                <>
                  <p className="money-hint">{copy.return.maskedNote}</p>
                  {returnRows.map((row) => (
                    <dl key={row["Name"]}>
                      {Object.entries(row).filter(([, value]) => value !== "").map(([field, value]) => <div key={field}><dt>{field}</dt><dd>{value}</dd></div>)}
                    </dl>
                  ))}
                </>
              ))}
            </section>
          </>
        )}
      </div>
    </main>
  );
}
