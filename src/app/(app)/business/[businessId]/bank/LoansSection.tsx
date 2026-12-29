"use client";

import Link from "next/link";
import { useState, type FormEvent } from "react";

import { withLocale } from "@/i18n/locale";
import { formatPence } from "@/modules/accounting/money";
import type { LoanWithBalance } from "@/modules/bank/loans";
import { formatDate, formatMoney } from "@/ui/format";
import { AmountInput, Badge, Button, ButtonLink, Field, FormStep, FormSteps, LoadingState, Notice, Select, TextInput, useConfirm, useFormSteps, useSendKey, useToast, withFields } from "@/ui/primitives";
import { useUiText } from "@/ui/primitives/use-ui-text";

import type { RepaymentLine } from "@/app/api/businesses/[businessId]/bank/loans/repayment-lines/repayment-lines";
import styles from "../_money/money.module.css";
import { Disclosure, LoadGate } from "./bank-ui";
import { errorText, fill, send, today, typedPounds, useFocusOnErrors, useLoad, type Ctx, type Load } from "./bank-shared";

const isOwed = (loan: LoanWithBalance) => loan.isActive && loan.outstandingPence > 0;

function AddLoanForm({ ctx, noLoans, onAdded }: { ctx: Ctx; noLoans: boolean; onAdded: () => void }) {
  const { copy } = ctx;
  const text = copy.loans;
  const toast = useToast();
  const [lender, setLender] = useState("");
  const [amount, setAmount] = useState("");
  const [drawnOn, setDrawnOn] = useState(today);
  const [busy, setBusy] = useState(false);
  const [fields, setFields] = useState<{ lender?: string; amount?: string; date?: string }>({});
  const [error, setError] = useState("");
  const formRef = useFocusOnErrors(fields);
  const sendKey = useSendKey(`loan:${ctx.businessId}`);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    const principalPence = typedPounds(amount);
    const next: typeof fields = {};
    if (!lender.trim()) next.lender = text.lenderInvalid;
    if (principalPence === null || principalPence <= 0) next.amount = text.amountInvalid;
    if (!drawnOn) next.date = text.dateInvalid;
    setFields(next); setError("");
    if (Object.keys(next).length > 0 || principalPence === null) return;
    setBusy(true);
    const body = { lender: lender.trim(), principalPence, drawnOn };
    const result = await send(ctx, `${ctx.api}/bank/loans`, "POST", { clientKey: sendKey.of(body), ...body });
    if (result.ok) { sendKey.done(); toast.show({ message: text.added }); setLender(""); setAmount(""); formRef.current?.closest("details")?.querySelector<HTMLElement>("summary")?.focus(); onAdded(); }
    else if (result.code === "INVALID_LOAN") setFields({ lender: errorText(copy, result.code) });
    else setError(errorText(copy, result.code));
    setBusy(false);
  };

  const form = (
      <form className={`${styles.rowForm} ${styles.narrow}`} ref={formRef} onSubmit={(event) => void submit(event)} noValidate>
        <Field label={text.lender} error={fields.lender}>
          {(control) => <TextInput {...control} maxLength={120} value={lender} disabled={busy} onChange={(event) => setLender(event.target.value)} />}
        </Field>
        <div className={styles.grid2}>
          <Field label={text.amount} error={fields.amount}>
            {(control) => <AmountInput {...control} value={amount} onValueChange={setAmount} disabled={busy} />}
          </Field>
          <Field label={text.drawnOn} error={fields.date}>
            {(control) => <TextInput {...control} type="date" value={drawnOn} disabled={busy} onChange={(event) => setDrawnOn(event.target.value)} />}
          </Field>
        </div>
        {error ? <Notice tone="error">{error}</Notice> : null}
        <div className="lh-actions"><Button type="submit" variant="primary" busy={busy}>{text.add}</Button></div>
      </form>
  );
  // The first one needs no button to open its form.
  return noLoans ? form : <Disclosure headingId="bank-add-loan-title" title={text.addTitle} level={3} forceOpen={Object.keys(fields).length > 0 || error !== ""}>{form}</Disclosure>;
}

type RepayFields = { loan?: string; line?: string; capital?: string; interest?: string };

function RepaymentForm({ ctx, loans, lines, multipleAccounts, onRecorded }: { ctx: Ctx; loans: LoanWithBalance[]; lines: Load<RepaymentLine[]>; multipleAccounts: boolean; onRecorded: () => void }) {
  const { copy } = ctx;
  const text = copy.loans;
  const toast = useToast();
  const confirm = useConfirm();
  const { ui } = useUiText();
  // With one loan to pay there is nothing to choose.
  const [picked, setLoanId] = useState("");
  const [lineId, setLineId] = useState("");
  const [capital, setCapital] = useState("");
  const [interest, setInterest] = useState("");
  const [touched, setTouched] = useState(false);
  const [saved, setSaved] = useState(0);
  const [busy, setBusy] = useState(false);
  const [fields, setFields] = useState<RepayFields>({});
  const [error, setError] = useState("");
  const formRef = useFocusOnErrors(fields);

  const all = lines.data ?? [];
  const line = all.find((entry) => entry.movementId === lineId) ?? null;
  const onlyLoan = loans.filter(isOwed).length === 1 ? loans.find(isOwed)!.id : "";
  const loanId = picked || onlyLoan;
  const loan = loans.find((entry) => entry.id === loanId) ?? null;
  // Recording again replaces the old split of the same line, so what it paid back counts as still owed.
  const owedOf = (target: LoanWithBalance | null) => target === null ? 0 : target.outstandingPence + (line?.current?.loanId === target.id ? line.current.capitalPence : 0);
  const loanOptions = loans.filter((entry) => isOwed(entry) || entry.id === line?.current?.loanId);

  /** Fills the two parts from what is known: the stored split, or the whole payment as capital up to what the loan still owes. */
  const prefill = (nextLine: RepaymentLine | null, nextLoan: LoanWithBalance | null) => {
    if (!nextLine) return;
    const stored = nextLine.state === "repayment" ? nextLine.current : null;
    if (stored) { setCapital(formatPence(stored.capitalPence)); setInterest(formatPence(stored.interestPence)); return; }
    const owed = nextLoan === null ? nextLine.amountPence : Math.min(nextLine.amountPence, nextLoan.outstandingPence);
    setCapital(formatPence(owed)); setInterest(formatPence(nextLine.amountPence - owed));
  };

  const chooseLine = (value: string) => {
    setLineId(value);
    const next = all.find((entry) => entry.movementId === value) ?? null;
    if (!next) return;
    if (next.state === "repayment" && next.current) {
      setLoanId(next.current.loanId); setTouched(false);
      prefill(next, loans.find((entry) => entry.id === next.current?.loanId) ?? null);
    } else if (!touched || (!capital && !interest)) prefill(next, loan);
  };
  const chooseLoan = (value: string) => {
    setLoanId(value);
    if (!touched || (!capital && !interest)) prefill(line, loans.find((entry) => entry.id === value) ?? null);
  };

  const left = line === null ? null : line.amountPence - (typedPounds(capital) ?? 0) - (typedPounds(interest) ?? 0);

  const capitalPence = typedPounds(capital);
  const interestPence = typedPounds(interest);
  const validate = (): RepayFields => {
    const next: RepayFields = {};
    if (!loanId) next.loan = text.loanRequired;
    if (!line) next.line = text.paymentRequired;
    if (capitalPence === null || capitalPence < 0) next.capital = text.partInvalid;
    if (interestPence === null || interestPence < 0) next.interest = text.partInvalid;
    if (line && !next.capital && !next.interest && capitalPence !== null && interestPence !== null) {
      if (capitalPence + interestPence !== line.amountPence) next.interest = fill(text.partsMismatch, { amount: formatMoney(line.amountPence) });
      else if (loan && capitalPence > owedOf(loan)) next.capital = fill(text.capitalTooMuch, { amount: formatMoney(owedOf(loan)) });
    }
    return next;
  };
  const flow = useFormSteps({ steps: withFields(text.steps, ["loan", "line"], ["capital", "interest"]), formRef, errors: fields, validate, onErrors: setFields, resetKey: saved });

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    const next = validate();
    setFields(next); setError("");
    if (Object.keys(next).length > 0 || !line || capitalPence === null || interestPence === null) return;
    if (line.state === "coded" && !(await confirm({ title: text.confirmTitle, body: fill(text.confirmBody, { lender: loan?.lender ?? "" }), confirmLabel: text.confirmAction, cancelLabel: ui.common.cancel, tone: "default" }))) return;
    setBusy(true);
    const result = await send(ctx, `${ctx.api}/bank/loans/repayments`, "POST", { movementId: line.movementId, loanId, capitalPence, interestPence });
    if (result.ok) {
      toast.show({ message: text.recorded });
      setLoanId(""); setLineId(""); setCapital(""); setInterest(""); setTouched(false);
      setSaved((count) => count + 1);
      onRecorded();
    } else if (result.code === "MOVEMENT_NOT_FOUND" || result.code === "MOVEMENT_NOT_STATEMENT" || result.code === "INVALID_KIND") setFields({ line: errorText(copy, result.code) });
    else if (result.code === "LOAN_NOT_FOUND") setFields({ loan: errorText(copy, result.code) });
    else setError(errorText(copy, result.code));
    setBusy(false);
  };

  const describe = (entry: RepaymentLine) => `${formatDate(entry.date, ctx.locale)} · ${entry.description} · ${formatMoney(entry.amountPence)}${multipleAccounts && entry.accountName ? ` · ${entry.accountName}` : ""}`;
  const group = (state: RepaymentLine["state"], label: string) => {
    const own = all.filter((entry) => entry.state === state);
    return own.length === 0 ? null : <optgroup label={label}>{own.map((entry) => <option key={entry.movementId} value={entry.movementId}>{describe(entry)}</option>)}</optgroup>;
  };

  return (
    <Disclosure headingId="bank-repay-title" title={text.repayTitle} level={3} forceOpen={Object.keys(fields).length > 0 || error !== ""}>
      <p className={styles.muted}>{text.quicker} <Link href={withLocale(`/business/${ctx.businessId}/movements/review`, "", ctx.locale)}>{text.toReview}</Link></p>
      <p className={styles.muted}>{text.repayHelp}</p>
      <form className={`${styles.rowForm} ${styles.narrow}`} ref={formRef} onSubmit={flow.onSubmit((event) => void submit(event))} noValidate>
        <FormSteps
          flow={flow}
          end={(
            <>
              {error ? <Notice tone="error">{error}</Notice> : null}
              <div className="lh-actions"><Button type="submit" variant="primary" busy={busy}>{text.record}</Button></div>
            </>
          )}
        >
        <FormStep n={0}>
        <Field label={text.loan} error={fields.loan}>
          {(control) => (
            <Select {...control} value={loanId} disabled={busy} onChange={(event) => chooseLoan(event.target.value)}>
              <option value="">{text.chooseLoan}</option>
              {loanOptions.map((entry) => <option key={entry.id} value={entry.id}>{fill(text.loanOption, { lender: entry.lender, amount: formatMoney(entry.outstandingPence) })}</option>)}
            </Select>
          )}
        </Field>
        {lines.data === null ? (
          lines.failed
            ? <Notice tone="error" action={<Button variant="secondary" onClick={lines.reload}>{copy.page.retry}</Button>}>{copy.page.loadError}</Notice>
            : <LoadingState label={copy.page.loading} rows={1} quiet />
        ) : all.length === 0 ? (
          <Notice tone="info" action={<ButtonLink variant="secondary" href={ctx.hrefFor(`/business/${ctx.businessId}/movements/import`)}>{text.noPaymentsAction}</ButtonLink>}>{text.noPayments}</Notice>
        ) : (
          <Field label={text.payment} hint={text.paymentHint} error={fields.line}>
            {(control) => (
              <Select {...control} value={lineId} disabled={busy} onChange={(event) => chooseLine(event.target.value)}>
                <option value="">{text.choosePayment}</option>
                {group("waiting", text.groupWaiting)}
                {group("repayment", text.groupRepayment)}
                {group("coded", text.groupCoded)}
              </Select>
            )}
          </Field>
        )}
        </FormStep>
        <FormStep n={[0, 1]}>
          {line ? <p className={styles.muted}>{fill(text.paymentIs, { amount: formatMoney(line.amountPence) })}</p> : null}
        </FormStep>
        <FormStep n={1}>
        <div className={styles.grid2}>
          <Field label={text.capital} error={fields.capital}>
            {(control) => <AmountInput {...control} value={capital} onValueChange={(value) => { setTouched(true); setCapital(value); }} disabled={busy} />}
          </Field>
          <Field label={text.interest} error={fields.interest}>
            {(control) => <AmountInput {...control} value={interest} onValueChange={(value) => { setTouched(true); setInterest(value); }} disabled={busy} />}
          </Field>
        </div>
        <p className={styles.muted} aria-live="polite">{left === null ? "" : fill(text.leftToSplit, { amount: formatMoney(left) })}</p>
        </FormStep>
        </FormSteps>
      </form>
    </Disclosure>
  );
}

export function LoansSection({ ctx, bankAccountCount }: { ctx: Ctx; bankAccountCount: number }) {
  const { copy } = ctx;
  const text = copy.loans;
  const loans = useLoad<LoanWithBalance[]>(`${ctx.api}/bank/loans`);
  const lines = useLoad<RepaymentLine[]>(`${ctx.api}/bank/loans/repayment-lines`);
  const list = loans.data ?? [];
  const owed = list.filter(isOwed);
  const count = loans.data === null ? undefined : list.length === 0 ? text.countNone : fill(text.count, { n: owed.length });
  const recorded = () => { loans.reload(); lines.reload(); };

  return (
    <section aria-labelledby="bank-loans-title">
      <Disclosure id="loans" headingId="bank-loans-title" title={text.title} count={count}>
        <p className={styles.muted}>{text.help}</p>
        <LoadGate load={loans} copy={copy}>
          {(data) => data.length === 0 ? (ctx.canEdit ? null : <p className={styles.muted}>{text.empty}</p>) : (
            <ul className={styles.rows}>
              {data.map((loan) => (
                <li className={styles.row} key={loan.id}>
                  <div className={styles.rowHead}>
                    <p className={styles.rowTitle}>{loan.lender}</p>
                    {isOwed(loan) ? <span className={styles.amount}>{fill(text.outstanding, { amount: formatMoney(loan.outstandingPence) })}</span> : <Badge tone="positive">{text.paidOff}</Badge>}
                  </div>
                  <p className={styles.rowMeta}>{fill(text.borrowedOn, { date: formatDate(loan.drawnOn, ctx.locale) })} · {fill(text.borrowed, { amount: formatMoney(loan.principalPence) })}</p>
                </li>
              ))}
            </ul>
          )}
        </LoadGate>
        {ctx.canEdit && loans.data !== null ? (
          <>
            {owed.length > 0 ? <RepaymentForm ctx={ctx} loans={list} lines={lines} multipleAccounts={bankAccountCount > 1} onRecorded={recorded} /> : null}
            <AddLoanForm ctx={ctx} noLoans={list.length === 0} onAdded={loans.reload} />
          </>
        ) : null}
      </Disclosure>
    </section>
  );
}
