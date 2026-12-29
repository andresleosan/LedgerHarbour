"use client";

import { useEffect, useRef, useState } from "react";

import { messages } from "@/i18n/config";
import { AmountInput, Badge, Button, DraftNote, ErrorState, Field, FormStep, FormSteps, LoadingState, Notice, readDraft, Row, Rows, TextInput, useConfirm, useFormSteps, useKeepDraft, useKeyedSave, useSendKey, useToast, withFields } from "@/ui/primitives";

import compact from "../calendar/compact.module.css";
import { dateText, fill, poundsText, todayIso, typedPence, typedPounds } from "./money-format";
import { callApi, errorText, focusInvalidSoon, useMounted, writer, type Settlement, type SectionProps } from "./sales-api";
import styles from "./sales.module.css";

type Errors = Record<string, string>;
type Draft = { date: string; provider: string; reference: string; gross: string; fees: string; refunds: string };
type Rejected = { line: number; reason: string };
type ImportResult = { recorded: unknown[] | number; rejected: Rejected[] };

/** Payouts in the list before «Show more». */
const PAGE = 50;
const newestFirst = (settlements: Settlement[]) => [...settlements].sort((a, b) => b.settlementDate.localeCompare(a.settlementDate) || b.createdAt.localeCompare(a.createdAt));

export function PayoutsSection({ copy, locale, businessId, canEdit, onForbidden }: SectionProps) {
  const text = copy.payouts;
  const search = messages[locale].ui.search;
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
  const draftKey = `sales-payout:${businessId}`;
  const [draft] = useState(() => readDraft<Draft>(draftKey));
  const [restored, setRestored] = useState(draft !== null);
  const [date, setDate] = useState(draft?.date ?? todayIso());
  const [provider, setProvider] = useState(draft?.provider ?? "");
  const [reference, setReference] = useState(draft?.reference ?? "");
  const [gross, setGross] = useState(draft?.gross ?? "");
  const [fees, setFees] = useState(draft?.fees ?? "");
  const [refunds, setRefunds] = useState(draft?.refunds ?? "");
  // A double click, a retry or a retry after a reload sends the same key, so the server records the payout once.
  const sendKey = useSendKey(draftKey);
  const keyedSave = useKeyedSave(sendKey);
  const [saved, setSaved] = useState(0);
  const [importProvider, setImportProvider] = useState("");
  const [errors, setErrors] = useState<Errors>({});
  const [importErrors, setImportErrors] = useState<Errors>({});
  const [busy, setBusy] = useState<string | null>(null);
  const [importResult, setImportResult] = useState<ImportResult | null>(null);
  const [listError, setListError] = useState("");
  const [visible, setVisible] = useState(PAGE);
  const mounted = useMounted();
  const write = writer(onForbidden);

  /** `quiet`: a look after a failed save, whose own message is already on screen. */
  const load = async (quiet = false) => {
    const result = await callApi<Settlement[]>(`${api}/settlements`);
    if (quiet && !result.ok) return;
    if (result.ok) setSettlements(result.data);
    if (!decided.current) {
      setStartOpen(!result.ok || result.data.length === 0 || draft !== null);
      // Nearly always the same card company as last time.
      const last = result.ok ? newestFirst(result.data)[0]?.provider : undefined;
      if (last) { setProvider((current) => current || last); setImportProvider((current) => current || last); }
    }
    decided.current = true;
    setLoadFailed(!result.ok);
    setLoaded(true);
  };

  useEffect(() => { void load(); }, [businessId]);

  const grossPence = typedPence(gross);
  const feesPence = fees.trim() ? typedPounds(fees) : 0;
  const refundsPence = refunds.trim() ? typedPounds(refunds) : 0;
  const payoutPence = grossPence !== null && feesPence !== null && refundsPence !== null ? grossPence - feesPence - refundsPence : null;

  useKeepDraft(draftKey, reference.trim() || gross || fees || refunds ? { date, provider, reference, gross, fees, refunds } satisfies Draft : null);
  const clear = () => {
    sendKey.restart();
    setGross(""); setFees(""); setRefunds(""); setReference("");
    setErrors({});
    setRestored(false);
    setSaved((count) => count + 1);
  };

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
    steps: withFields(text.steps, ["date", "provider", "gross"], ["fees", "refunds"]),
    formRef: recordForm, errors, validate, onErrors: setErrors, resetKey: saved,
  });

  const submit = async () => {
    const found = validate();
    setErrors(found);
    if (Object.keys(found).length > 0) { focusInvalidSoon(recordForm.current); return; }
    setBusy("save");
    const body = {
      date,
      provider: provider.trim(),
      ...(reference.trim() ? { reference: reference.trim() } : {}),
      grossPence,
      feesPence,
      refundsPence,
    };
    const sent = await keyedSave(body, (keyed) => write<Settlement>(`${api}/settlements`, keyed), (saved) => {
      const payout = saved as Settlement;
      return `${payout.provider}, ${dateText(payout.settlementDate, locale)}, ${poundsText(payout.payoutPence)}`;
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
      toast.show({ message: fill(text.savedDetail, { provider: result.data.provider, amount: poundsText(result.data.payoutPence) }) });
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

  const reasonText = (reason: string) => (reason === "date or amount could not be read" ? text.reasons.unreadable : reason === "amounts do not add up" ? text.reasons.mismatch : reason === "recorded with other amounts" ? text.reasons.changed : reason);
  const recordedCount = importResult ? (Array.isArray(importResult.recorded) ? importResult.recorded.length : importResult.recorded) : 0;
  const sorted = newestFirst(settlements);
  const idle = busy === null;
  const fieldError = (errorsOf: Errors, name: string) => ({ error: errorsOf[name] ?? null });

  let list;
  if (!loaded) list = <LoadingState label={copy.loading} />;
  else if (loadFailed) list = <ErrorState title={copy.loadError} body={copy.loadErrorBody} retry={{ label: copy.retry, onClick: () => void load() }} />;
  else {
    list = (
      <>
        {sorted.length === 0 ? (canEdit ? null : <p className={compact.muted}>{text.emptyTitle}</p>) : (
          <Rows label={text.tableCaption}>
            {sorted.slice(0, visible).map((settlement) => (
              <Row key={settlement.id} title={dateText(settlement.settlementDate, locale)} detail={settlement.provider} amount={poundsText(settlement.payoutPence)}
                badge={settlement.voidedAt ? <Badge tone="neutral">{text.cancelled}</Badge> : undefined}>
                <dl className={styles.totals}>
                  <div><dt>{text.columns.gross}</dt><dd>{poundsText(settlement.grossPence)}</dd></div>
                  <div><dt>{text.columns.fees}</dt><dd>{poundsText(settlement.feesPence)}</dd></div>
                  <div><dt>{text.columns.refunds}</dt><dd>{poundsText(settlement.refundsPence)}</dd></div>
                  <div className={styles.totalsStrong}><dt>{text.columns.payout}</dt><dd>{poundsText(settlement.payoutPence)}</dd></div>
                  {settlement.reference ? <div><dt>{text.columns.reference}</dt><dd>{settlement.reference}</dd></div> : null}
                </dl>
                {canEdit && !settlement.voidedAt ? (
                  <div>
                    <Button variant="quiet" disabled={!idle} onClick={() => void cancelPayout(settlement)}>
                      {text.cancel}<span className="sr-only"> {fill(text.cancelFor, { provider: settlement.provider, date: dateText(settlement.settlementDate, locale), amount: poundsText(settlement.payoutPence) })}</span>
                    </Button>
                  </div>
                ) : null}
              </Row>
            ))}
          </Rows>
        )}
        {sorted.length > visible && (
          <div className={styles.moreRow}>
            <Button variant="secondary" onClick={() => setVisible((current) => current + PAGE)}>{search.more}</Button>
            <p className={compact.muted}>{fill(search.showing, { shown: visible, total: sorted.length })}</p>
          </div>
        )}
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
            {restored && <DraftNote onClear={() => { clear(); setDate(todayIso()); }} />}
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
              <FormStep n={[0, 1]}>
              <div className={styles.threeColumns}>
                <FormStep n={0}>
                <Field label={text.gross} {...fieldError(errors, "gross")}>
                  {(control) => <AmountInput {...control} value={gross} disabled={!idle} onValueChange={setGross} />}
                </Field>
                </FormStep>
                <FormStep n={1}>
                <Field label={text.fees} optional {...fieldError(errors, "fees")}>
                  {(control) => <AmountInput {...control} value={fees} disabled={!idle} onValueChange={setFees} />}
                </Field>
                <Field label={text.refunds} optional {...fieldError(errors, "refunds")}>
                  {(control) => <AmountInput {...control} value={refunds} disabled={!idle} onValueChange={setRefunds} />}
                </Field>
                </FormStep>
              </div>
              </FormStep>
              <FormStep n={1}>
              <Field label={text.reference}>
                {(control) => <TextInput {...control} value={reference} maxLength={100} autoComplete="off" disabled={!idle} onChange={(event) => setReference(event.target.value)} />}
              </Field>
              </FormStep>
              <FormStep n={1}>
                {payoutPence !== null && payoutPence >= 0 && <p className={styles.previewLine}>{fill(text.payoutPreview, { amount: poundsText(payoutPence) })}</p>}
              </FormStep>
              </FormSteps>
            </form>
          </details>
      )}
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
      {list}
    </section>
  );
}
