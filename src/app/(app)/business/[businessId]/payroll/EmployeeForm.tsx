"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";

import type { EmployeeView } from "@/modules/payroll/service";
import { AmountInput, Button, Field, focusFirstInvalid, FormStep, FormSteps, Notice, Select, TextInput, useFormSteps, WhereToFind, withFields } from "@/ui/primitives";

import { fill } from "../sales/money-format";
import {
  emptyEmployeeForm,
  employeeBody,
  formFromEmployee,
  validateEmployeeForm,
  type ApiResult,
  type EmployeeFieldKey,
  type EmployeeFormState,
  type PayrollCopy,
} from "./employee-form";
import styles from "./payroll.module.css";

export interface EmployeeFormProps {
  mode: "add" | "edit";
  employee?: EmployeeView;
  copy: PayrollCopy;
  canReadIdentifiers: boolean;
  /** Edit mode only: the field that gets the cursor when the form opens. */
  focus?: "name" | "tin" | "ssn";
  /** Changes when the same open form is asked to move the cursor again. */
  focusTick?: number;
  /** Add mode only: the key that makes a repeated save return the same employee. */
  clientKey?: string;
  busy: boolean;
  error: string | null;
  onSubmit(body: Record<string, unknown>): void;
  onCancel?(): void;
  /** Asks the server for the two full numbers (audited). Called only when the person taps the button. */
  onReveal?(employeeId: string): Promise<ApiResult>;
}

type Errors = Partial<Record<EmployeeFieldKey, string>>;
type RevealState = "idle" | "busy" | "forbidden" | "failed";

export function EmployeeForm({ mode, employee, copy, canReadIdentifiers, focus, focusTick, clientKey, busy, error, onSubmit, onCancel, onReveal }: EmployeeFormProps) {
  const text = copy.employees;
  const [form, setForm] = useState<EmployeeFormState>(() => (employee ? formFromEmployee(employee) : emptyEmployeeForm()));
  const [errors, setErrors] = useState<Errors>({});
  const [submitted, setSubmitted] = useState(false);
  const [invalidTick, setInvalidTick] = useState(0);
  // Held here only while the form is open: never written into an input, dropped when the form closes.
  const [revealed, setRevealed] = useState<{ tin: string | null; socialSecurityNumber: string | null } | null>(null);
  const [revealState, setRevealState] = useState<RevealState>("idle");
  const formRef = useRef<HTMLFormElement>(null);
  const nameRef = useRef<HTMLInputElement>(null);
  const tinRef = useRef<HTMLInputElement>(null);
  const ssnRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!focus) return;
    ({ name: nameRef, tin: tinRef, ssn: ssnRef })[focus].current?.focus();
  }, [focus, focusTick]);

  useEffect(() => {
    if (invalidTick > 0 && formRef.current) focusFirstInvalid(formRef.current);
  }, [invalidTick]);

  const flow = useFormSteps({
    steps: withFields(text.steps, ["fullName"], [], ["amount"], ["rate", "noticeDate"], [], ["shareholding"]),
    formRef,
    errors,
    validate: () => validateEmployeeForm(form, text.validation),
    onErrors: setErrors,
    enabled: mode === "add",
  });

  const change = (patch: Partial<EmployeeFormState>) => {
    const next = { ...form, ...patch };
    setForm(next);
    if (submitted) setErrors(validateEmployeeForm(next, text.validation));
  };

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const found = validateEmployeeForm(form, text.validation);
    setSubmitted(true);
    setErrors(found);
    if (Object.keys(found).length > 0) { setInvalidTick((tick) => tick + 1); return; }
    onSubmit(employeeBody(form, employee ?? null, clientKey ?? null));
  };

  const reveal = async () => {
    if (!employee || !onReveal) return;
    setRevealState("busy");
    const result = await onReveal(employee.id);
    if (result.ok) {
      setRevealed(result.json as { tin: string | null; socialSecurityNumber: string | null });
      setRevealState("idle");
    } else setRevealState(result.status === 403 ? "forbidden" : "failed");
  };

  const onFile = (masked: string | null, plain: string | null | undefined) =>
    masked === null ? text.numbersHint : `${fill(text.onFile, { value: plain ?? masked })}. ${text.keepStored}`;
  const hasNumber = employee !== undefined && (employee.tin !== null || employee.socialSecurityNumber !== null);
  const canReveal = mode === "edit" && canReadIdentifiers && hasNumber && revealed === null && onReveal !== undefined;

  return (
    <form ref={formRef} noValidate onSubmit={flow.onSubmit(submit)} className={styles.employeeForm} aria-label={mode === "edit" && employee ? fill(text.editFor, { name: employee.fullName }) : text.add}>
      <fieldset className={styles.bare} disabled={busy}>
        <FormSteps
          flow={flow}
          end={(
            <>
              {error ? <Notice tone="error">{error}</Notice> : null}
              <div className="lh-actions">
                <Button variant="primary" type="submit" busy={busy} busyLabel={copy.common.working}>{mode === "edit" ? text.saveChanges : text.save}</Button>
                {mode === "edit" && onCancel ? <Button variant="secondary" onClick={onCancel}>{text.cancel}</Button> : null}
              </div>
            </>
          )}
        >
          <div className={styles.formGrid}>
            <FormStep n={0}>
              <div className={styles.full}>
                <Field label={text.name} error={errors.fullName}>
                  {(control) => <TextInput {...control} ref={nameRef} value={form.fullName} maxLength={200} autoComplete="off" onChange={(event) => change({ fullName: event.target.value })} />}
                </Field>
              </div>
            </FormStep>

            <FormStep n={1}>
              <Field label={text.tin} hint={onFile(employee?.tin ?? null, revealed?.tin)}>
                {(control) => <TextInput {...control} ref={tinRef} value={form.tin} maxLength={40} autoComplete="off" autoCapitalize="characters" spellCheck={false} onChange={(event) => change({ tin: event.target.value })} />}
              </Field>
              <Field label={text.ssn} hint={onFile(employee?.socialSecurityNumber ?? null, revealed?.socialSecurityNumber)}>
                {(control) => <TextInput {...control} ref={ssnRef} value={form.socialSecurityNumber} maxLength={40} autoComplete="off" autoCapitalize="characters" spellCheck={false} onChange={(event) => change({ socialSecurityNumber: event.target.value })} />}
              </Field>

              {mode === "add" ? <div className={styles.full}><WhereToFind text={text.numbersWhere} subject={text.steps[1].title} /></div> : null}
              {canReveal || revealState === "forbidden" || revealState === "failed" ? (
                <div className={`${styles.full} ${styles.reveal}`}>
                  {canReveal ? <Button variant="quiet" busy={revealState === "busy"} busyLabel={copy.common.working} onClick={() => void reveal()}>{text.reveal}</Button> : null}
                  {canReveal ? <p className="lh-field-hint">{text.revealHint}</p> : null}
                  {revealState === "forbidden" ? <Notice tone="info">{text.revealForbidden}</Notice> : null}
                  {revealState === "failed" ? <Notice tone="error">{text.revealFailed}</Notice> : null}
                </div>
              ) : null}
            </FormStep>

            <FormStep n={2}>
              <Field label={text.basis}>
                {(control) => (
                  <Select {...control} value={form.payBasis} onChange={(event) => change({ payBasis: event.target.value as EmployeeFormState["payBasis"] })}>
                    <option value="salary">{copy.basis.salary}</option>
                    <option value="hourly">{copy.basis.hourly}</option>
                  </Select>
                )}
              </Field>
              <Field label={form.payBasis === "salary" ? text.salary : text.hourly} error={errors.amount}>
                {(control) => <AmountInput {...control} value={form.amount} onValueChange={(amount) => change({ amount })} />}
              </Field>
            </FormStep>

            <FormStep n={3}>
              <Field label={text.rate} error={errors.rate}>
                {(control) => <TextInput {...control} value={form.itisRatePercent} inputMode="decimal" autoComplete="off" onChange={(event) => change({ itisRatePercent: event.target.value })} />}
              </Field>
              <Field label={text.noticeDate} error={errors.noticeDate}>
                {(control) => <TextInput {...control} type="date" value={form.itisNoticeDate} onChange={(event) => change({ itisNoticeDate: event.target.value })} />}
              </Field>

              <div className={styles.full}><WhereToFind text={text.taxWhere} subject={text.steps[3].title} /></div>
            </FormStep>

            <FormStep n={4}>
              <Field label={text.method}>
                {(control) => (
                  <Select {...control} value={form.paymentMethod} onChange={(event) => change({ paymentMethod: event.target.value as EmployeeFormState["paymentMethod"] })}>
                    {(["bank_transfer", "cash", "cheque"] as const).map((method) => <option key={method} value={method}>{copy.methods[method]}</option>)}
                  </Select>
                )}
              </Field>
              <Field label={text.contract}>
                {(control) => (
                  <Select {...control} value={form.contractType} onChange={(event) => change({ contractType: event.target.value as EmployeeFormState["contractType"] })}>
                    {(["full_time", "part_time", "zero_hours"] as const).map((kind) => <option key={kind} value={kind}>{copy.contracts[kind]}</option>)}
                  </Select>
                )}
              </Field>
            </FormStep>

            <FormStep n={5}>
              <div className={styles.full}>
                <label className="lh-choice"><input type="checkbox" checked={form.isDirector} onChange={(event) => change({ isDirector: event.target.checked })} /><span>{text.director}</span></label>
              </div>
              {form.isDirector ? (
                <div className={styles.full}>
                  <Field label={text.shareholding} error={errors.shareholding}>
                    {(control) => <TextInput {...control} value={form.shareholdingPercent} inputMode="decimal" autoComplete="off" onChange={(event) => change({ shareholdingPercent: event.target.value })} />}
                  </Field>
                </div>
              ) : null}
              {mode === "edit" ? (
                <div className={styles.full}>
                  <label className="lh-choice"><input type="checkbox" checked={form.isActive} onChange={(event) => change({ isActive: event.target.checked })} /><span>{text.stillPaid}</span></label>
                  <p className="lh-field-hint">{text.stillPaidHint}</p>
                </div>
              ) : null}
            </FormStep>
          </div>
        </FormSteps>
      </fieldset>
    </form>
  );
}
