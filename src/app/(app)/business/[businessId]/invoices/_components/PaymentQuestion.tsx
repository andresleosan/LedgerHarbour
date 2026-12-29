"use client";

import { useState } from "react";

import { messages } from "@/i18n/config";
import { formatDate, formatMoney } from "@/ui/format";
import { AmountInput, ChoiceCards, DateQuick, Field, fillText, todayIso, useCaptureText } from "@/ui/primitives";

import styles from "../[invoiceId]/capture.module.css";
import type { PaymentAnswer } from "../[invoiceId]/capture-shared";
import { ISO_DAY, penceOf, type MoneyAccount } from "../[invoiceId]/review-shared";

export interface PaymentDraft { answer: PaymentAnswer; accountId: string; paidOn: string; amount: string }
export const NO_PAYMENT: PaymentDraft = { answer: "", accountId: "", paidOn: "", amount: "" };

export interface PaymentQuestionProps {
  /** Of the radios. */
  name: string;
  value: PaymentDraft;
  /** `typed`: the owner wrote it; without it, it comes from choosing an option. */
  onChange(next: PaymentDraft, typed?: "paidOn" | "amount"): void;
  /** The ones in use are picked here. */
  accounts: readonly MoneyAccount[];
  /** There is an account in use and an open year. */
  canPayFromAccount: boolean;
  offerUnpaid: boolean;
  proposal: { paidOn: string; amount: string };
  /** The date of the invoice, or "". */
  paperDay: string;
  /** It is not in pounds. */
  foreign: boolean;
  legend?: string;
  labelledBy?: string;
  error?: string | null;
  disabled?: boolean;
  /** Offers the business's cash although there is no cash box yet, and makes it. */
  onOpenCash?(): void;
}

/** «How was it paid?», the same wherever a purchase is asked about: one option per account, not yet, or the owner's own money. */
export function PaymentQuestion({ name, value, onChange, accounts, canPayFromAccount, offerUnpaid, proposal, paperDay, foreign, legend, labelledBy, error, disabled, onOpenCash }: PaymentQuestionProps) {
  const { locale, capture } = useCaptureText();
  const active = canPayFromAccount ? accounts.filter((account) => account.isActive) : [];
  const paid = value.answer === "account" || value.answer === "cash";
  const marked = paid ? `account:${value.accountId}` : value.answer;
  const choose = (next: string) => {
    if (next === "cash:new") { onOpenCash?.(); return; }
    const account = active.find(({ id }) => next === `account:${id}`);
    if (account) onChange({ answer: account.kind === "cash" ? "cash" : "account", accountId: account.id, paidOn: value.paidOn || proposal.paidOn, amount: value.amount || proposal.amount });
    else onChange({ ...value, answer: next as PaymentAnswer, accountId: "" });
  };
  return (
    <ChoiceCards
      name={name} legend={legend} labelledBy={labelledBy} value={marked} onChange={choose} error={error} disabled={disabled}
      options={[
        ...active.map((account) => ({ value: `account:${account.id}`, label: account.name })),
        ...(onOpenCash ? [{ value: "cash:new", label: capture.paid.receiptCash }] : []),
        ...(offerUnpaid ? [{ value: "unpaid", label: messages[locale].invoices.notPaidYet }] : []),
        { value: "own", label: capture.paid.receiptOwn, description: capture.paid.ownHint },
      ]}
      after={paid ? { [marked]: <PaidDetails value={value} onChange={onChange} paperDay={paperDay} foreign={foreign} /> } : undefined}
    />
  );
}

/** When and how much, already filled in: open only when one of them is missing. */
function PaidDetails({ value, onChange, paperDay, foreign }: Pick<PaymentQuestionProps, "value" | "onChange" | "paperDay" | "foreign">) {
  const { locale, capture } = useCaptureText();
  const { paidOn, amount } = value;
  const complete = paidOn !== "" && amount !== "";
  const [startsOpen] = useState(!complete);
  const pence = penceOf(amount);
  const money = pence === null ? amount : formatMoney(pence);
  const said = !complete ? null : paidOn === todayIso() ? fillText(capture.paid.proposedToday, { amount: money }) : fillText(capture.paid.proposed, { date: ISO_DAY.test(paidOn) ? formatDate(paidOn, locale) : paidOn, amount: money });
  return (
    <div className={styles.sub}>
      {said ? <p className={styles.line}><strong>{said}</strong></p> : null}
      <details className={styles.otherCases} open={startsOpen}>
        <summary>{capture.paid.changeProposal}</summary>
        <div className={`${styles.otherCasesBody} ${styles.controlStack}`}>
          <Field label={capture.paid.dateLabel}>
            {(control) => <DateQuick {...control} value={paidOn} onChange={(next) => onChange({ ...value, paidOn: next }, "paidOn")} shortcuts={[{ label: capture.dates.sameAsInvoice, value: paperDay }, { label: capture.dates.today, value: todayIso() }]} />}
          </Field>
          <Field label={capture.paid.amountLabel} hint={foreign ? messages[locale].invoices.amountForeignHint : undefined}>
            {(control) => <AmountInput id={control.id} aria-describedby={control["aria-describedby"]} aria-invalid={control["aria-invalid"]} value={amount} onValueChange={(next) => onChange({ ...value, amount: next }, "amount")} />}
          </Field>
        </div>
      </details>
    </div>
  );
}
