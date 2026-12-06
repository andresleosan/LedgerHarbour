"use client";

import { useState } from "react";

import { fill, invoiceNumber, poundsText, todayIso, typedPence } from "../../money-format";
import { errorText, writer, type InvoiceView, type SalesCopy } from "../../sales-api";
import styles from "../../sales.module.css";

type Props = { copy: SalesCopy; businessId: string; invoice: InvoiceView; onForbidden: () => void; onDone: (message: string) => Promise<void> };

export function InvoiceActions({ copy, businessId, invoice, onForbidden, onDone }: Props) {
  const text = copy.detail;
  const base = `/api/businesses/${businessId}/sales/invoices/${invoice.id}`;
  const number = invoiceNumber(invoice);
  const write = writer(onForbidden);
  const [busy, setBusy] = useState<string | null>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [creditDate, setCreditDate] = useState(todayIso());
  const [creditAmount, setCreditAmount] = useState("");
  const [creditReason, setCreditReason] = useState("");
  const [voidDate, setVoidDate] = useState(todayIso());
  const [writeOffDate, setWriteOffDate] = useState(todayIso());
  const [reliefDate, setReliefDate] = useState(todayIso());

  const issued = invoice.status === "issued";
  const isInvoice = invoice.kind === "invoice";
  const canCredit = isInvoice && issued && invoice.writtenOffOn === null && invoice.grossPence - invoice.creditedPence > 0;
  const canVoid = issued && invoice.paidPence === 0 && invoice.writtenOffOn === null && (!isInvoice || invoice.creditedPence === 0);
  const canWriteOff = isInvoice && issued && invoice.writtenOffOn === null && invoice.outstandingPence > 0;
  const canRelief = isInvoice && invoice.writtenOffOn !== null && invoice.reliefAcceptedOn === null && invoice.badDebtGstPence > 0;

  const run = async (name: string, path: string, body: unknown, done: (data: InvoiceView) => string) => {
    setBusy(name);
    setErrors({});
    const result = await write<InvoiceView>(`${base}${path}`, body);
    if (result.ok) await onDone(done(result.data));
    else setErrors({ [name]: errorText(result.code, copy) });
    setBusy(null);
  };

  const requireDate = (name: string, value: string) => {
    if (value) return true;
    setErrors({ [name]: text.validation.date });
    return false;
  };

  const issueCredit = () => {
    if (!requireDate("credit", creditDate)) return;
    const amount = creditAmount.trim() ? typedPence(creditAmount) : undefined;
    if (amount === null) { setErrors({ credit: text.credit.invalidAmount }); return; }
    void run("credit", "/credit-notes", { date: creditDate, ...(amount ? { creditPence: amount } : {}), ...(creditReason.trim() ? { reason: creditReason.trim() } : {}) }, (note) => fill(text.credit.done, { number: invoiceNumber(note) }));
  };

  const cancelInvoice = () => {
    if (!requireDate("void", voidDate) || !window.confirm(fill(text.void.confirm, { number }))) return;
    void run("void", "/void", { date: voidDate }, () => fill(text.void.done, { number }));
  };

  const writeOff = () => {
    if (!requireDate("writeOff", writeOffDate) || !window.confirm(fill(text.writeOff.confirm, { amount: poundsText(invoice.outstandingPence), number }))) return;
    void run("writeOff", "/write-off", { date: writeOffDate }, () => fill(text.writeOff.done, { number }));
  };

  const acceptRelief = () => {
    if (!requireDate("relief", reliefDate)) return;
    void run("relief", "/relief", { date: reliefDate }, () => text.relief.done);
  };

  const failure = (name: string) => (errors[name] ? <p className="page-error" id={`act-${name}-error`} role="alert">{errors[name]}</p> : null);
  const describe = (name: string) => (errors[name] ? `act-${name}-error` : undefined);
  const idle = busy === null;

  if (!canCredit && !canVoid && !canWriteOff && !canRelief) return <p className="page-empty">{text.noActions}</p>;

  return (
    <>
      {canCredit && (
        <section className={styles.actionCard} aria-labelledby="act-credit-title">
          <h3 id="act-credit-title">{text.credit.title}</h3>
          <p className="money-hint">{text.credit.hint}</p>
          <form className="money-form" noValidate onSubmit={(event) => { event.preventDefault(); issueCredit(); }}>
            <div className="money-dates">
              <div className="money-field">
                <label htmlFor="act-credit-date">{text.credit.date}</label>
                <input className="page-input" id="act-credit-date" type="date" value={creditDate} min={invoice.issueDate} disabled={!idle} onChange={(event) => setCreditDate(event.target.value)} />
              </div>
              <div className="money-field">
                <label htmlFor="act-credit-amount">{text.credit.amount}</label>
                <input className="page-input" id="act-credit-amount" value={creditAmount} inputMode="decimal" autoComplete="off" disabled={!idle} aria-invalid={errors.credit ? true : undefined} aria-describedby={describe("credit")} onChange={(event) => setCreditAmount(event.target.value)} />
              </div>
            </div>
            <div className="money-field">
              <label htmlFor="act-credit-reason">{text.credit.reason}</label>
              <input className="page-input" id="act-credit-reason" value={creditReason} maxLength={1000} autoComplete="off" disabled={!idle} onChange={(event) => setCreditReason(event.target.value)} />
            </div>
            <div className="page-actions"><button className="primary-button" type="submit" disabled={!idle}>{busy === "credit" ? copy.common.working : text.credit.submit}</button></div>
            {failure("credit")}
          </form>
        </section>
      )}
      {canVoid && (
        <section className={styles.actionCard} aria-labelledby="act-void-title">
          <h3 id="act-void-title">{fill(text.void.title, { number })}</h3>
          <p className="money-hint">{text.void.hint}</p>
          <form className="money-form" noValidate onSubmit={(event) => { event.preventDefault(); cancelInvoice(); }}>
            <div className="money-field">
              <label htmlFor="act-void-date">{text.void.date}</label>
              <input className="page-input" id="act-void-date" type="date" value={voidDate} disabled={!idle} aria-describedby={describe("void")} onChange={(event) => setVoidDate(event.target.value)} />
            </div>
            <div className="page-actions"><button className="secondary-button" type="submit" disabled={!idle}>{busy === "void" ? copy.common.working : text.void.submit}</button></div>
            {failure("void")}
          </form>
        </section>
      )}
      {canWriteOff && (
        <section className={styles.actionCard} aria-labelledby="act-writeoff-title">
          <h3 id="act-writeoff-title">{text.writeOff.title}</h3>
          <p className="money-hint">{text.writeOff.hint}</p>
          <form className="money-form" noValidate onSubmit={(event) => { event.preventDefault(); writeOff(); }}>
            <div className="money-field">
              <label htmlFor="act-writeoff-date">{text.writeOff.date}</label>
              <input className="page-input" id="act-writeoff-date" type="date" value={writeOffDate} min={invoice.issueDate} disabled={!idle} aria-describedby={describe("writeOff")} onChange={(event) => setWriteOffDate(event.target.value)} />
            </div>
            <div className="page-actions"><button className="secondary-button" type="submit" disabled={!idle}>{busy === "writeOff" ? copy.common.working : fill(text.writeOff.submit, { amount: poundsText(invoice.outstandingPence) })}</button></div>
            {failure("writeOff")}
          </form>
        </section>
      )}
      {canRelief && (
        <section className={styles.actionCard} aria-labelledby="act-relief-title">
          <h3 id="act-relief-title">{text.relief.title}</h3>
          <p className="money-hint">{fill(text.relief.hint, { gst: poundsText(invoice.badDebtGstPence) })}</p>
          <form className="money-form" noValidate onSubmit={(event) => { event.preventDefault(); acceptRelief(); }}>
            <div className="money-field">
              <label htmlFor="act-relief-date">{text.relief.date}</label>
              <input className="page-input" id="act-relief-date" type="date" value={reliefDate} min={invoice.writtenOffOn ?? undefined} disabled={!idle} aria-describedby={describe("relief")} onChange={(event) => setReliefDate(event.target.value)} />
            </div>
            <div className="page-actions"><button className="primary-button" type="submit" disabled={!idle}>{busy === "relief" ? copy.common.working : text.relief.submit}</button></div>
            {failure("relief")}
          </form>
        </section>
      )}
    </>
  );
}
