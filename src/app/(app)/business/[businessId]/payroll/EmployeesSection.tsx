"use client";

import { useEffect, useRef, useState } from "react";

import { parsePounds } from "@/modules/accounting/money";
import type { EmployeeView } from "@/modules/payroll/service";
import { formatMoney } from "@/ui/format";
import { Badge, Button, useKeyedSave, useSendKey, useToast } from "@/ui/primitives";

import compact from "../calendar/compact.module.css";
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
  // A save sent again is the same employee. Kept in the page only: what is sent has official numbers in it.
  const sendKey = useSendKey();
  const keyedSave = useKeyedSave(sendKey);
  const [formNumber, setFormNumber] = useState(0);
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
    const sent = await keyedSave(body, (keyed) => send("POST", "/employees", keyed), (saved) => (saved as EmployeeView).fullName);
    setAddBusy(false);
    if ("kept" in sent) {
      await reload();
      setFormNumber((number) => number + 1);
      setAddOpen(false);
      // What was corrected is put right where the person already is.
      open(sent.kept as EmployeeView, "name");
      return;
    }
    const { result } = sent;
    if (!result.ok) { setAddError(payrollErrorText(result.code, result, errorCopyOf(copy))); return; }
    await reload();
    sendKey.done();
    setFormNumber((number) => number + 1);
    setAddOpen(false);
    // The form closes with the button that had the focus: its title takes it.
    addRef.current?.querySelector<HTMLElement>("summary")?.focus();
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
      <div className={compact.tight}>
        <h2 className={compact.title} id="employees-title">{text.title}</h2>
        {employees.length === 0 ? <p className={compact.muted}>{text.empty}</p> : (
          <ul className={compact.rows}>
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
                <li className={styles.employee} id={`employee-${employee.id}`} key={employee.id}>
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
                    <div className={compact.row}>
                      <div className={compact.main}>
                        <p className={compact.name}>{employee.fullName}</p>
                        <p className={compact.muted}>{facts.join(" · ")}</p>
                      </div>
                      {numbersMissing ? <Badge tone="warning">{text.identifiersMissing}</Badge> : null}
                      {employee.isActive ? null : <Badge tone="neutral">{text.inactive}</Badge>}
                      <div className={compact.side}>
                        {numbersMissing ? <Button variant="secondary" onClick={() => open(employee, employee.tin === null ? "tin" : "ssn")}>{text.addNumbers}<span className="sr-only"> {employee.fullName}</span></Button> : null}
                        <Button variant="quiet" id={`edit-${employee.id}`} onClick={() => open(employee, "name")}>{text.edit}<span className="sr-only"> {employee.fullName}</span></Button>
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
              <EmployeeForm key={formNumber} mode="add" copy={copy} canReadIdentifiers={false} busy={addBusy} error={addError} onSubmit={(body) => void saveNew(body)} />
            </div>
          </details>
        </div>
      </div>
    </section>
  );
}
