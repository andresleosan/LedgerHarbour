"use client";

import { useEffect, useRef, useState } from "react";

import { dateText, fill, poundsText, todayIso, typedPence, typedPounds } from "./money-format";
import { callApi, errorText, writer, type Settlement, type SectionProps } from "./sales-api";
import styles from "./sales.module.css";

type Errors = Record<string, string>;
type Rejected = { line: number; reason: string };
type ImportResult = { recorded: unknown[] | number; rejected: Rejected[] };

export function PayoutsSection({ copy, locale, businessId, readOnly, onForbidden }: SectionProps) {
  const text = copy.payouts;
  const api = `/api/businesses/${businessId}/sales`;
  const fileInput = useRef<HTMLInputElement>(null);
  const [settlements, setSettlements] = useState<Settlement[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [loadError, setLoadError] = useState("");
  const [date, setDate] = useState(todayIso());
  const [provider, setProvider] = useState("");
  const [reference, setReference] = useState("");
  const [gross, setGross] = useState("");
  const [fees, setFees] = useState("");
  const [refunds, setRefunds] = useState("");
  const [importProvider, setImportProvider] = useState("");
  const [errors, setErrors] = useState<Errors>({});
  const [importErrors, setImportErrors] = useState<Errors>({});
  const [busy, setBusy] = useState<string | null>(null);
  const [status, setStatus] = useState("");
  const [importResult, setImportResult] = useState<ImportResult | null>(null);
  const [listMessage, setListMessage] = useState<{ text: string; error: boolean }>({ text: "", error: false });
  const write = writer(onForbidden);

  const load = async () => {
    const result = await callApi<Settlement[]>(`${api}/settlements`);
    if (!result.ok) { setLoadError(copy.loadError); return; }
    setSettlements(result.data);
    setLoadError("");
    setLoaded(true);
  };

  useEffect(() => { void load(); }, [businessId]);

  const grossPence = typedPence(gross);
  const feesPence = fees.trim() ? typedPounds(fees) : 0;
  const refundsPence = refunds.trim() ? typedPounds(refunds) : 0;
  const payoutPence = grossPence !== null && feesPence !== null && refundsPence !== null ? grossPence - feesPence - refundsPence : null;

  const submit = async () => {
    const found: Errors = {};
    if (!date) found.date = text.validation.date;
    if (!provider.trim()) found.provider = text.validation.provider;
    if (grossPence === null) found.gross = text.validation.gross;
    if (feesPence === null) found.fees = text.validation.optionalAmount;
    if (refundsPence === null) found.refunds = text.validation.optionalAmount;
    if (payoutPence !== null && payoutPence < 0) found.gross = text.validation.tooMuch;
    setErrors(found);
    setStatus("");
    if (Object.keys(found).length > 0) return;
    setBusy("save");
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
      setStatus(text.saved);
      setListMessage({ text: "", error: false });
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
    if (Object.keys(found).length > 0 || !file) return;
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
    if (!window.confirm(text.confirmCancel)) return;
    setBusy(settlement.id);
    setListMessage({ text: "", error: false });
    const result = await write(`${api}/settlements/${settlement.id}/void`, {});
    if (result.ok) {
      setListMessage({ text: text.cancelDone, error: false });
      await load();
    } else {
      setListMessage({ text: errorText(result.code, copy), error: true });
    }
    setBusy(null);
  };

  const reasonText = (reason: string) => (reason === "date or amount could not be read" ? text.reasons.unreadable : reason === "amounts do not add up" ? text.reasons.mismatch : reason);
  const recordedCount = importResult ? (Array.isArray(importResult.recorded) ? importResult.recorded.length : importResult.recorded) : 0;
  const fieldError = (errorsOf: Errors, prefix: string, name: string) => (errorsOf[name] ? <p className="page-error" id={`${prefix}-${name}-error`} role="alert">{errorsOf[name]}</p> : null);
  const invalid = (errorsOf: Errors, prefix: string, name: string) => ({ "aria-invalid": errorsOf[name] ? true : undefined, "aria-describedby": errorsOf[name] ? `${prefix}-${name}-error` : undefined });
  const sorted = [...settlements].sort((a, b) => b.settlementDate.localeCompare(a.settlementDate) || b.createdAt.localeCompare(a.createdAt));
  const idle = busy === null;

  return (
    <section className="page-card" aria-labelledby="payouts-title">
      <h2 id="payouts-title">{text.title}</h2>
      <p className="money-hint">{text.intro}</p>
      {loadError && <p className="page-error" role="alert">{loadError}</p>}
      {loaded && (sorted.length === 0 ? (
        <p className="page-empty">{text.empty}</p>
      ) : (
        <div className={styles.tableWrap} role="region" aria-label={text.tableCaption} tabIndex={0}>
          <table className={styles.table}>
            <caption>{text.tableCaption}</caption>
            <thead>
              <tr>
                <th scope="col">{text.columns.date}</th>
                <th scope="col">{text.columns.provider}</th>
                <th scope="col">{text.columns.reference}</th>
                <th scope="col" className={styles.numeric}>{text.columns.gross}</th>
                <th scope="col" className={styles.numeric}>{text.columns.fees}</th>
                <th scope="col" className={styles.numeric}>{text.columns.refunds}</th>
                <th scope="col" className={styles.numeric}>{text.columns.payout}</th>
                <th scope="col">{text.columns.status}</th>
                {!readOnly && <th scope="col">{text.columns.actions}</th>}
              </tr>
            </thead>
            <tbody>
              {sorted.map((settlement) => (
                <tr key={settlement.id}>
                  <td className={styles.nowrap}>{dateText(settlement.settlementDate, locale)}</td>
                  <td>{settlement.provider}</td>
                  <td>{settlement.reference ?? copy.common.none}</td>
                  <td className={styles.numeric}>{poundsText(settlement.grossPence)}</td>
                  <td className={styles.numeric}>{poundsText(settlement.feesPence)}</td>
                  <td className={styles.numeric}>{poundsText(settlement.refundsPence)}</td>
                  <td className={styles.numeric}>{poundsText(settlement.payoutPence)}</td>
                  <td>{settlement.voidedAt ? <span className={`${styles.pill} ${styles.pillGone}`}>{text.cancelled}</span> : null}</td>
                  {!readOnly && (
                    <td>
                      {!settlement.voidedAt && (
                        <div className={styles.rowActions}>
                          <button type="button" disabled={!idle} onClick={() => void cancelPayout(settlement)}>
                            {text.cancel}<span className="sr-only"> {fill(text.cancelFor, { provider: settlement.provider, date: dateText(settlement.settlementDate, locale), amount: poundsText(settlement.payoutPence) })}</span>
                          </button>
                        </div>
                      )}
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ))}
      {listMessage.text && (listMessage.error ? <p className="page-error" role="alert">{listMessage.text}</p> : <p className="page-feedback" role="status" aria-live="polite">{listMessage.text}</p>)}

      {!readOnly && loaded && (
        <>
          <div className={styles.divider}>
            <h3>{text.formTitle}</h3>
            <form className="money-form" noValidate onSubmit={(event) => { event.preventDefault(); void submit(); }}>
              <div className="money-dates">
                <div className="money-field">
                  <label htmlFor="pay-date">{text.date}</label>
                  <input className="page-input" id="pay-date" type="date" value={date} disabled={!idle} {...invalid(errors, "pay", "date")} onChange={(event) => setDate(event.target.value)} />
                  {fieldError(errors, "pay", "date")}
                </div>
                <div className="money-field">
                  <label htmlFor="pay-provider">{text.provider}</label>
                  <input className="page-input" id="pay-provider" value={provider} maxLength={100} autoComplete="off" disabled={!idle} {...invalid(errors, "pay", "provider")} onChange={(event) => setProvider(event.target.value)} />
                  {fieldError(errors, "pay", "provider")}
                </div>
                <div className="money-field">
                  <label htmlFor="pay-reference">{text.reference}</label>
                  <input className="page-input" id="pay-reference" value={reference} maxLength={100} autoComplete="off" disabled={!idle} onChange={(event) => setReference(event.target.value)} />
                </div>
              </div>
              <div className="money-dates">
                <div className="money-field">
                  <label htmlFor="pay-gross">{text.gross}</label>
                  <input className="page-input" id="pay-gross" value={gross} inputMode="decimal" autoComplete="off" disabled={!idle} {...invalid(errors, "pay", "gross")} onChange={(event) => setGross(event.target.value)} />
                  {fieldError(errors, "pay", "gross")}
                </div>
                <div className="money-field">
                  <label htmlFor="pay-fees">{text.fees}</label>
                  <input className="page-input" id="pay-fees" value={fees} inputMode="decimal" autoComplete="off" disabled={!idle} {...invalid(errors, "pay", "fees")} onChange={(event) => setFees(event.target.value)} />
                  <p className="money-hint">{text.feeHint}</p>
                  {fieldError(errors, "pay", "fees")}
                </div>
                <div className="money-field">
                  <label htmlFor="pay-refunds">{text.refunds}</label>
                  <input className="page-input" id="pay-refunds" value={refunds} inputMode="decimal" autoComplete="off" disabled={!idle} {...invalid(errors, "pay", "refunds")} onChange={(event) => setRefunds(event.target.value)} />
                  <p className="money-hint">{text.feeHint}</p>
                  {fieldError(errors, "pay", "refunds")}
                </div>
              </div>
              {payoutPence !== null && payoutPence >= 0 && <p className={styles.previewLine}>{fill(text.payoutPreview, { amount: poundsText(payoutPence) })}</p>}
              <div className="page-actions">
                <button className="primary-button" type="submit" disabled={!idle}>{busy === "save" ? copy.common.working : text.save}</button>
              </div>
              {fieldError(errors, "pay", "form")}
            </form>
            <p className="page-feedback" role="status" aria-live="polite">{status}</p>
          </div>

          <div className={styles.divider}>
            <h3>{text.importTitle}</h3>
            <p className="money-hint">{text.importHint}</p>
            <form className="money-form" noValidate onSubmit={(event) => { event.preventDefault(); void submitImport(); }}>
              <div className="money-dates">
                <div className="money-field">
                  <label htmlFor="imp-provider">{text.importProvider}</label>
                  <input className="page-input" id="imp-provider" value={importProvider} maxLength={100} autoComplete="off" disabled={!idle} {...invalid(importErrors, "imp", "provider")} onChange={(event) => setImportProvider(event.target.value)} />
                  {fieldError(importErrors, "imp", "provider")}
                </div>
                <div className="money-field">
                  <label htmlFor="imp-file">{text.importFile}</label>
                  <input className="page-input" id="imp-file" ref={fileInput} type="file" accept=".csv,text/csv" disabled={!idle} {...invalid(importErrors, "imp", "file")} />
                  {fieldError(importErrors, "imp", "file")}
                </div>
              </div>
              <div className="page-actions">
                <button className="secondary-button" type="submit" disabled={!idle}>{busy === "import" ? copy.common.working : text.importButton}</button>
              </div>
              {fieldError(importErrors, "imp", "form")}
            </form>
            <div role="status" aria-live="polite">
              {importResult && (
                <>
                  <p className="page-feedback">{recordedCount > 0 ? fill(text.importResult, { count: recordedCount }) : text.importResultNone}</p>
                  {importResult.rejected.length > 0 && (
                    <>
                      <p className="page-error">{text.rejectedTitle}</p>
                      <ul className={styles.importResult}>
                        {importResult.rejected.map((item) => <li key={item.line}>{fill(text.rejectedLine, { line: item.line, reason: reasonText(item.reason) })}</li>)}
                      </ul>
                    </>
                  )}
                </>
              )}
            </div>
          </div>
        </>
      )}
    </section>
  );
}
