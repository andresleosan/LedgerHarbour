"use client";

import Link from "next/link";
import { useRef, useState } from "react";

import type { SupportedLocale } from "@/i18n/config";
import { withLocale } from "@/i18n/locale";
import { AmountInput, Button, Field, Notice, SegmentedChoice, TextInput, useConfirm, useSendKey } from "@/ui/primitives";

import { fill, invoiceNumber, poundsText, todayIso, typedPence } from "../../money-format";
import { errorText, focusInvalidSoon, useMounted, writer, type InvoiceView, type SalesCopy } from "../../sales-api";
import styles from "../../sales.module.css";

type Props = { copy: SalesCopy; locale: SupportedLocale; businessId: string; invoice: InvoiceView; onForbidden: () => void; onDone: (message: string) => Promise<void> };

type ActionName = "credit" | "void" | "writeOff" | "relief";

export function InvoiceActions({ copy, locale, businessId, invoice, onForbidden, onDone }: Props) {
  const text = copy.detail;
  const base = `/api/businesses/${businessId}/sales/invoices/${invoice.id}`;
  const number = invoiceNumber(invoice);
  const write = writer(onForbidden);
  const confirm = useConfirm();
  const mounted = useMounted();
  // A credit note sent again after a lost answer is the same credit note.
  const sendKey = useSendKey(`credit-note:${invoice.id}`);
  const forms = useRef<Partial<Record<ActionName, HTMLFormElement | null>>>({});
  const [busy, setBusy] = useState<ActionName | null>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [creditDate, setCreditDate] = useState(todayIso());
  const [creditHow, setCreditHow] = useState<"all" | "part">("part");
  const [creditAmount, setCreditAmount] = useState("");
  const [creditReason, setCreditReason] = useState("");
  const [voidDate, setVoidDate] = useState(todayIso());
  const [writeOffDate, setWriteOffDate] = useState(todayIso());
  const [reliefDate, setReliefDate] = useState(todayIso());

  const left = poundsText(invoice.grossPence - invoice.creditedPence);
  const issued = invoice.status === "issued";
  const isInvoice = invoice.kind === "invoice";
  const voidLabel = isInvoice ? text.void.submit : text.void.submitNote;
  const canCredit = isInvoice && issued && invoice.writtenOffOn === null && invoice.grossPence - invoice.creditedPence > 0;
  const canVoid = issued && invoice.paidPence === 0 && invoice.writtenOffOn === null && (!isInvoice || invoice.creditedPence === 0);
  const canWriteOff = isInvoice && issued && invoice.writtenOffOn === null && invoice.outstandingPence > 0;
  const canRelief = isInvoice && invoice.writtenOffOn !== null && invoice.reliefAcceptedOn === null && invoice.badDebtGstPence > 0;

  const run = async (name: ActionName, path: string, body: unknown, done: (data: InvoiceView) => string) => {
    setBusy(name);
    setErrors({});
    const result = await write<InvoiceView>(`${base}${path}`, body);
    if (result.ok) await onDone(done(result.data));
    else setErrors({ form: errorText(result.code, copy), formFor: name });
    setBusy(null);
  };

  /** An empty date marks that date field, not another one. */
  const requireDate = (name: ActionName, value: string) => {
    if (value) return true;
    setErrors({ [`${name}Date`]: text.validation.date });
    focusInvalidSoon(forms.current[name] ?? null);
    return false;
  };

  const issueCredit = async () => {
    if (!requireDate("credit", creditDate)) return;
    const amount = creditHow === "part" ? typedPence(creditAmount) : undefined;
    if (amount === null) { setErrors({ creditAmount: text.credit.invalidAmount }); focusInvalidSoon(forms.current.credit ?? null); return; }
    // The whole invoice: said with its figure before it is done.
    if (!amount) {
      const agreed = await confirm({ title: fill(text.credit.confirmTitle, { amount: left, number }), body: text.credit.confirm, confirmLabel: text.credit.submit, cancelLabel: copy.common.keep, tone: "default" });
      if (!agreed) return;
    }
    const body = { date: creditDate, ...(amount ? { creditPence: amount } : {}), ...(creditReason.trim() ? { reason: creditReason.trim() } : {}) };
    void run("credit", "/credit-notes", { clientKey: sendKey.of(body), ...body }, (note) => { sendKey.done(); return fill(text.credit.done, { number: invoiceNumber(note), amount: poundsText(note.grossPence) }); });
  };

  const cancelInvoice = async () => {
    if (!requireDate("void", voidDate)) return;
    const agreed = await confirm({ title: fill(text.void.confirmTitle, { number }), body: text.void.confirm, confirmLabel: voidLabel, cancelLabel: copy.common.keep, tone: "danger" });
    if (!agreed) return;
    void run("void", "/void", { date: voidDate }, () => fill(text.void.done, { number }));
  };

  const writeOff = async () => {
    if (!requireDate("writeOff", writeOffDate)) return;
    const amount = poundsText(invoice.outstandingPence);
    const agreed = await confirm({ title: fill(text.writeOff.confirmTitle, { amount, number }), body: text.writeOff.confirm, confirmLabel: fill(text.writeOff.submit, { amount }), cancelLabel: copy.common.keep, tone: "danger" });
    if (!agreed) return;
    void run("writeOff", "/write-off", { date: writeOffDate }, () => fill(text.writeOff.done, { number }));
  };

  const acceptRelief = () => {
    if (!requireDate("relief", reliefDate)) return;
    void run("relief", "/relief", { date: reliefDate }, () => text.relief.done);
  };

  const failure = (name: ActionName) => (errors.form && errors.formFor === name ? <Notice tone="error">{errors.form}</Notice> : null);
  const idle = busy === null;
  const mark = (name: string) => ({ error: errors[name] ?? null });

  if (!canCredit && !canVoid && !canWriteOff && !canRelief) return <p className={styles.intro}>{text.noActions}</p>;
  // The date fields start from today, so the forms wait for the browser: the server and the first paint then agree.
  if (!mounted) return null;

  return (
    <div className={styles.actionList}>
      {canCredit && (
        <details className="lh-disclosure" name="invoice-action">
          <summary>{text.credit.question}</summary>
          <form className={styles.form} ref={(element) => { forms.current.credit = element; }} noValidate onSubmit={(event) => { event.preventDefault(); void issueCredit(); }}>
            <p className="lh-field-hint">{text.credit.hint}</p>
            <SegmentedChoice
              legend={text.credit.howMuch}
              name={`credit-how-${invoice.id}`}
              value={creditHow}
              options={[{ value: "all", label: fill(text.credit.all, { amount: left }) }, { value: "part", label: text.credit.part }]}
              onChange={(value) => { setCreditHow(value as "all" | "part"); setErrors({}); }}
            />
            {creditHow === "part" && (
              <Field label={text.credit.amount} {...mark("creditAmount")}>
                {(control) => <AmountInput {...control} value={creditAmount} disabled={!idle} onValueChange={setCreditAmount} />}
              </Field>
            )}
            <Field label={text.credit.reason}>
              {(control) => <TextInput {...control} value={creditReason} maxLength={1000} autoComplete="off" disabled={!idle} onChange={(event) => setCreditReason(event.target.value)} />}
            </Field>
            <Field label={text.credit.date} {...mark("creditDate")}>
              {(control) => <TextInput {...control} type="date" value={creditDate} min={invoice.issueDate} disabled={!idle} onChange={(event) => setCreditDate(event.target.value)} />}
            </Field>
            {failure("credit")}
            <div className="lh-actions"><Button variant="primary" type="submit" busy={busy === "credit"} busyLabel={copy.common.working} disabled={!idle}>{text.credit.submit}</Button></div>
          </form>
        </details>
      )}
      {canVoid && (
        <details className="lh-disclosure" name="invoice-action">
          <summary>{text.void.question}</summary>
          <form className={styles.form} ref={(element) => { forms.current.void = element; }} noValidate onSubmit={(event) => { event.preventDefault(); void cancelInvoice(); }}>
            <p className="lh-field-hint">{text.void.hint}</p>
            <Field label={text.void.date} {...mark("voidDate")}>
              {(control) => <TextInput {...control} type="date" value={voidDate} disabled={!idle} onChange={(event) => setVoidDate(event.target.value)} />}
            </Field>
            {failure("void")}
            <div className="lh-actions"><Button variant="danger" type="submit" busy={busy === "void"} busyLabel={copy.common.working} disabled={!idle}>{voidLabel}</Button></div>
          </form>
        </details>
      )}
      {canWriteOff && (
        <details className="lh-disclosure" name="invoice-action">
          <summary>{text.writeOff.question}</summary>
          <p className={styles.checkFirst}>{text.writeOff.checkFirst} <Link href={withLocale(`/business/${businessId}/movements/review`, "", locale)}>{text.toReview}</Link></p>
          <form className={styles.form} ref={(element) => { forms.current.writeOff = element; }} noValidate onSubmit={(event) => { event.preventDefault(); void writeOff(); }}>
            <p className="lh-field-hint">{text.writeOff.hint}</p>
            <Field label={text.writeOff.date} {...mark("writeOffDate")}>
              {(control) => <TextInput {...control} type="date" value={writeOffDate} min={invoice.issueDate} disabled={!idle} onChange={(event) => setWriteOffDate(event.target.value)} />}
            </Field>
            {failure("writeOff")}
            <div className="lh-actions"><Button variant="danger" type="submit" busy={busy === "writeOff"} busyLabel={copy.common.working} disabled={!idle}>{fill(text.writeOff.submit, { amount: poundsText(invoice.outstandingPence) })}</Button></div>
          </form>
        </details>
      )}
      {canRelief && (
        <details className="lh-disclosure" name="invoice-action">
          <summary>{text.relief.question}</summary>
          <form className={styles.form} ref={(element) => { forms.current.relief = element; }} noValidate onSubmit={(event) => { event.preventDefault(); acceptRelief(); }}>
            <p className="lh-field-hint">{fill(text.relief.hint, { gst: poundsText(invoice.badDebtGstPence) })}</p>
            <Field label={text.relief.date} {...mark("reliefDate")}>
              {(control) => <TextInput {...control} type="date" value={reliefDate} min={invoice.writtenOffOn ?? undefined} disabled={!idle} onChange={(event) => setReliefDate(event.target.value)} />}
            </Field>
            {failure("relief")}
            <div className="lh-actions"><Button variant="primary" type="submit" busy={busy === "relief"} busyLabel={copy.common.working} disabled={!idle}>{text.relief.submit}</Button></div>
          </form>
        </details>
      )}
    </div>
  );
}
