"use client";

import Link from "next/link";
import { useRef, useState } from "react";

import { sumPence } from "@/modules/accounting/money";

import { dateText, fill, invoiceNumber, poundsText, todayIso, typedPence } from "./money-format";
import { statusOf } from "./invoice-status";
import { errorText, writer, type InvoiceView, type SectionProps } from "./sales-api";
import styles from "./sales.module.css";

type Line = { key: number; description: string; amount: string };
type Errors = Record<string, string>;

type Props = SectionProps & {
  invoices: InvoiceView[];
  hrefFor: (path: string) => string;
  onChanged: () => Promise<void>;
};

export function InvoicesSection({ copy, locale, businessId, readOnly, onForbidden, invoices, hrefFor, onChanged }: Props) {
  const text = copy.invoices;
  const api = `/api/businesses/${businessId}/sales`;
  const nextKey = useRef(1);
  const emptyLine = (): Line => ({ key: nextKey.current++, description: "", amount: "" });
  const [customer, setCustomer] = useState("");
  const [issueDate, setIssueDate] = useState(todayIso());
  const [dueDate, setDueDate] = useState("");
  const [lines, setLines] = useState<Line[]>(() => [{ key: 0, description: "", amount: "" }]);
  const [errors, setErrors] = useState<Errors>({});
  const [busy, setBusy] = useState(false);
  // One key per invoice the person is making: a double click or a retry sends the same key, so the server makes the invoice once.
  const [clientKey, setClientKey] = useState(() => crypto.randomUUID());
  const [status, setStatus] = useState("");
  const write = writer(onForbidden);

  const sorted = [...invoices].sort((a, b) => b.issueDate.localeCompare(a.issueDate) || b.serialNumber - a.serialNumber);
  const owed = sumPence(invoices.map((invoice) => invoice.outstandingPence));
  const typedTotal = sumPence(lines.map((line) => typedPence(line.amount) ?? 0));

  const patchLine = (key: number, patch: Partial<Line>) => setLines((current) => current.map((line) => (line.key === key ? { ...line, ...patch } : line)));

  const validate = (): Errors => {
    const found: Errors = {};
    if (!customer.trim()) found.customer = text.validation.customer;
    if (!issueDate) found.issueDate = text.validation.issueDate;
    if (dueDate && issueDate && dueDate < issueDate) found.dueDate = text.validation.dueDate;
    lines.forEach((line) => {
      if (!line.description.trim()) found[`description-${line.key}`] = text.validation.description;
      if (typedPence(line.amount) === null) found[`amount-${line.key}`] = text.validation.amount;
    });
    return found;
  };

  const submit = async () => {
    const found = validate();
    setErrors(found);
    setStatus("");
    if (Object.keys(found).length > 0) return;
    setBusy(true);
    const result = await write<InvoiceView>(`${api}/invoices`, {
      clientKey,
      customerName: customer.trim(),
      issueDate,
      ...(dueDate ? { dueDate } : {}),
      lines: lines.map((line) => ({ description: line.description.trim(), netPence: typedPence(line.amount)! })),
    });
    if (!result.ok) {
      setErrors({ form: errorText(result.code, copy) });
    } else {
      const created = result.data;
      setStatus(fill(text.created, { number: invoiceNumber(created), customer: created.customerName, net: poundsText(created.netPence), gst: poundsText(created.gstPence), total: poundsText(created.grossPence) }));
      setClientKey(crypto.randomUUID());
      setCustomer("");
      setDueDate("");
      setLines([emptyLine()]);
      await onChanged();
    }
    setBusy(false);
  };

  const fieldError = (name: string) => (errors[name] ? <p className="page-error" id={`inv-${name}-error`} role="alert">{errors[name]}</p> : null);
  const invalid = (name: string) => ({ "aria-invalid": errors[name] ? true : undefined, "aria-describedby": errors[name] ? `inv-${name}-error` : undefined });

  return (
    <section className="page-card" aria-labelledby="invoices-title">
      <h2 id="invoices-title">{text.title}</h2>
      <p className="money-hint">{text.intro}</p>
      {invoices.length > 0 && <p className={styles.summary}>{fill(text.owedTotal, { amount: poundsText(owed) })}</p>}
      {sorted.length === 0 ? (
        <p className="page-empty">{text.empty}</p>
      ) : (
        <div className={styles.tableWrap} role="region" aria-label={text.tableCaption} tabIndex={0}>
          <table className={styles.table}>
            <caption>{text.tableCaption}</caption>
            <thead>
              <tr>
                <th scope="col">{text.columns.number}</th>
                <th scope="col">{text.columns.customer}</th>
                <th scope="col">{text.columns.date}</th>
                <th scope="col">{text.columns.due}</th>
                <th scope="col" className={styles.numeric}>{text.columns.total}</th>
                <th scope="col" className={styles.numeric}>{text.columns.owed}</th>
                <th scope="col">{text.columns.status}</th>
                <th scope="col">{text.columns.actions}</th>
              </tr>
            </thead>
            <tbody>
              {sorted.map((invoice) => {
                const number = invoiceNumber(invoice);
                const state = statusOf(invoice, copy);
                const credit = invoice.kind === "credit_note";
                return (
                  <tr key={invoice.id}>
                    <th scope="row" className={styles.nowrap}>{number}{credit && <><br /><small>{text.creditNote}</small></>}</th>
                    <td>{invoice.customerName}</td>
                    <td className={styles.nowrap}>{dateText(invoice.issueDate, locale)}</td>
                    <td className={styles.nowrap}>{invoice.dueDate ? dateText(invoice.dueDate, locale) : copy.common.none}</td>
                    <td className={styles.numeric}>{poundsText(credit ? -invoice.grossPence : invoice.grossPence)}</td>
                    <td className={styles.numeric}>{poundsText(invoice.outstandingPence)}</td>
                    <td><span className={`${styles.pill} ${state.tone}`}>{state.label}</span></td>
                    <td>
                      <div className={styles.rowActions}>
                        <Link className={styles.linkText} href={hrefFor(`/business/${businessId}/sales/invoices/${invoice.id}`)}>{copy.common.view}<span className="sr-only"> {number}</span></Link>
                        <a className={styles.linkText} href={`${api}/invoices/${invoice.id}/pdf`} target="_blank" rel="noopener">{copy.common.pdf}<span className="sr-only"> {number}, {copy.common.opensNewTab}</span></a>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {!readOnly && (
        <div className={styles.divider}>
          <h3>{text.newTitle}</h3>
          <form className="money-form" noValidate onSubmit={(event) => { event.preventDefault(); void submit(); }}>
            <div className="money-field">
              <label htmlFor="inv-customer">{text.customer}</label>
              <input className="page-input" id="inv-customer" value={customer} maxLength={200} autoComplete="off" disabled={busy} {...invalid("customer")} onChange={(event) => setCustomer(event.target.value)} />
              {fieldError("customer")}
            </div>
            <div className="money-dates">
              <div className="money-field">
                <label htmlFor="inv-issueDate">{text.issueDate}</label>
                <input className="page-input" id="inv-issueDate" type="date" value={issueDate} disabled={busy} {...invalid("issueDate")} onChange={(event) => setIssueDate(event.target.value)} />
                {fieldError("issueDate")}
              </div>
              <div className="money-field">
                <label htmlFor="inv-dueDate">{text.dueDate}</label>
                <input className="page-input" id="inv-dueDate" type="date" value={dueDate} disabled={busy} {...invalid("dueDate")} onChange={(event) => setDueDate(event.target.value)} />
                {fieldError("dueDate")}
              </div>
            </div>
            <fieldset className={styles.fieldset}>
              <legend>{text.linesLegend}</legend>
              {lines.map((line, index) => (
                <div className={styles.lineBox} key={line.key}>
                  <h3>{fill(text.lineLabel, { n: index + 1 })}</h3>
                  <div className={styles.lineGrid}>
                    <div className="money-field">
                      <label htmlFor={`inv-description-${line.key}`}>{text.lineDescription}</label>
                      <input className="page-input" id={`inv-description-${line.key}`} value={line.description} maxLength={300} autoComplete="off" disabled={busy} {...invalid(`description-${line.key}`)} onChange={(event) => patchLine(line.key, { description: event.target.value })} />
                      {fieldError(`description-${line.key}`)}
                    </div>
                    <div className="money-field">
                      <label htmlFor={`inv-amount-${line.key}`}>{text.lineAmount}</label>
                      <input className="page-input" id={`inv-amount-${line.key}`} value={line.amount} inputMode="decimal" autoComplete="off" disabled={busy} {...invalid(`amount-${line.key}`)} onChange={(event) => patchLine(line.key, { amount: event.target.value })} />
                      <p className="money-hint">{text.lineAmountHint}</p>
                      {fieldError(`amount-${line.key}`)}
                    </div>
                  </div>
                  {lines.length > 1 && (
                    <div className="page-actions">
                      <button className="tertiary-button" type="button" disabled={busy} onClick={() => setLines((current) => current.filter((item) => item.key !== line.key))}>{fill(text.removeLine, { n: index + 1 })}</button>
                    </div>
                  )}
                </div>
              ))}
              <div className="page-actions">
                <button className="tertiary-button" type="button" disabled={busy} onClick={() => setLines((current) => [...current, emptyLine()])}>{text.addLine}</button>
              </div>
            </fieldset>
            <p className={styles.previewLine}>{fill(text.beforeGst, { amount: poundsText(typedTotal) })}</p>
            <p className="money-hint">{text.gstNote}</p>
            <div className="page-actions">
              <button className="primary-button" type="submit" disabled={busy}>{busy ? copy.common.working : text.create}</button>
            </div>
            {fieldError("form")}
          </form>
          <p className="page-feedback" role="status" aria-live="polite">{status}</p>
        </div>
      )}
    </section>
  );
}
