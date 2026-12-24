"use client";

import { useEffect, useRef, useState } from "react";

import { AmountInput, Badge, Button, DataTable, EmptyState, ErrorState, Field, FormStep, FormSteps, LoadingState, Notice, TextInput, useConfirm, useFormSteps, useToast, withFields } from "@/ui/primitives";

import compact from "../calendar/compact.module.css";
import { dateText, fill, poundsText, todayIso, typedPence, typedPounds } from "./money-format";
import { callApi, errorText, focusInvalidSoon, useMounted, writer, type Settlement, type SectionProps } from "./sales-api";
import styles from "./sales.module.css";

type Errors = Record<string, string>;
type Rejected = { line: number; reason: string };
type ImportResult = { recorded: unknown[] | number; rejected: Rejected[] };

export function PayoutsSection({ copy, locale, businessId, canEdit, onForbidden }: SectionProps) {
  const text = copy.payouts;
  const api = `/api/businesses/${businessId}/sales`;
  const toast = useToast();
  const confirm = useConfirm();
  const fileInput = useRef<HTMLInputElement>(null);
  const recordForm = useRef<HTMLFormElement>(null);
  const importForm = useRef<HTMLFormElement>(null);
  const [settlements, setSettlements] = useState<Settlement[]>([]);
  const [loaded, setLoaded] = useState(false);
  // With nothing recorded yet, or a list that did not load, the form is what the person came for. Decided once, so a save does not close it.
  const [startOpen, setStartOpen] = useState(false);
  const decided = useRef(false);
  const [loadFailed, setLoadFailed] = useState(false);
  const [date, setDate] = useState(todayIso());
  const [provider, setProvider] = useState("");
  const [reference, setReference] = useState("");
  const [gross, setGross] = useState("");
  const [fees, setFees] = useState("");
  const [refunds, setRefunds] = useState("");
  const [saved, setSaved] = useState(0);
  const [importProvider, setImportProvider] = useState("");
  const [errors, setErrors] = useState<Errors>({});
  const [importErrors, setImportErrors] = useState<Errors>({});
  const [busy, setBusy] = useState<string | null>(null);
  const [importResult, setImportResult] = useState<ImportResult | null>(null);
  const [listError, setListError] = useState("");
  const mounted = useMounted();
  const write = writer(onForbidden);

  const load = async () => {
    const result = await callApi<Settlement[]>(`${api}/settlements`);
    if (result.ok) setSettlements(result.data);
    if (!decided.current) setStartOpen(!result.ok || result.data.length === 0);
    decided.current = true;
    setLoadFailed(!result.ok);
    setLoaded(true);
  };

  useEffect(() => { void load(); }, [businessId]);

  const grossPence = typedPence(gross);
  const feesPence = fees.trim() ? typedPounds(fees) : 0;
  const refundsPence = refunds.trim() ? typedPounds(refunds) : 0;
  const payoutPence = grossPence !== null && feesPence !== null && refundsPence !== null ? grossPence - feesPence - refundsPence : null;

  const validate = (): Errors => {
    const found: Errors = {};
    if (!date) found.date = text.validation.date;
    if (!provider.trim()) found.provider = text.validation.provider;
    if (grossPence === null) found.gross = text.validation.gross;
    if (feesPence === null) found.fees = text.validation.optionalAmount;
    if (refundsPence === null) found.refunds = text.validation.optionalAmount;
    if (payoutPence !== null && payoutPence < 0) found.gross = text.validation.tooMuch;
    return found;
  };
  const flow = useFormSteps({
    steps: withFields(text.steps, ["date", "provider"], ["gross"], ["fees", "refunds"], []),
    formRef: recordForm, errors, validate, onErrors: setErrors, resetKey: saved,
  });

  const submit = async () => {
    const found = validate();
    setErrors(found);
    if (Object.keys(found).length > 0) { focusInvalidSoon(recordForm.current); return; }
    setBusy("save");
    // No idempotency key: the server has none for payouts and the body is validated. The busy state is the only guard.
    const result = await write<Settlement>(`${api}/settlements`, {
      date,
      provider: provider.trim(),
      ...(reference.trim() ? { reference: reference.trim() } : {}),
      grossPence,
      feesPence,
      refundsPence,
    });
    if (!result.ok) {
      setErrors({ form: errorText(result.code, copy) });
    } else {
      setGross(""); setFees(""); setRefunds(""); setReference("");
      setSaved((count) => count + 1);
      toast.show({ message: text.saved });
      setListError("");
      await load();
    }
    setBusy(null);
  };

  const submitImport = async () => {
    const found: Errors = {};
    const file = fileInput.current?.files?.[0];
    if (!importProvider.trim()) found.provider = text.validation.provider;
    if (!file) found.file = text.validation.file;
    setImportErrors(found);
    setImportResult(null);
    if (Object.keys(found).length > 0 || !file) { focusInvalidSoon(importForm.current); return; }
    setBusy("import");
    const csv = await file.text().catch(() => null);
    const result = csv === null ? null : await write<ImportResult>(`${api}/settlements/import`, { provider: importProvider.trim(), csv });
    if (!result || !result.ok) {
      setImportErrors({ form: errorText(result?.ok === false ? result.code : undefined, copy) });
    } else {
      setImportResult(result.data);
      if (fileInput.current) fileInput.current.value = "";
      await load();
    }
    setBusy(null);
  };

  const cancelPayout = async (settlement: Settlement) => {
    const agreed = await confirm({
      title: fill(text.confirmCancelTitle, { provider: settlement.provider, date: dateText(settlement.settlementDate, locale), amount: poundsText(settlement.payoutPence) }),
      body: text.confirmCancel,
      confirmLabel: text.cancel,
      cancelLabel: copy.common.keep,
      tone: "danger",
    });
    if (!agreed) return;
    setBusy(settlement.id);
    setListError("");
    const result = await write(`${api}/settlements/${settlement.id}/void`, {});
    if (result.ok) {
      toast.show({ message: text.cancelDone });
      await load();
    } else {
      setListError(errorText(result.code, copy));
    }
    setBusy(null);
  };

  const reasonText = (reason: string) => (reason === "date or amount could not be read" ? text.reasons.unreadable : reason === "amounts do not add up" ? text.reasons.mismatch : reason);
  const recordedCount = importResult ? (Array.isArray(importResult.recorded) ? importResult.recorded.length : importResult.recorded) : 0;
  const sorted = [...settlements].sort((a, b) => b.settlementDate.localeCompare(a.settlementDate) || b.createdAt.localeCompare(a.createdAt));
  const idle = busy === null;
  const fieldError = (errorsOf: Errors, name: string) => ({ error: errorsOf[name] ?? null });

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
            rowKey={(settlement) => settlement.id}
            empty={<EmptyState title={text.emptyTitle} body={text.empty} />}
            columns={[
              { key: "date", header: text.columns.date, primary: true, cell: (settlement) => dateText(settlement.settlementDate, locale) },
              { key: "provider", header: text.columns.provider, hideLabelInCard: true, cell: (settlement) => settlement.provider },
              { key: "reference", header: text.columns.reference, cell: (settlement) => settlement.reference ?? copy.common.none },
              { key: "gross", header: text.columns.gross, align: "end", cell: (settlement) => poundsText(settlement.grossPence) },
              { key: "fees", header: text.columns.fees, align: "end", cell: (settlement) => poundsText(settlement.feesPence) },
              { key: "refunds", header: text.columns.refunds, align: "end", cell: (settlement) => poundsText(settlement.refundsPence) },
              { key: "payout", header: text.columns.payout, align: "end", cell: (settlement) => poundsText(settlement.payoutPence) },
              { key: "status", header: text.columns.status, hideLabelInCard: true, cell: (settlement) => (settlement.voidedAt ? <Badge tone="negative">{text.cancelled}</Badge> : <Badge tone="neutral">{text.recorded}</Badge>) },
            ]}
            actions={canEdit ? (settlement) => {
              if (settlement.voidedAt) return null;
              return (
                <div className="lh-row-actions">
                  <Button variant="quiet" disabled={!idle} onClick={() => void cancelPayout(settlement)}>
                    {text.cancel}<span className="sr-only"> {fill(text.cancelFor, { provider: settlement.provider, date: dateText(settlement.settlementDate, locale), amount: poundsText(settlement.payoutPence) })}</span>
                  </Button>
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
    <section className={styles.list} aria-labelledby="payouts-title">
      <h2 className="sr-only" id="payouts-title">{text.title}</h2>
      <p className={`${compact.muted} ${styles.about}`}>{text.intro}</p>
      {canEdit && mounted && (
          <details className={styles.create} open={startOpen}>
            <summary>{text.formTitle}</summary>
            <form className={styles.form} ref={recordForm} noValidate onSubmit={flow.onSubmit((event) => { event.preventDefault(); void submit(); })}>
              <FormSteps
                flow={flow}
                end={(
                  <>
                    {errors.form && <Notice tone="error">{errors.form}</Notice>}
                    <div className="lh-actions">
                      <Button variant="primary" type="submit" busy={busy === "save"} busyLabel={copy.common.working} disabled={!idle}>{text.save}</Button>
                    </div>
                  </>
                )}
              >
              <FormStep n={0}>
              <div className={styles.twoColumns}>
                <Field label={text.date} {...fieldError(errors, "date")}>
                  {(control) => <TextInput {...control} type="date" value={date} disabled={!idle} onChange={(event) => setDate(event.target.value)} />}
                </Field>
                <Field label={text.provider} {...fieldError(errors, "provider")}>
                  {(control) => <TextInput {...control} value={provider} maxLength={100} autoComplete="off" disabled={!idle} onChange={(event) => setProvider(event.target.value)} />}
                </Field>
              </div>
              </FormStep>
              <FormStep n={3}>
              <Field label={text.reference}>
                {(control) => <TextInput {...control} value={reference} maxLength={100} autoComplete="off" disabled={!idle} onChange={(event) => setReference(event.target.value)} />}
              </Field>
              </FormStep>
              <FormStep n={[1, 2]}>
              <div className={styles.threeColumns}>
                <FormStep n={1}>
                <Field label={text.gross} {...fieldError(errors, "gross")}>
                  {(control) => <AmountInput {...control} value={gross} disabled={!idle} onValueChange={setGross} />}
                </Field>
                </FormStep>
                <FormStep n={2}>
                <Field label={text.fees} hint={text.feeHint} {...fieldError(errors, "fees")}>
                  {(control) => <AmountInput {...control} value={fees} disabled={!idle} onValueChange={setFees} />}
                </Field>
                <Field label={text.refunds} hint={text.feeHint} {...fieldError(errors, "refunds")}>
                  {(control) => <AmountInput {...control} value={refunds} disabled={!idle} onValueChange={setRefunds} />}
                </Field>
                </FormStep>
              </div>
              </FormStep>
              <FormStep n={[2, 3]}>
                {payoutPence !== null && payoutPence >= 0 && <p className={styles.previewLine}>{fill(text.payoutPreview, { amount: poundsText(payoutPence) })}</p>}
              </FormStep>
              </FormSteps>
            </form>
          </details>
      )}
      {list}
      {canEdit && mounted && (
          <details className={`lh-disclosure ${styles.extra}`}>
            <summary>{text.importTitle}</summary>
            <form className={styles.form} ref={importForm} noValidate onSubmit={(event) => { event.preventDefault(); void submitImport(); }}>
              <p className="lh-field-hint">{text.importHint}</p>
              <div className={styles.twoColumns}>
                <Field label={text.importProvider} {...fieldError(importErrors, "provider")}>
                  {(control) => <TextInput {...control} value={importProvider} maxLength={100} autoComplete="off" disabled={!idle} onChange={(event) => setImportProvider(event.target.value)} />}
                </Field>
                <Field label={text.importFile} {...fieldError(importErrors, "file")}>
                  {(control) => <TextInput {...control} ref={fileInput} type="file" accept=".csv,text/csv" disabled={!idle} />}
                </Field>
              </div>
              {importErrors.form && <Notice tone="error">{importErrors.form}</Notice>}
              <div className="lh-actions">
                <Button variant="secondary" type="submit" busy={busy === "import"} busyLabel={copy.common.working} disabled={!idle}>{text.importButton}</Button>
              </div>
              {importResult && (
                <Notice tone={importResult.rejected.length > 0 ? "warning" : "success"}>
                  <p className={styles.noticeText}>{recordedCount > 0 ? fill(text.importResult, { count: recordedCount }) : text.importResultNone}</p>
                  {importResult.rejected.length > 0 && (
                    <>
                      <p className={styles.noticeText}>{text.rejectedTitle}</p>
                      <ul className={styles.importResult}>
                        {importResult.rejected.map((item) => <li key={item.line}>{fill(text.rejectedLine, { line: item.line, reason: reasonText(item.reason) })}</li>)}
                      </ul>
                    </>
                  )}
                </Notice>
              )}
            </form>
          </details>
      )}
    </section>
  );
}
