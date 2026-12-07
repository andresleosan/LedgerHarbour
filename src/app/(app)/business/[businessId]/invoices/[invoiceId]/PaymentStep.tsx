"use client";

import Link from "next/link";
import { useEffect, useRef } from "react";

import { AmountInput, Button, Field, Notice, Select, TextInput } from "@/ui/primitives";

import moneyStyles from "../../_money/money.module.css";
import styles from "./review.module.css";
import { fill, type Copy, type MoneyAccount, type PaymentChoice } from "./review-shared";

export interface PaymentStepProps {
  copy: Copy;
  /** "approve" asks how it was paid before approving; "change" edits an approved invoice's payment. */
  step: "approve" | "change";
  choice: PaymentChoice;
  onChoice(choice: PaymentChoice): void;
  accountId: string;
  onAccountId(id: string): void;
  paidOn: string;
  onPaidOn(date: string): void;
  amount: string;
  onAmount(amount: string): void;
  accounts: MoneyAccount[];
  canPayFromAccount: boolean;
  /** The invoice is not in pounds, so the amount the bank took needs saying. */
  notInPounds: boolean;
  paymentError: string | null;
  busy: boolean;
  accountsSettingsHref: string;
  onSubmit(): void;
  onCancel(): void;
}

/** How the invoice was paid: the step before approval, and the later "Change payment" edit. */
export function PaymentStep({ copy, step, choice, onChoice, accountId, onAccountId, paidOn, onPaidOn, amount, onAmount, accounts, canPayFromAccount, notInPounds, paymentError, busy, accountsSettingsHref, onSubmit, onCancel }: PaymentStepProps) {
  const legend = useRef<HTMLLegendElement>(null);
  // The step opens right above the buttons that opened it: say so by moving focus into it.
  useEffect(() => {
    legend.current?.focus();
    legend.current?.scrollIntoView({ block: "nearest" });
  }, []);

  const radio = (value: PaymentChoice, label: string, disabled = false) => (
    <label className="lh-choice">
      <input type="radio" name="payment-choice" value={value} checked={choice === value} disabled={disabled || busy} onChange={() => onChoice(value)} />
      {label}
    </label>
  );

  return (
    <div className="lh-inset" id="payment-step">
      <div className={moneyStyles.stack}>
        <fieldset className={styles.choiceGroup} aria-describedby={paymentError ? "payment-error" : undefined}>
          <legend ref={legend} tabIndex={-1}>{copy.paymentQuestion}</legend>
          {radio("paid", copy.paidFromAccount, !canPayFromAccount)}
          {!canPayFromAccount ? <p className={moneyStyles.muted}>{copy.noAccountsHint} <Link href={accountsSettingsHref}>{copy.accountsSettingsLink}</Link></p> : null}
          {choice === "paid" ? (
            <div className={moneyStyles.stack}>
              <Field label={copy.paymentAccount}>
                {(control) => (
                  <Select {...control} value={accountId} disabled={busy} onChange={(event) => onAccountId(event.target.value)}>
                    <option value="">{copy.chooseAccount}</option>
                    {accounts.filter((account) => account.isActive).map((account) => <option key={account.id} value={account.id}>{fill(copy.accountOption, { name: account.name, kind: copy.accountKinds[account.kind] })}</option>)}
                  </Select>
                )}
              </Field>
              <Field label={copy.paymentDate}>
                {(control) => <TextInput {...control} type="date" value={paidOn} disabled={busy} onChange={(event) => onPaidOn(event.target.value)} />}
              </Field>
              <Field label={copy.amountDebited} hint={notInPounds ? copy.amountForeignHint : undefined}>
                {(control) => <AmountInput id={control.id} aria-describedby={control["aria-describedby"]} aria-invalid={control["aria-invalid"]} value={amount} disabled={busy} onValueChange={onAmount} />}
              </Field>
            </div>
          ) : null}
          {radio("unpaid", copy.notPaidYet)}
          {radio("paid_privately", copy.paidPrivately)}
          {paymentError ? <div id="payment-error"><Notice tone="error">{paymentError}</Notice></div> : null}
        </fieldset>
        <div className="lh-actions">
          <Button variant="primary" busy={busy} onClick={onSubmit}>{step === "approve" ? copy.confirmApprove : copy.savePayment}</Button>
          <Button variant="secondary" disabled={busy} onClick={onCancel}>{copy.cancel}</Button>
        </div>
      </div>
    </div>
  );
}
