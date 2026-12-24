"use client";

import Link from "next/link";
import { useEffect, useRef, type ReactNode } from "react";

import type { AccountHeading, HeadingGroup } from "@/modules/accounting/heading-service";
import type { FinancialYear } from "@/modules/accounting/money-repository";
import type { MoneyAccountWithOpening } from "@/modules/accounting/money-service";
import { AmountInput, Button, Field, Notice, Select, TextInput, focusFirstInvalid } from "@/ui/primitives";

import { CategorySelect } from "../_money/CategorySelect";
import styles from "../_money/money.module.css";
import local from "./movements.module.css";
import { KINDS, type Copy, type Errors, type Form, type Kind } from "./movements-shared";

export interface MovementFormProps {
  prefix: "new" | "edit";
  target: Form;
  update: (patch: Partial<Form>) => void;
  fields: Errors;
  busy: boolean;
  year: FinancialYear | null;
  accounts: MoneyAccountWithOpening[];
  /** Headings already filtered by the caller. */
  headings: AccountHeading[];
  groupLabels: Record<HeadingGroup, string>;
  suggestion: string | null;
  copy: Copy;
  onSubmit: () => void;
  onCancel?: () => void;
  /** Where an invoice or a receipt is uploaded: what was paid goes in with its paper. */
  uploadHref?: string;
  /** Another action beside the form's own. */
  extra?: ReactNode;
}

/** The add and edit form of a movement: one kind choice, then the controls that kind needs. */
export function MovementForm({ prefix, target, update, fields, busy, year, accounts, headings, groupLabels, suggestion, copy, onSubmit, onCancel, uploadHref, extra }: MovementFormProps) {
  const formRef = useRef<HTMLFormElement>(null);
  const transfer = target.kind === "transfer";
  const kinds: Kind[] = prefix === "new" ? KINDS : transfer ? [] : KINDS.filter((kind) => kind !== "transfer");

  // A submit that found errors puts the keyboard on the first control that is wrong.
  useEffect(() => {
    if (Object.keys(fields).length > 0 && formRef.current) focusFirstInvalid(formRef.current);
  }, [fields]);

  const chooseKind = (kind: Kind) => update({ kind, ...((kind === "transfer") !== transfer ? { headingId: kind === "transfer" ? suggestion ?? "" : "" } : {}) });
  const accountField = (name: "accountId" | "toAccountId", label: string) => (
    <Field label={label} error={fields[name]}>
      {(control) => (
        <Select {...control} value={target[name]} disabled={busy} onChange={(event) => update({ [name]: event.target.value })}>
          <option value="">{copy.chooseAccount}</option>
          {accounts.map((account) => <option key={account.id} value={account.id}>{account.name}</option>)}
        </Select>
      )}
    </Field>
  );

  return (
    <form ref={formRef} className={styles.rowForm} data-movement-form={prefix} noValidate onSubmit={(event) => { event.preventDefault(); onSubmit(); }}>
      {kinds.length > 0 && (
        <fieldset className={local.kinds}>
          <legend>{copy.kindLabel}</legend>
          {kinds.map((kind, index) => (
            <label className="lh-choice" key={kind}>
              <input type="radio" name={`${prefix}-kind`} value={kind} checked={target.kind === kind} disabled={busy} aria-invalid={index === 0 && fields.kind ? true : undefined} onChange={() => chooseKind(kind)} />
              {copy.kinds[kind]}
            </label>
          ))}
          {fields.kind ? <p className="lh-field-error" role="alert"><span>{fields.kind}</span></p> : null}
          {uploadHref && <p className={local.upload}>{copy.paidSomething} <Link href={uploadHref}>{copy.paidLink}</Link></p>}
        </fieldset>
      )}
      {target.kind && (
        <>
          {transfer ? <div className={styles.grid2}>{accountField("accountId", copy.from)}{accountField("toAccountId", copy.to)}</div> : accountField("accountId", copy.account)}
          <div className={`${styles.grid2} ${local.pair}`}>
            <Field label={copy.date} error={fields.date}>
              {(control) => <TextInput {...control} type="date" required min={year?.startDate} max={year?.endDate} value={target.date} disabled={busy} onChange={(event) => update({ date: event.target.value })} />}
            </Field>
            <Field label={copy.amount} hint={transfer ? copy.amountHintTransfer : target.kind === "in" ? copy.amountHintIn : copy.amountHintOut} error={fields.amount}>
              {(control) => <AmountInput {...control} value={target.amount} disabled={busy} onValueChange={(amount) => update({ amount })} />}
            </Field>
          </div>
          <Field label={copy.code} hint={transfer ? copy.transferCodeHint : copy.categoryHint} error={fields.headingId}>
            {(control) => <CategorySelect {...control} value={target.headingId} headings={headings} groupLabels={groupLabels} placeholder={copy.chooseCode} disabled={busy} onChange={(headingId) => update({ headingId })} />}
          </Field>
          <Field label={copy.narrative} optional={transfer} error={fields.narrative}>
            {(control) => <TextInput {...control} value={target.narrative} maxLength={200} autoComplete="off" disabled={busy} onChange={(event) => update({ narrative: event.target.value })} />}
          </Field>
        </>
      )}
      {fields.form ? <Notice tone="error">{fields.form}</Notice> : null}
      <div className="lh-actions">
        {target.kind && <Button type="submit" variant="primary" busy={busy}>{prefix === "edit" ? copy.saveChanges : transfer ? copy.saveTransfer : copy.save}</Button>}
        {onCancel && <Button variant="secondary" disabled={busy} onClick={onCancel}>{copy.cancel}</Button>}
        {extra}
      </div>
    </form>
  );
}
