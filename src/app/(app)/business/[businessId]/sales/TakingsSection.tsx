"use client";

import { useEffect, useRef, useState } from "react";

import { withLocale } from "@/i18n/locale";
import { sumPence } from "@/modules/accounting/money";
import type { AccountHeading } from "@/modules/accounting/heading-service";
import type { MoneyAccountWithOpening } from "@/modules/accounting/money-service";
import { AmountInput, Badge, Button, ButtonLink, DataTable, DraftNote, EmptyState, ErrorState, Field, FormStep, FormSteps, LoadingState, Notice, readDraft, SegmentedChoice, Select, TextInput, useConfirm, useFormSteps, useKeepDraft, useKeyedSave, useSendKey, useToast, withFields } from "@/ui/primitives";

import compact from "../calendar/compact.module.css";
import { dateText, fill, poundsText, todayIso, typedPence } from "./money-format";
import { callApi, errorText, focusInvalidSoon, useMounted, writer, type SectionProps, type Taking } from "./sales-api";
import styles from "./sales.module.css";

const METHODS = ["cash", "card", "transfer", "other"] as const;
const KINDS = ["sales", "service_charge", "tip", "deposit"] as const;
type Row = { key: number; method: (typeof METHODS)[number]; kind: (typeof KINDS)[number]; amount: string; compulsory: "" | "yes" | "no"; passed: string; note: string };
type Errors = Record<string, string>;
type Draft = { date: string; rows: Array<Omit<Row, "key">> };

const usable = (heading: AccountHeading) => heading.group === "income" && heading.isActive && heading.blockedReason === null;

export function TakingsSection({ copy, locale, businessId, canEdit, onForbidden }: SectionProps) {
  const text = copy.takings;
  const api = `/api/businesses/${businessId}`;
  const toast = useToast();
  const confirm = useConfirm();
  const formRef = useRef<HTMLFormElement>(null);
  const nextKey = useRef(1);
  const newRow = (): Row => ({ key: nextKey.current++, method: "card", kind: "sales", amount: "", compulsory: "", passed: "", note: "" });
  const [takings, setTakings] = useState<Taking[]>([]);
  const [accounts, setAccounts] = useState<MoneyAccountWithOpening[]>([]);
  const [headings, setHeadings] = useState<AccountHeading[]>([]);
  const [loaded, setLoaded] = useState(false);
  // With nothing recorded yet, or a list that did not load, the form is what the person came for. Decided once, so a save does not close it.
  const [startOpen, setStartOpen] = useState(false);
  const decided = useRef(false);
  const [loadFailed, setLoadFailed] = useState(false);
  const draftKey = `sales-takings:${businessId}`;
  const [draft] = useState(() => readDraft<Draft>(draftKey));
  const [restored, setRestored] = useState(draft !== null);
  const [date, setDate] = useState(draft?.date ?? todayIso());
  const [rows, setRows] = useState<Row[]>(() => draft?.rows.map((row) => ({ ...row, key: nextKey.current++ })) ?? [{ key: 0, method: "card", kind: "sales", amount: "", compulsory: "", passed: "", note: "" }]);
  const [cashAccountId, setCashAccountId] = useState("");
  const [headingId, setHeadingId] = useState("");
  const [errors, setErrors] = useState<Errors>({});
  const [busy, setBusy] = useState<string | null>(null);
  // A double click, a retry or a retry after a reload sends the same key, so the server records them once.
  const sendKey = useSendKey(draftKey);
  const keyedSave = useKeyedSave(sendKey);
  const [saved, setSaved] = useState(0);
  const [listError, setListError] = useState("");
  const mounted = useMounted();
  const write = writer(onForbidden);

  const cashAccounts = accounts.filter((account) => account.kind === "cash" && account.isActive);
  const incomeHeadings = headings.filter(usable);
  const hasCash = rows.some((row) => row.method === "cash");
  const plainHref = (path: string) => withLocale(path, "", locale);

  /** `quiet`: a look after a failed save, whose own message is already on screen. */
  const load = async (quiet = false) => {
    const [list, accountList, headingList] = await Promise.all([
      callApi<Taking[]>(`${api}/sales/takings`),
      callApi<MoneyAccountWithOpening[]>(`${api}/money-accounts`),
      callApi<AccountHeading[]>(`${api}/headings`),
    ]);
    if (quiet && !list.ok) return;
    // The accounts and categories do not depend on the list, so a failed list never hides the form's choices.
    const cash = accountList.ok ? accountList.data.filter((account) => account.kind === "cash" && account.isActive) : [];
    const income = headingList.ok ? headingList.data.filter(usable) : [];
    setAccounts(accountList.ok ? accountList.data : []);
    setHeadings(headingList.ok ? headingList.data : []);
    setCashAccountId((current) => (cash.some((account) => account.id === current) ? current : cash.length === 1 ? cash[0].id : ""));
    setHeadingId((current) => (income.some((heading) => heading.id === current) ? current : income.length === 1 ? income[0].id : ""));
    if (list.ok) setTakings(list.data);
    if (!decided.current) setStartOpen(!list.ok || list.data.length === 0 || draft !== null);
    decided.current = true;
    setLoadFailed(!list.ok);
    setLoaded(true);
  };

  useEffect(() => { void load(); }, [businessId]);

  const patchRow = (key: number, patch: Partial<Row>) => setRows((current) => current.map((row) => (row.key === key ? { ...row, ...patch } : row)));

  useKeepDraft(draftKey, rows.some((row) => row.amount || row.note.trim() || row.passed.trim()) ? { date, rows: rows.map(({ method, kind, amount, compulsory, passed, note }) => ({ method, kind, amount, compulsory, passed, note })) } satisfies Draft : null);
  const clear = () => {
    sendKey.restart();
    setRows([newRow()]);
    setErrors({});
    setRestored(false);
    setSaved((count) => count + 1);
  };

  const validate = (): Errors => {
    const found: Errors = {};
    if (!date) found.date = text.validation.date;
    rows.forEach((row) => {
      if (typedPence(row.amount) === null) found[`amount-${row.key}`] = text.validation.amount;
      if (row.kind === "service_charge") {
        if (!row.compulsory) found[`compulsory-${row.key}`] = text.validation.compulsory;
        if (!row.passed.trim()) found[`passed-${row.key}`] = text.validation.passed;
      }
    });
    if (hasCash && !cashAccountId) found.cashAccountId = text.validation.cashAccount;
    if (hasCash && !headingId) found.headingId = text.validation.cashHeading;
    return found;
  };

  const submit = async () => {
    const found = validate();
    setErrors(found);
    if (Object.keys(found).length > 0) { focusInvalidSoon(formRef.current); return; }
    setBusy("save");
    const body = {
      date,
      ...(hasCash ? { cashAccountId, headingId } : {}),
      rows: rows.map((row) => ({
        method: row.method,
        kind: row.kind,
        grossPence: typedPence(row.amount)!,
        ...(row.kind === "service_charge" ? { serviceChargeCompulsory: row.compulsory === "yes", serviceChargePassedToStaff: row.passed.trim() } : {}),
        ...(row.note.trim() ? { notes: row.note.trim() } : {}),
      })),
    };
    const sent = await keyedSave(body, (keyed) => write<Taking[]>(`${api}/sales/takings`, keyed), (saved) => {
      const takings = saved as Taking[];
      return `${dateText(takings[0].takingDate, locale)}, ${poundsText(sumPence(takings.map((taking) => taking.grossPence)))}`;
    });
    if ("kept" in sent) { clear(); await load(); setBusy(null); return; }
    const { result } = sent;
    if (!result.ok) {
      setErrors({ form: errorText(result.code, copy) });
      // Without an answer it may have been saved: the list below says so.
      if (result.status === 0) void load(true);
    } else {
      sendKey.done();
      clear();
      toast.show({ message: fill(text.savedDetail, { date: dateText(date, locale), amount: poundsText(sumPence(body.rows.map((row) => row.grossPence))) }) });
      setListError("");
      await load();
    }
    setBusy(null);
  };

  const cancelTaking = async (taking: Taking) => {
    const agreed = await confirm({
      title: fill(text.confirmCancelTitle, { date: dateText(taking.takingDate, locale), amount: poundsText(taking.grossPence) }),
      body: text.confirmCancel,
      confirmLabel: text.cancel,
      cancelLabel: copy.common.keep,
      tone: "danger",
    });
    if (!agreed) return;
    setBusy(taking.id);
    setListError("");
    const result = await write(`${api}/sales/takings/${taking.id}/void`, {});
    if (result.ok) {
      toast.show({ message: text.cancelDone });
      await load();
    } else {
      setListError(errorText(result.code, copy));
    }
    setBusy(null);
  };

  const flow = useFormSteps({
    steps: withFields(text.steps, ["date", "amount-"], ["compulsory-", "passed-"], ...(hasCash ? [["cashAccountId", "headingId"]] : [])),
    formRef, errors, validate, onErrors: setErrors, resetKey: saved,
  });

  const sorted = [...takings].sort((a, b) => b.takingDate.localeCompare(a.takingDate) || b.createdAt.localeCompare(a.createdAt));
  const fieldError = (name: string) => ({ error: errors[name] ?? null });

  let list;
  if (!loaded) list = <LoadingState label={copy.loading} />;
  else if (loadFailed) list = <ErrorState title={copy.loadError} body={copy.loadErrorBody} retry={{ label: copy.retry, onClick: () => void load() }} />;
  else {
    list = (
      <>
        <div className={compact.table}>
          <DataTable
            compact
            caption={text.tableCaption}
            captionHidden
            actionsHeader={text.columns.actions}
            rows={sorted}
            rowKey={(taking) => taking.id}
            empty={<EmptyState title={text.emptyTitle} body={text.empty} />}
            columns={[
              { key: "date", header: text.columns.date, primary: true, cell: (taking) => dateText(taking.takingDate, locale) },
              { key: "method", header: text.columns.method, hideLabelInCard: true, cell: (taking) => text.methods[taking.method] },
              {
                key: "kind", header: text.columns.kind, hideLabelInCard: true,
                cell: (taking) => (
                  <>
                    {text.kinds[taking.kind]}
                    {taking.kind === "service_charge" && taking.serviceChargeCompulsory !== null && (
                      <span className={styles.subtle}>{fill(text.serviceChargeLine, { compulsory: taking.serviceChargeCompulsory ? text.compulsory : text.optional, how: taking.serviceChargePassedToStaff ?? "" })}</span>
                    )}
                  </>
                ),
              },
              { key: "amount", header: text.columns.amount, align: "end", lead: true, cell: (taking) => poundsText(taking.grossPence) },
              { key: "gst", header: text.columns.gst, align: "end", cell: (taking) => poundsText(taking.gstPence) },
              { key: "status", header: text.columns.status, hideLabelInCard: true, cell: (taking) => (taking.voidedAt ? <Badge tone="negative">{text.cancelled}</Badge> : <Badge tone="neutral">{text.recorded}</Badge>) },
            ]}
            actions={canEdit ? (taking) => {
              if (taking.voidedAt) return null;
              const label = fill(text.cancelFor, { method: text.methods[taking.method], kind: text.kinds[taking.kind], date: dateText(taking.takingDate, locale), amount: poundsText(taking.grossPence) });
              return (
                <div className="lh-row-actions">
                  <Button variant="quiet" disabled={busy !== null} onClick={() => void cancelTaking(taking)}>{text.cancel}<span className="sr-only"> {label}</span></Button>
                </div>
              );
            } : undefined}
          />
        </div>
        {listError && <Notice tone="error">{listError}</Notice>}
      </>
    );
  }

  return (
    <section className={styles.list} aria-labelledby="takings-title">
      <h2 className="sr-only" id="takings-title">{text.title}</h2>
      <p className={`${compact.muted} ${styles.about}`}>{text.intro}</p>
      {canEdit && mounted && (
        <details className={styles.create} open={startOpen}>
          <summary>{text.formTitle}</summary>
          {restored && <DraftNote onClear={() => { clear(); setDate(todayIso()); }} />}
          <form className={styles.form} ref={formRef} noValidate onSubmit={flow.onSubmit((event) => { event.preventDefault(); void submit(); })}>
            <FormSteps
              flow={flow}
              end={(
                <>
                  {errors.form && <Notice tone="error">{errors.form}</Notice>}
                  <div className="lh-actions">
                    <Button variant="primary" type="submit" busy={busy === "save"} busyLabel={copy.common.working} disabled={busy !== null}>{text.save}</Button>
                  </div>
                </>
              )}
            >
            <FormStep n={0}>
            <Field label={text.date} {...fieldError("date")}>
              {(control) => <TextInput {...control} type="date" value={date} disabled={busy !== null} onChange={(event) => setDate(event.target.value)} />}
            </Field>
            </FormStep>
            <FormStep n={[0, 1]}>
            <fieldset className={styles.fieldset}>
              <legend>{text.rowsLegend}</legend>
              {rows.map((row, index) => (
                <div className={styles.line} key={row.key}>
                  <p className={styles.rowTitle}>{fill(text.rowLabel, { n: index + 1 })}</p>
                  <div className={styles.lineGridTakings}>
                    <FormStep n={0}><Field label={text.method}>
                      {(control) => (
                        <Select {...control} value={row.method} disabled={busy !== null} onChange={(event) => patchRow(row.key, { method: event.target.value as Row["method"] })}>
                          {METHODS.map((method) => <option key={method} value={method}>{text.methods[method]}</option>)}
                        </Select>
                      )}
                    </Field>
                    </FormStep>
                    <FormStep n={1}><Field label={text.kind}>
                      {(control) => (
                        <Select {...control} value={row.kind} disabled={busy !== null} onChange={(event) => patchRow(row.key, { kind: event.target.value as Row["kind"] })}>
                          {KINDS.map((kind) => <option key={kind} value={kind}>{text.kinds[kind]}</option>)}
                        </Select>
                      )}
                    </Field>
                    </FormStep>
                    <FormStep n={0}><Field label={text.amount} {...fieldError(`amount-${row.key}`)}>
                      {(control) => <AmountInput {...control} value={row.amount} disabled={busy !== null} onValueChange={(value) => patchRow(row.key, { amount: value })} />}
                    </Field>
                    </FormStep>
                  </div>
                  <FormStep n={1}>
                  {row.kind === "tip" && <p className="lh-field-hint">{text.tipHint}</p>}
                  {row.kind === "service_charge" && (
                    <>
                      <div data-invalid={errors[`compulsory-${row.key}`] ? "true" : undefined}>
                        <SegmentedChoice
                          legend={text.serviceChargeCompulsory}
                          name={`tak-compulsory-${row.key}`}
                          value={row.compulsory}
                          options={[{ value: "yes", label: copy.common.yes }, { value: "no", label: copy.common.no }]}
                          onChange={(answer) => patchRow(row.key, { compulsory: answer as Row["compulsory"] })}
                        />
                        <p className="lh-field-hint">{text.serviceChargeCompulsoryHint}</p>
                        {errors[`compulsory-${row.key}`] && <p className="lh-field-error" role="alert"><span>{errors[`compulsory-${row.key}`]}</span></p>}
                      </div>
                      <Field label={text.serviceChargePassed} hint={text.serviceChargePassedHint} {...fieldError(`passed-${row.key}`)}>
                        {(control) => <TextInput {...control} value={row.passed} maxLength={500} autoComplete="off" disabled={busy !== null} onChange={(event) => patchRow(row.key, { passed: event.target.value })} />}
                      </Field>
                    </>
                  )}
                  <Field label={text.note}>
                    {(control) => <TextInput {...control} value={row.note} maxLength={500} autoComplete="off" disabled={busy !== null} onChange={(event) => patchRow(row.key, { note: event.target.value })} />}
                  </Field>
                  </FormStep>
                  {rows.length > 1 && (
                    <FormStep n={0}>
                    <div className="lh-actions">
                      <Button variant="quiet" disabled={busy !== null} onClick={() => setRows((current) => current.filter((item) => item.key !== row.key))}>{fill(text.removeRow, { n: index + 1 })}</Button>
                    </div>
                    </FormStep>
                  )}
                </div>
              ))}
              <FormStep n={0}>
              <div className="lh-actions">
                <Button variant="secondary" disabled={busy !== null} onClick={() => setRows((current) => [...current, newRow()])}>{text.addRow}</Button>
              </div>
              </FormStep>
            </fieldset>
            </FormStep>
            {hasCash && (
              <FormStep n={2}>
              <div className={styles.lineGridTakings}>
                {cashAccounts.length === 0 ? (
                  <div className={styles.stack}>
                    <Notice tone="warning" action={<ButtonLink variant="secondary" href={plainHref(`/business/${businessId}/settings/accounts`)}>{text.noCashAccountLink}</ButtonLink>}>{text.noCashAccount}</Notice>
                    {errors.cashAccountId && <p className="lh-field-error" role="alert"><span>{errors.cashAccountId}</span></p>}
                  </div>
                ) : (
                  <Field label={text.cashAccount} hint={text.cashAccountHint} {...fieldError("cashAccountId")}>
                    {(control) => (
                      <Select {...control} value={cashAccountId} disabled={busy !== null} onChange={(event) => setCashAccountId(event.target.value)}>
                        <option value="">{text.chooseAccount}</option>
                        {cashAccounts.map((account) => <option key={account.id} value={account.id}>{account.name}</option>)}
                      </Select>
                    )}
                  </Field>
                )}
                {incomeHeadings.length === 0 ? (
                  <div className={styles.stack}>
                    <Notice tone="warning" action={<ButtonLink variant="secondary" href={plainHref(`/business/${businessId}/settings/workbook`)}>{text.noIncomeHeadingLink}</ButtonLink>}>{text.noIncomeHeading}</Notice>
                    {errors.headingId && <p className="lh-field-error" role="alert"><span>{errors.headingId}</span></p>}
                  </div>
                ) : (
                  <Field label={text.cashHeading} {...fieldError("headingId")}>
                    {(control) => (
                      <Select {...control} value={headingId} disabled={busy !== null} onChange={(event) => setHeadingId(event.target.value)}>
                        <option value="">{text.chooseHeading}</option>
                        {incomeHeadings.map((heading) => <option key={heading.id} value={heading.id}>{heading.displayName}</option>)}
                      </Select>
                    )}
                  </Field>
                )}
              </div>
              </FormStep>
            )}
            </FormSteps>
          </form>
        </details>
      )}
      {list}
    </section>
  );
}
