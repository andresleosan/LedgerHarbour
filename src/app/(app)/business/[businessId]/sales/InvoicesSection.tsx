"use client";

import { useRef, useState } from "react";

import { sumPence } from "@/modules/accounting/money";
import { AmountInput, Badge, Button, ButtonLink, DataTable, EmptyState, ErrorState, Field, FormStep, FormSteps, LoadingState, Notice, TextInput, useFormSteps, useToast, withFields } from "@/ui/primitives";

import { dateText, fill, invoiceNumber, poundsText, todayIso, typedPence } from "./money-format";
import { statusOf } from "./invoice-status";
import { errorText, focusInvalidSoon, useMounted, writer, type InvoiceView, type SectionProps } from "./sales-api";
import styles from "./sales.module.css";

type Line = { key: number; description: string; amount: string };
type Errors = Record<string, string>;

type Props = SectionProps & {
  invoices: InvoiceView[];
  /** The first load has finished (with or without a list). */
  loaded: boolean;
  loadFailed: boolean;
  onRetry: () => void;
  hrefFor: (path: string) => string;
  onChanged: () => Promise<void>;
};

export function InvoicesSection({ copy, locale, businessId, canEdit, onForbidden, invoices, loaded, loadFailed, onRetry, hrefFor, onChanged }: Props) {
  const text = copy.invoices;
  const api = `/api/businesses/${businessId}/sales`;
  const toast = useToast();
  const nextKey = useRef(1);
  const formRef = useRef<HTMLFormElement>(null);
  const customerRef = useRef<HTMLInputElement>(null);
  const disclosureRef = useRef<HTMLDetailsElement>(null);
  const emptyLine = (): Line => ({ key: nextKey.current++, description: "", amount: "" });
  const [customer, setCustomer] = useState("");
  const [issueDate, setIssueDate] = useState(todayIso());
  const [dueDate, setDueDate] = useState("");
  const [lines, setLines] = useState<Line[]>(() => [{ key: 0, description: "", amount: "" }]);
  const [errors, setErrors] = useState<Errors>({});
  const [busy, setBusy] = useState(false);
  // One key per invoice the person is making: a double click or a retry sends the same key, so the server makes the invoice once.
  const [clientKey, setClientKey] = useState(() => crypto.randomUUID());
  const mounted = useMounted();
  const write = writer(onForbidden);
  const today = todayIso();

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
    if (Object.keys(found).length > 0) { focusInvalidSoon(formRef.current); return; }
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
      toast.show({ message: fill(text.created, { number: invoiceNumber(created), customer: created.customerName, net: poundsText(created.netPence), gst: poundsText(created.gstPence), total: poundsText(created.grossPence) }) });
      setClientKey(crypto.randomUUID());
      setCustomer("");
      setDueDate("");
      setLines([emptyLine()]);
      await onChanged();
    }
    setBusy(false);
  };

  const flow = useFormSteps({
    steps: withFields(text.steps, ["customer"], ["issueDate", "dueDate"], ["description-", "amount-"], []),
    formRef, errors, validate, onErrors: setErrors, resetKey: clientKey,
  });

  const openForm = () => {
    if (disclosureRef.current) disclosureRef.current.open = true;
    customerRef.current?.focus();
  };

  const fieldProps = (name: string) => ({ error: errors[name] ?? null });
  const empty = (
    <EmptyState
      title={text.emptyTitle}
      body={text.empty}
      action={canEdit ? <Button variant="primary" onClick={openForm}>{text.emptyAction}</Button> : undefined}
    />
  );

  let list;
  if (loadFailed && !loaded) list = <ErrorState title={copy.loadError} body={copy.loadErrorBody} retry={{ label: copy.retry, onClick: onRetry }} />;
  else if (!loaded) list = <LoadingState label={copy.loading} />;
  else {
    list = (
      <>
        {loadFailed && <ErrorState title={copy.loadError} body={copy.loadErrorBody} retry={{ label: copy.retry, onClick: onRetry }} />}
        {invoices.length > 0 && <p className={styles.summary}>{fill(text.owedTotal, { amount: poundsText(owed) })}</p>}
        <div className={styles.tableBox}>
          <DataTable
            caption={text.tableCaption}
            captionHidden
            actionsHeader={text.columns.actions}
            rows={sorted}
            rowKey={(invoice) => invoice.id}
            empty={empty}
            columns={[
              {
                key: "number", header: text.columns.number, primary: true,
                cell: (invoice) => <>{invoiceNumber(invoice)}{invoice.kind === "credit_note" && <span className={styles.subtle}>{text.creditNote}</span>}</>,
              },
              { key: "customer", header: text.columns.customer, cell: (invoice) => invoice.customerName },
              { key: "date", header: text.columns.date, cell: (invoice) => dateText(invoice.issueDate, locale) },
              { key: "due", header: text.columns.due, cell: (invoice) => (invoice.dueDate ? dateText(invoice.dueDate, locale) : copy.common.none) },
              { key: "total", header: text.columns.total, align: "end", cell: (invoice) => poundsText(invoice.kind === "credit_note" ? -invoice.grossPence : invoice.grossPence) },
              { key: "owed", header: text.columns.owed, align: "end", cell: (invoice) => poundsText(invoice.outstandingPence) },
              {
                key: "status", header: text.columns.status,
                cell: (invoice) => { const state = statusOf(invoice, copy, today); return <Badge tone={state.tone}>{state.label}</Badge>; },
              },
            ]}
            actions={(invoice) => {
              const number = invoiceNumber(invoice);
              return (
                <div className="lh-row-actions">
                  <ButtonLink variant="secondary" href={hrefFor(`/business/${businessId}/sales/invoices/${invoice.id}`)}>{copy.common.view}<span className="sr-only"> {number}</span></ButtonLink>
                  <ButtonLink variant="secondary" href={`${api}/invoices/${invoice.id}/pdf`} target="_blank" rel="noopener">{copy.common.pdf}<span className="sr-only"> {number}, {copy.common.opensNewTab}</span></ButtonLink>
                </div>
              );
            }}
          />
        </div>
      </>
    );
  }

  return (
    <section className={`lh-card ${styles.card}`} aria-labelledby="invoices-title">
      <h2 className={styles.title} id="invoices-title">{text.title}</h2>
      <p className={styles.intro}>{text.intro}</p>
      {list}

      {canEdit && mounted && (
        <details className="lh-disclosure" id="new-invoice" ref={disclosureRef} open={loaded && invoices.length === 0}>
          <summary>{text.newTitle}</summary>
          <form className={styles.form} ref={formRef} noValidate onSubmit={flow.onSubmit((event) => { event.preventDefault(); void submit(); })}>
            <FormSteps
              flow={flow}
              end={(
                <>
                  {errors.form && <Notice tone="error">{errors.form}</Notice>}
                  <div className="lh-actions">
                    <Button variant="primary" type="submit" busy={busy} busyLabel={copy.common.working}>{text.create}</Button>
                  </div>
                </>
              )}
            >
            <FormStep n={0}>
            <Field label={text.customer} {...fieldProps("customer")}>
              {(control) => <TextInput {...control} ref={customerRef} value={customer} maxLength={200} autoComplete="off" disabled={busy} onChange={(event) => setCustomer(event.target.value)} />}
            </Field>
            </FormStep>
            <FormStep n={1}>
            <div className={styles.twoColumns}>
              <Field label={text.issueDate} {...fieldProps("issueDate")}>
                {(control) => <TextInput {...control} type="date" value={issueDate} disabled={busy} onChange={(event) => setIssueDate(event.target.value)} />}
              </Field>
              <Field label={text.dueDate} {...fieldProps("dueDate")}>
                {(control) => <TextInput {...control} type="date" value={dueDate} disabled={busy} onChange={(event) => setDueDate(event.target.value)} />}
              </Field>
            </div>
            </FormStep>
            <FormStep n={2}>
            <fieldset className={styles.fieldset}>
              <legend>{text.linesLegend}</legend>
              {lines.map((line, index) => (
                <div className="lh-inset" key={line.key}>
                  <p className={styles.rowTitle}>{fill(text.lineLabel, { n: index + 1 })}</p>
                  <div className={styles.lineGrid}>
                    <Field label={text.lineDescription} {...fieldProps(`description-${line.key}`)}>
                      {(control) => <TextInput {...control} value={line.description} maxLength={300} autoComplete="off" disabled={busy} onChange={(event) => patchLine(line.key, { description: event.target.value })} />}
                    </Field>
                    <Field label={text.lineAmount} hint={text.lineAmountHint} {...fieldProps(`amount-${line.key}`)}>
                      {(control) => <AmountInput {...control} value={line.amount} disabled={busy} onValueChange={(value) => patchLine(line.key, { amount: value })} />}
                    </Field>
                  </div>
                  {lines.length > 1 && (
                    <div className="lh-actions">
                      <Button variant="quiet" disabled={busy} onClick={() => setLines((current) => current.filter((item) => item.key !== line.key))}>{fill(text.removeLine, { n: index + 1 })}</Button>
                    </div>
                  )}
                </div>
              ))}
              <div className="lh-actions">
                <Button variant="secondary" disabled={busy} onClick={() => setLines((current) => [...current, emptyLine()])}>{text.addLine}</Button>
              </div>
            </fieldset>
            <p className={styles.previewLine}>{fill(text.beforeGst, { amount: poundsText(typedTotal) })}</p>
            </FormStep>
            <FormStep n={3}>
              <dl className={styles.check}>
                <div><dt>{text.customer}</dt><dd>{customer}</dd></div>
                <div><dt>{text.issueDate}</dt><dd>{issueDate ? dateText(issueDate, locale) : copy.common.none}</dd></div>
                <div><dt>{text.columns.due}</dt><dd>{dueDate ? dateText(dueDate, locale) : copy.common.none}</dd></div>
                {lines.map((line) => <div key={line.key}><dt>{line.description}</dt><dd>{poundsText(typedPence(line.amount) ?? 0)}</dd></div>)}
                <div><dt>{text.checkTotal}</dt><dd>{poundsText(typedTotal)}</dd></div>
              </dl>
            </FormStep>
            <FormStep n={[2, 3]}>
              <p className="lh-field-hint">{text.gstNote}</p>
            </FormStep>
            </FormSteps>
          </form>
        </details>
      )}
    </section>
  );
}
