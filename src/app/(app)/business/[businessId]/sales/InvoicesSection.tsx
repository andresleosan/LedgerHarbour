"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useId, useRef, useState } from "react";

import { messages } from "@/i18n/config";
import { withLocale } from "@/i18n/locale";
import { sumPence } from "@/modules/accounting/money";
import type { InvoiceQuote } from "@/modules/sales/invoices";
import { dueText } from "@/ui/due-text";
import { addDays, AmountInput, Badge, Button, ButtonLink, DataTable, DateQuick, DraftNote, EmptyState, ErrorState, Field, FormStep, FormSteps, LoadingState, matchesSearch, Notice, readDraft, SEARCH_FROM, SearchBox, TextInput, useAddressSearch, useFormSteps, useKeepDraft, useKeyedSave, useSendKey, withFields, writeDraft } from "@/ui/primitives";

import compact from "../calendar/compact.module.css";
import { dateText, fill, invoiceNumber, poundsText, todayIso, typedPence } from "./money-format";
import { byOwed, isLate, statusOf } from "./invoice-status";
import { callApi, errorText, focusInvalidSoon, useMounted, writer, type InvoiceView, type SectionProps } from "./sales-api";
import styles from "./sales.module.css";

const PAGE = 50;
/** Said already by the due date, or nothing worth a label. */
const PLAIN = ["unpaid", "overdue", "issued"] as const;
type Line = { key: number; description: string; amount: string };
type Errors = Record<string, string>;
type Draft = { customer: string; issueDate: string; dueDate: string; lines: Array<Omit<Line, "key">> };

type Props = SectionProps & {
  invoices: InvoiceView[];
  /** The first load has finished (with or without a list). */
  loaded: boolean;
  loadFailed: boolean;
  onRetry: () => void;
  hrefFor: (path: string) => string;
  onChanged: (quiet?: boolean) => Promise<void>;
};

export function InvoicesSection({ copy, locale, businessId, canEdit, onForbidden, invoices, loaded, loadFailed, onRetry, hrefFor, onChanged }: Props) {
  const text = copy.invoices;
  const api = `/api/businesses/${businessId}/sales`;
  const router = useRouter();
  const search = messages[locale].ui.search;
  const [query, setQuery] = useAddressSearch();
  const [visible, setVisible] = useState(PAGE);
  const nextKey = useRef(1);
  const formRef = useRef<HTMLFormElement>(null);
  const emptyLine = (): Line => ({ key: nextKey.current++, description: "", amount: "" });
  const customersId = useId();
  const draftKey = `sales-invoice:${businessId}`;
  const [draft] = useState(() => readDraft<Draft>(draftKey));
  const [restored, setRestored] = useState(draft !== null);
  const [customer, setCustomer] = useState(draft?.customer ?? "");
  const [issueDate, setIssueDate] = useState(draft?.issueDate ?? todayIso());
  const [dueDate, setDueDate] = useState(draft?.dueDate ?? "");
  // Until the owner says a date, it is the one that follows from the last invoice.
  const [dueTouched, setDueTouched] = useState(Boolean(draft?.dueDate));
  const [lines, setLines] = useState<Line[]>(() => draft?.lines.map((line) => ({ ...line, key: nextKey.current++ })) ?? [{ key: 0, description: "", amount: "" }]);
  const [errors, setErrors] = useState<Errors>({});
  const [busy, setBusy] = useState(false);
  // A double click, a retry or a retry after a reload sends the same key, so the server makes the invoice once.
  const sendKey = useSendKey(draftKey);
  const keyedSave = useKeyedSave(sendKey);
  const [saved, setSaved] = useState(0);
  /** No answer came: the list may show it already, and the form stays open with what it says. */
  const [unanswered, setUnanswered] = useState(false);
  const mounted = useMounted();
  const write = writer(onForbidden);
  const today = todayIso();

  const sorted = [...invoices].sort((a, b) => b.issueDate.localeCompare(a.issueDate) || b.serialNumber - a.serialNumber);
  const owed = sumPence(invoices.map((invoice) => invoice.outstandingPence));
  const overdue = sumPence(invoices.filter((invoice) => isLate(invoice, today)).map((invoice) => invoice.outstandingPence));
  const typedTotal = sumPence(lines.map((line) => typedPence(line.amount) ?? 0));

  // What it comes to is the server's own sum, asked as it is written: nobody meets the GST once the invoice is made.
  const asked = [`date=${issueDate}`, ...lines.map((line) => typedPence(line.amount)).filter(Boolean).map((pence) => `net=${pence}`)].join("&");
  const [quote, setQuote] = useState<{ of: string; is: InvoiceQuote } | null>(null);
  const [gstNumber, setGstNumber] = useState("");
  useEffect(() => {
    if (!canEdit || !mounted || !issueDate) return undefined;
    let current = true;
    // The first one goes with the page itself: it says whether the GST number is missing.
    const timer = setTimeout(() => {
      void callApi<InvoiceQuote>(`${api}/invoices/quote?${asked}`).then((result) => { if (current && result.ok) setQuote({ of: asked, is: result.data }); });
    }, lines.some((line) => line.amount) ? 250 : 0);
    return () => { current = false; clearTimeout(timer); };
  }, [api, asked, canEdit, mounted, issueDate, saved]);
  const total = quote?.of === asked ? quote.is : null;
  const asksNumber = quote?.is.numberMissing ?? false;

  const patchLine = (key: number, patch: Partial<Line>) => setLines((current) => current.map((line) => (line.key === key ? { ...line, ...patch } : line)));

  useKeepDraft(draftKey, customer.trim() || dueDate || lines.some((line) => line.description.trim() || line.amount) ? { customer, issueDate, dueDate, lines: lines.map(({ description, amount }) => ({ description, amount })) } satisfies Draft : null);
  // Newest first, each name once: a customer billed before is picked, not typed.
  const customers = [...new Set(sorted.map((invoice) => invoice.customerName))].slice(0, 50);
  const daysToPay = (from: string, to: string) => Math.round((Date.parse(to) - Date.parse(from)) / 86_400_000);
  /** The days to pay of that customer's last invoice, or of the last one of all. */
  const propose = (name: string, issued: string) => {
    if (dueTouched) return;
    const dated = sorted.filter((invoice) => invoice.kind === "invoice" && invoice.dueDate);
    const last = dated.find((invoice) => invoice.customerName.toLowerCase() === name.trim().toLowerCase()) ?? dated[0];
    setDueDate(last ? addDays(issued, daysToPay(last.issueDate, last.dueDate!)) : "");
  };
  const clear = () => {
    sendKey.restart();
    setCustomer("");
    setIssueDate(todayIso());
    setDueDate("");
    setDueTouched(false);
    setLines([emptyLine()]);
    setErrors({});
    setRestored(false);
    setUnanswered(false);
    setSaved((count) => count + 1);
  };

  const validate = (): Errors => {
    const found: Errors = {};
    if (!customer.trim()) found.customer = text.validation.customer;
    if (!issueDate) found.issueDate = text.validation.issueDate;
    if (asksNumber && !gstNumber.trim()) found.gstNumber = text.validation.gstNumber;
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
    if (asksNumber) {
      const kept = await callApi<unknown>(`/api/businesses/${businessId}/profile`, "PUT", { identifiers: { gstNumber: gstNumber.trim() } });
      if (!kept.ok) { setErrors({ form: errorText(kept.status === 403 ? "GST_NUMBER_REQUIRED" : kept.code, copy) }); setBusy(false); return; }
      setQuote((current) => current && { ...current, is: { ...current.is, numberMissing: false } });
      setGstNumber("");
    }
    const body = {
      customerName: customer.trim(),
      issueDate,
      ...(dueDate ? { dueDate } : {}),
      lines: lines.map((line) => ({ description: line.description.trim(), netPence: typedPence(line.amount)! })),
    };
    const sent = await keyedSave(body, (keyed) => write<InvoiceView>(`${api}/invoices`, keyed), (saved) => {
      const invoice = saved as InvoiceView;
      return `${invoiceNumber(invoice)}, ${invoice.customerName}, ${poundsText(invoice.grossPence)}`;
    });
    if ("kept" in sent) { clear(); await onChanged(); setBusy(false); return; }
    const { result } = sent;
    if (!result.ok) {
      setErrors({ form: errorText(result.code, copy) });
      // Without an answer it may have been saved: the list below says so.
      if (result.status === 0) { setUnanswered(true); void onChanged(true); }
    } else {
      // Its own page: it still has to be sent. The form is left as it is, since emptying it would move the phone's history.
      sendKey.done();
      writeDraft(draftKey, null);
      router.push(withLocale(`/business/${businessId}/sales/invoices/${result.data.id}`, "new=1", locale));
      return;
    }
    setBusy(false);
  };

  const flow = useFormSteps({
    steps: withFields(text.steps, ["customer", "issueDate", "dueDate", "gstNumber"], ["description-", "amount-"], []),
    formRef, errors, validate, onErrors: setErrors, resetKey: saved,
  });

  const fieldProps = (name: string) => ({ error: errors[name] ?? null });
  const searching = query.trim() !== "";
  const found = [...invoices].sort(byOwed(today)).filter((invoice) => !searching || matchesSearch([invoice.customerName, invoiceNumber(invoice), poundsText(invoice.grossPence), poundsText(invoice.outstandingPence)].join(" "), query));
  const shown = found.slice(0, visible);
  const owing = (invoice: InvoiceView) => invoice.outstandingPence > 0;

  const statusBadge = (invoice: InvoiceView) => { const state = statusOf(invoice, copy, today); return PLAIN.some((key) => copy.status[key] === state.label) ? null : <Badge tone={state.tone}>{state.label}</Badge>; };
  // A column with nothing in it is not drawn.
  const anyStatus = shown.some((invoice) => statusBadge(invoice) !== null);

  let list;
  if (loadFailed && !loaded) list = <ErrorState title={copy.loadError} body={copy.loadErrorBody} retry={{ label: copy.retry, onClick: onRetry }} />;
  else if (!loaded) list = <LoadingState label={copy.loading} />;
  else {
    list = (
      <>
        {loadFailed && <ErrorState title={copy.loadError} body={copy.loadErrorBody} retry={{ label: copy.retry, onClick: onRetry }} />}
        <div className={`${compact.table} ${styles.invoices}`}>
          <DataTable
            caption={text.tableCaption}
            captionHidden
            actionsHeader={text.columns.actions}
            rows={shown}
            rowKey={(invoice) => invoice.id}
            empty={searching
              ? <EmptyState title={fill(search.none, { q: query.trim() })} body={search.hint} action={<Button variant="secondary" onClick={() => setQuery("")}>{search.clear}</Button>} />
              : canEdit ? null : <p className={compact.muted}>{text.emptyTitle}</p>}
            columns={[
              {
                key: "number", header: text.columns.customer, primary: true,
                cell: (invoice) => (
                  <Link className={styles.rowLink} href={hrefFor(`/business/${businessId}/sales/invoices/${invoice.id}`)}>
                    <span className="sr-only">{copy.common.view} {invoiceNumber(invoice)}: </span>
                    <span>{invoice.customerName}</span>
                    <span className={styles.subtle}>{invoiceNumber(invoice)}{invoice.kind === "credit_note" ? ` · ${text.creditNote}` : ""}</span>
                  </Link>
                ),
              },
              { key: "date", header: text.columns.date, nowrap: true, hideOnPhone: owing, cell: (invoice) => dateText(invoice.issueDate, locale) },
              {
                key: "due", header: text.columns.due, nowrap: true, hideOnPhone: (invoice) => !owing(invoice),
                cell: (invoice) => {
                  if (!owing(invoice)) return invoice.dueDate ? dateText(invoice.dueDate, locale) : "—";
                  if (!invoice.dueDate) return text.noDueDate;
                  const due = dueText(invoice.dueDate, today, locale);
                  return <span className={due.late ? "lh-late" : undefined}>{due.text}</span>;
                },
              },
              { key: "total", header: text.columns.total, align: "end", hideOnPhone: owing, cell: (invoice) => poundsText(invoice.kind === "credit_note" ? -invoice.grossPence : invoice.grossPence) },
              { key: "owed", header: text.columns.owed, align: "end", hideOnPhone: (invoice) => !owing(invoice), cell: (invoice) => (owing(invoice) ? poundsText(invoice.outstandingPence) : "—") },
              ...(anyStatus ? [{ key: "status", header: text.columns.status, cell: statusBadge }] : []),
            ]}
            actions={(invoice) => {
              const number = invoiceNumber(invoice);
              return (
                <span className={styles.pdf}><ButtonLink variant="secondary" href={`${api}/invoices/${invoice.id}/pdf`} target="_blank" rel="noopener">{copy.common.pdf}<span className="sr-only"> {number}, {copy.common.opensNewTab}</span></ButtonLink></span>
              );
            }}
          />
        </div>
        {found.length > shown.length && (
          <div className={styles.moreRow}>
            <Button variant="secondary" onClick={() => setVisible((current) => current + PAGE)}>{search.more}</Button>
            <p className={compact.muted}>{fill(search.showing, { shown: shown.length, total: found.length })}</p>
          </div>
        )}
      </>
    );
  }

  return (
    <section className={styles.list} aria-labelledby="invoices-title">
      <h2 className="sr-only" id="invoices-title">{text.title}</h2>
      {invoices.length > 0 && <p className={styles.summary}>{fill(text.owedTotal, { amount: poundsText(owed) })}{overdue > 0 && <> · <span className={`lh-late ${styles.together}`}>{fill(text.overduePart, { amount: poundsText(overdue) })}</span></>}</p>}
      {canEdit && mounted && (
        <details className={styles.create} id="new-invoice" open={(loaded && invoices.length === 0) || draft !== null || unanswered}>
          <summary>{text.newTitle}</summary>
          {restored && <DraftNote onClear={clear} />}
          <form className={styles.form} ref={formRef} noValidate onSubmit={flow.onSubmit((event) => { event.preventDefault(); void submit(); })}>
            <FormSteps
              flow={flow}
              end={(
                <>
                  {errors.form && <Notice tone="error">{errors.form}</Notice>}
                  <p className={styles.issueNote}>{text.issueNote}</p>
                  <div className="lh-actions">
                    <Button variant="primary" type="submit" busy={busy} busyLabel={copy.common.working}>{total && total.grossPence > 0 ? fill(text.createFor, { amount: poundsText(total.grossPence) }) : text.create}</Button>
                  </div>
                </>
              )}
            >
            <FormStep n={0}>
            <div className={styles.who}>
            <Field label={text.customer} {...fieldProps("customer")}>
              {(control) => <TextInput {...control} value={customer} maxLength={200} autoComplete="off" list={customers.length > 0 ? customersId : undefined} disabled={busy} onChange={(event) => { setCustomer(event.target.value); propose(event.target.value, issueDate); }} />}
            </Field>
              <Field label={text.issueDate} {...fieldProps("issueDate")}>
                {(control) => <TextInput {...control} type="date" value={issueDate} disabled={busy} onChange={(event) => { setIssueDate(event.target.value); propose(customer, event.target.value); }} />}
              </Field>
              <Field label={text.dueDate} hint={!dueDate ? text.dueWhy : !dueTouched ? fill(text.dueSame, { n: daysToPay(issueDate, dueDate) }) : undefined} {...fieldProps("dueDate")}>
                {(control) => (
                  <DateQuick {...control} value={dueDate} min={issueDate || undefined} disabled={busy} onChange={(value) => { setDueDate(value); setDueTouched(true); }}
                    shortcuts={[{ label: text.days14, value: addDays(issueDate, 14) }, { label: text.days30, value: addDays(issueDate, 30) }]} />
                )}
              </Field>
            </div>
            {customers.length > 0 && <datalist id={customersId}>{customers.map((name) => <option key={name} value={name} />)}</datalist>}
            {asksNumber && (
              <Field label={text.gstNumber} hint={text.gstNumberHint} {...fieldProps("gstNumber")}>
                {(control) => <TextInput {...control} value={gstNumber} maxLength={100} inputMode="numeric" autoComplete="off" disabled={busy} onChange={(event) => setGstNumber(event.target.value)} />}
              </Field>
            )}
            </FormStep>
            <FormStep n={1}>
            <fieldset className={styles.fieldset}>
              <legend>{text.linesLegend}</legend>
              {lines.map((line, index) => (
                <div className={styles.line} key={line.key}>
                  {lines.length > 1 && <p className={styles.rowTitle}>{fill(text.lineLabel, { n: index + 1 })}</p>}
                  <div className={styles.lineGrid}>
                    <Field label={text.lineDescription} {...fieldProps(`description-${line.key}`)}>
                      {(control) => <TextInput {...control} value={line.description} maxLength={300} autoComplete="off" disabled={busy} onChange={(event) => patchLine(line.key, { description: event.target.value })} />}
                    </Field>
                    <Field label={text.lineAmount} {...fieldProps(`amount-${line.key}`)}>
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
            <p className={styles.previewLine}>{typedTotal === 0 ? null : !total ? fill(text.beforeGst, { amount: poundsText(typedTotal) }) : total.registered ? fill(text.withGst, { net: poundsText(total.netPence), gst: poundsText(total.gstPence), total: poundsText(total.grossPence) }) : fill(text.noGst, { total: poundsText(total.grossPence) })}</p>
            </FormStep>
            <FormStep n={2}>
              <dl className={styles.check}>
                <div><dt>{text.customer}</dt><dd>{customer}</dd></div>
                <div><dt>{text.issueDate}</dt><dd>{issueDate ? dateText(issueDate, locale) : copy.common.none}</dd></div>
                <div><dt>{text.columns.due}</dt><dd>{dueDate ? dateText(dueDate, locale) : copy.common.none}</dd></div>
                {lines.map((line) => <div key={line.key}><dt>{line.description}</dt><dd>{poundsText(typedPence(line.amount) ?? 0)}</dd></div>)}
                {total && !total.registered ? null : <div><dt>{text.checkTotal}</dt><dd>{poundsText(typedTotal)}</dd></div>}
                {total?.registered ? <div><dt>{text.checkGst}</dt><dd>{poundsText(total.gstPence)}</dd></div> : null}
                {total ? <div data-testid="invoice-total"><dt>{text.columns.total}</dt><dd>{poundsText(total.grossPence)}</dd></div> : null}
              </dl>
            </FormStep>
            {total ? null : (
              <FormStep n={[1, 2]}>
                <p className="lh-field-hint">{text.gstNote}</p>
              </FormStep>
            )}
            </FormSteps>
          </form>
        </details>
      )}
      {invoices.length >= SEARCH_FROM || searching ? <SearchBox label={text.search} value={query} onChange={(next) => { setQuery(next); setVisible(PAGE); }} /> : null}
      <p className="sr-only" role="status">{searching ? fill(found.length === 1 ? search.foundOne : search.found, { n: found.length }) : ""}</p>
      {list}
    </section>
  );
}
