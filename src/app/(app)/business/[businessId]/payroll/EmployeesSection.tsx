"use client";

import { useEffect, useRef, useState } from "react";

import { parsePounds } from "@/modules/accounting/money";
import type { EmployeeView } from "@/modules/payroll/service";
import { formatMoney } from "@/ui/format";
import { Badge, Button, EmptyState, useToast } from "@/ui/primitives";

import { fill } from "../sales/money-format";
import { EmployeeForm } from "./EmployeeForm";
import { errorCopyOf, payrollErrorText, type PayrollCopy, type Send } from "./employee-form";
import styles from "./payroll.module.css";

/** Which row is open for editing, and which field gets the cursor. `tick` changes each time the same row is asked for again. */
export interface EditTarget { id: string; focus: "name" | "tin" | "ssn"; tick: number }

export interface EmployeesSectionProps {
  copy: PayrollCopy;
  employees: EmployeeView[];
  canReadIdentifiers: boolean;
  send: Send;
  reload(): Promise<void>;
  editing: EditTarget | null;
  setEditing(target: EditTarget | null): void;
  /** Changes when another part of the page asks for the Add an employee form. */
  addRequest: number;
}

const money = (text: string | null) => (text === null ? "" : formatMoney(parsePounds(text)));

export function EmployeesSection({ copy, employees, canReadIdentifiers, send, reload, editing, setEditing, addRequest }: EmployeesSectionProps) {
  const text = copy.employees;
  const toast = useToast();
  // One key per employee being added: kept across a retry and renewed after a save.
  const [employeeKey, setEmployeeKey] = useState(() => crypto.randomUUID());
  const [addOpen, setAddOpen] = useState(employees.length === 0);
  const [addBusy, setAddBusy] = useState(false);
  const [addError, setAddError] = useState<string | null>(null);
  const [editBusy, setEditBusy] = useState(false);
  const [editError, setEditError] = useState<string | null>(null);
  const addRef = useRef<HTMLDivElement>(null);
  const returnFocusTo = useRef<string | null>(null);

  useEffect(() => {
    if (addRequest === 0) return;
    setAddOpen(true);
    const frame = requestAnimationFrame(() => {
      addRef.current?.scrollIntoView({ block: "start" });
      addRef.current?.querySelector<HTMLInputElement>("input")?.focus();
    });
    return () => cancelAnimationFrame(frame);
  }, [addRequest]);

  useEffect(() => {
    if (!editing) return;
    setEditError(null);
    document.getElementById(`employee-${editing.id}`)?.scrollIntoView({ block: "start" });
  }, [editing?.id, editing?.tick]);

  useEffect(() => {
    if (editing || !returnFocusTo.current) return;
    document.getElementById(`edit-${returnFocusTo.current}`)?.focus();
    returnFocusTo.current = null;
  }, [editing]);

  const closeEdit = () => {
    if (editing) returnFocusTo.current = editing.id;
    setEditError(null);
    setEditing(null);
  };

  const announce = (saved: EmployeeView) => toast.show(saved.identifiersComplete
    ? { message: fill(text.saved, { name: saved.fullName }) }
    : { message: fill(text.savedNoNumbers, { name: saved.fullName }), tone: "info" });

  const saveNew = async (body: Record<string, unknown>) => {
    setAddBusy(true);
    setAddError(null);
    const result = await send("POST", "/employees", body);
    setAddBusy(false);
    if (!result.ok) { setAddError(payrollErrorText(result.code, result, errorCopyOf(copy))); return; }
    await reload();
    setEmployeeKey(crypto.randomUUID());
    setAddOpen(false);
    announce(result.json as EmployeeView);
  };

  const saveEdit = async (employee: EmployeeView, body: Record<string, unknown>) => {
    setEditBusy(true);
    setEditError(null);
    const result = await send("PATCH", `/employees/${encodeURIComponent(employee.id)}`, body);
    setEditBusy(false);
    if (!result.ok) { setEditError(payrollErrorText(result.code, result, errorCopyOf(copy))); return; }
    await reload();
    closeEdit();
    announce(result.json as EmployeeView);
  };

  const open = (employee: EmployeeView, focus: EditTarget["focus"]) => setEditing({ id: employee.id, focus, tick: (editing?.id === employee.id ? editing.tick : 0) + 1 });

  return (
    <section className="lh-card" aria-labelledby="employees-title">
      <div className={styles.stack}>
        <h2 className={styles.cardTitle} id="employees-title">{text.title}</h2>
        {employees.length === 0 ? <EmptyState title={text.emptyTitle} body={text.empty} /> : (
          <ul className={styles.list}>
            {employees.map((employee) => {
              const numbersMissing = !employee.identifiersComplete;
              const facts = [
                employee.payBasis === "salary" ? fill(text.salaryLine, { amount: money(employee.monthlySalary) }) : fill(text.hourlyLine, { amount: money(employee.hourlyRate) }),
                copy.methods[employee.paymentMethod],
                copy.contracts[employee.contractType],
                ...(employee.itisRatePercent === null ? [text.noNotice] : []),
              ];
              const target = editing?.id === employee.id ? editing : null;
              return (
                <li className={`lh-inset ${styles.employee}`} id={`employee-${employee.id}`} key={employee.id}>
                  {target ? (
                    <EmployeeForm
                      key={employee.id}
                      mode="edit"
                      employee={employee}
                      copy={copy}
                      canReadIdentifiers={canReadIdentifiers}
                      focus={target.focus}
                      focusTick={target.tick}
                      busy={editBusy}
                      error={editError}
                      onSubmit={(body) => void saveEdit(employee, body)}
                      onCancel={closeEdit}
                      onReveal={(id) => send("POST", `/employees/${encodeURIComponent(id)}/identifiers`)}
                    />
                  ) : (
                    <div className={styles.row}>
                      <div className={styles.rowName}>
                        <strong>{employee.fullName}</strong>
                        <div className={styles.badges}>
                          <Badge tone={numbersMissing ? "warning" : "positive"}>{numbersMissing ? text.identifiersMissing : text.identifiersOk}</Badge>
                          {employee.isActive ? null : <Badge tone="neutral">{text.inactive}</Badge>}
                        </div>
                      </div>
                      <p className={styles.facts}>{facts.map((fact) => <span className={styles.fact} key={fact}>{fact}</span>)}</p>
                      <div className="lh-row-actions">
                        <Button variant="secondary" id={`edit-${employee.id}`} onClick={() => open(employee, "name")}>{text.edit}<span className="sr-only"> {employee.fullName}</span></Button>
                        {numbersMissing ? <Button variant="primary" onClick={() => open(employee, employee.tin === null ? "tin" : "ssn")}>{text.addNumbers}<span className="sr-only"> {employee.fullName}</span></Button> : null}
                      </div>
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        )}

        <div ref={addRef} className={styles.addAnchor}>
          <details className="lh-disclosure" open={addOpen} onToggle={(event) => setAddOpen(event.currentTarget.open)}>
            <summary>{text.add}</summary>
            <div className={styles.disclosureBody}>
              <EmployeeForm key={employeeKey} mode="add" copy={copy} canReadIdentifiers={false} clientKey={employeeKey} busy={addBusy} error={addError} onSubmit={(body) => void saveNew(body)} />
            </div>
          </details>
        </div>
      </div>
    </section>
  );
}
