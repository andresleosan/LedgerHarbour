"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";

import type { AccountHeading } from "@/modules/accounting/heading-service";
import type { MoneyAccountWithOpening } from "@/modules/accounting/money-service";

import { dateText, fill, poundsText, todayIso, typedPence } from "./money-format";
import { callApi, errorText, writer, type SectionProps, type Taking } from "./sales-api";
import styles from "./sales.module.css";

const METHODS = ["cash", "card", "transfer", "other"] as const;
const KINDS = ["sales", "service_charge", "tip", "deposit"] as const;
type Row = { key: number; method: (typeof METHODS)[number]; kind: (typeof KINDS)[number]; amount: string; compulsory: "" | "yes" | "no"; passed: string; note: string };
type Errors = Record<string, string>;

const usable = (heading: AccountHeading) => heading.group === "income" && heading.isActive && heading.blockedReason === null;

export function TakingsSection({ copy, locale, businessId, readOnly, onForbidden, hrefFor }: SectionProps & { hrefFor: (path: string) => string }) {
  const text = copy.takings;
  const api = `/api/businesses/${businessId}`;
  const nextKey = useRef(1);
  const newRow = (): Row => ({ key: nextKey.current++, method: "card", kind: "sales", amount: "", compulsory: "", passed: "", note: "" });
  const [takings, setTakings] = useState<Taking[]>([]);
  const [accounts, setAccounts] = useState<MoneyAccountWithOpening[]>([]);
  const [headings, setHeadings] = useState<AccountHeading[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [loadError, setLoadError] = useState("");
  const [date, setDate] = useState(todayIso());
  const [rows, setRows] = useState<Row[]>(() => [{ key: 0, method: "card", kind: "sales", amount: "", compulsory: "", passed: "", note: "" }]);
  const [cashAccountId, setCashAccountId] = useState("");
  const [headingId, setHeadingId] = useState("");
  const [errors, setErrors] = useState<Errors>({});
  const [busy, setBusy] = useState<string | null>(null);
  // One key per set of takings the person is recording: a double click or a retry sends the same key, so the server records them once.
  const [clientKey, setClientKey] = useState(() => crypto.randomUUID());
  const [status, setStatus] = useState("");
  const [listMessage, setListMessage] = useState<{ text: string; error: boolean }>({ text: "", error: false });
  const write = writer(onForbidden);

  const cashAccounts = accounts.filter((account) => account.kind === "cash" && account.isActive);
  const incomeHeadings = headings.filter(usable);
  const hasCash = rows.some((row) => row.method === "cash");

  const load = async () => {
    const [list, accountList, headingList] = await Promise.all([
      callApi<Taking[]>(`${api}/sales/takings`),
      callApi<MoneyAccountWithOpening[]>(`${api}/money-accounts`),
      callApi<AccountHeading[]>(`${api}/headings`),
    ]);
    if (!list.ok) { setLoadError(copy.loadError); return; }
    const cash = accountList.ok ? accountList.data.filter((account) => account.kind === "cash" && account.isActive) : [];
    const income = headingList.ok ? headingList.data.filter(usable) : [];
    setTakings(list.data);
    setAccounts(accountList.ok ? accountList.data : []);
    setHeadings(headingList.ok ? headingList.data : []);
    setCashAccountId((current) => (cash.some((account) => account.id === current) ? current : cash.length === 1 ? cash[0].id : ""));
    setHeadingId((current) => (income.some((heading) => heading.id === current) ? current : income.length === 1 ? income[0].id : ""));
    setLoadError("");
    setLoaded(true);
  };

  useEffect(() => { void load(); }, [businessId]);

  const patchRow = (key: number, patch: Partial<Row>) => setRows((current) => current.map((row) => (row.key === key ? { ...row, ...patch } : row)));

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
    setStatus("");
    if (Object.keys(found).length > 0) return;
    setBusy("save");
    const result = await write<Taking[]>(`${api}/sales/takings`, {
      clientKey,
      date,
      ...(hasCash ? { cashAccountId, headingId } : {}),
      rows: rows.map((row) => ({
        method: row.method,
        kind: row.kind,
        grossPence: typedPence(row.amount)!,
        ...(row.kind === "service_charge" ? { serviceChargeCompulsory: row.compulsory === "yes", serviceChargePassedToStaff: row.passed.trim() } : {}),
        ...(row.note.trim() ? { notes: row.note.trim() } : {}),
      })),
    });
    if (!result.ok) {
      setErrors({ form: errorText(result.code, copy) });
    } else {
      setClientKey(crypto.randomUUID());
      setRows([newRow()]);
      setStatus(text.saved);
      setListMessage({ text: "", error: false });
      await load();
    }
    setBusy(null);
  };

  const cancelTaking = async (taking: Taking) => {
    if (!window.confirm(text.confirmCancel)) return;
    setBusy(taking.id);
    setListMessage({ text: "", error: false });
    setStatus("");
    const result = await write(`${api}/sales/takings/${taking.id}/void`, {});
    if (result.ok) {
      setListMessage({ text: text.cancelDone, error: false });
      await load();
    } else {
      setListMessage({ text: errorText(result.code, copy), error: true });
    }
    setBusy(null);
  };

  const fieldError = (name: string) => (errors[name] ? <p className="page-error" id={`tak-${name}-error`} role="alert">{errors[name]}</p> : null);
  const invalid = (name: string) => ({ "aria-invalid": errors[name] ? true : undefined, "aria-describedby": errors[name] ? `tak-${name}-error` : undefined });
  const sorted = [...takings].sort((a, b) => b.takingDate.localeCompare(a.takingDate) || b.createdAt.localeCompare(a.createdAt));

  return (
    <section className="page-card" aria-labelledby="takings-title">
      <h2 id="takings-title">{text.title}</h2>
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
                <th scope="col">{text.columns.method}</th>
                <th scope="col">{text.columns.kind}</th>
                <th scope="col" className={styles.numeric}>{text.columns.amount}</th>
                <th scope="col" className={styles.numeric}>{text.columns.gst}</th>
                <th scope="col">{text.columns.status}</th>
                {!readOnly && <th scope="col">{text.columns.actions}</th>}
              </tr>
            </thead>
            <tbody>
              {sorted.map((taking) => {
                const label = fill(text.cancelFor, { method: text.methods[taking.method], kind: text.kinds[taking.kind], date: dateText(taking.takingDate, locale), amount: poundsText(taking.grossPence) });
                return (
                  <tr key={taking.id}>
                    <td className={styles.nowrap}>{dateText(taking.takingDate, locale)}</td>
                    <td>{text.methods[taking.method]}</td>
                    <td>
                      {text.kinds[taking.kind]}
                      {taking.kind === "service_charge" && taking.serviceChargeCompulsory !== null && (
                        <><br /><small>{fill(text.serviceChargeLine, { compulsory: taking.serviceChargeCompulsory ? text.compulsory : text.optional, how: taking.serviceChargePassedToStaff ?? "" })}</small></>
                      )}
                    </td>
                    <td className={styles.numeric}>{poundsText(taking.grossPence)}</td>
                    <td className={styles.numeric}>{poundsText(taking.gstPence)}</td>
                    <td>{taking.voidedAt ? <span className={`${styles.pill} ${styles.pillGone}`}>{text.cancelled}</span> : null}</td>
                    {!readOnly && (
                      <td>
                        {!taking.voidedAt && (
                          <div className={styles.rowActions}>
                            <button type="button" disabled={busy !== null} onClick={() => void cancelTaking(taking)}>{text.cancel}<span className="sr-only"> {label}</span></button>
                          </div>
                        )}
                      </td>
                    )}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      ))}
      {listMessage.text && (listMessage.error ? <p className="page-error" role="alert">{listMessage.text}</p> : <p className="page-feedback" role="status" aria-live="polite">{listMessage.text}</p>)}

      {!readOnly && loaded && (
        <div className={styles.divider}>
          <h3>{text.formTitle}</h3>
          <form className="money-form" noValidate onSubmit={(event) => { event.preventDefault(); void submit(); }}>
            <div className="money-field">
              <label htmlFor="tak-date">{text.date}</label>
              <input className="page-input" id="tak-date" type="date" value={date} disabled={busy !== null} {...invalid("date")} onChange={(event) => setDate(event.target.value)} />
              {fieldError("date")}
            </div>
            <fieldset className={styles.fieldset}>
              <legend>{text.rowsLegend}</legend>
              {rows.map((row, index) => (
                <div className={styles.lineBox} key={row.key}>
                  <h3>{fill(text.rowLabel, { n: index + 1 })}</h3>
                  <div className={styles.lineGridTakings}>
                    <div className="money-field">
                      <label htmlFor={`tak-method-${row.key}`}>{text.method}</label>
                      <select className="page-input" id={`tak-method-${row.key}`} value={row.method} disabled={busy !== null} onChange={(event) => patchRow(row.key, { method: event.target.value as Row["method"] })}>
                        {METHODS.map((method) => <option key={method} value={method}>{text.methods[method]}</option>)}
                      </select>
                    </div>
                    <div className="money-field">
                      <label htmlFor={`tak-kind-${row.key}`}>{text.kind}</label>
                      <select className="page-input" id={`tak-kind-${row.key}`} value={row.kind} disabled={busy !== null} onChange={(event) => patchRow(row.key, { kind: event.target.value as Row["kind"] })}>
                        {KINDS.map((kind) => <option key={kind} value={kind}>{text.kinds[kind]}</option>)}
                      </select>
                    </div>
                    <div className="money-field">
                      <label htmlFor={`tak-amount-${row.key}`}>{text.amount}</label>
                      <input className="page-input" id={`tak-amount-${row.key}`} value={row.amount} inputMode="decimal" autoComplete="off" disabled={busy !== null} {...invalid(`amount-${row.key}`)} onChange={(event) => patchRow(row.key, { amount: event.target.value })} />
                      {fieldError(`amount-${row.key}`)}
                    </div>
                  </div>
                  {row.kind === "tip" && <p className="money-hint">{text.tipHint}</p>}
                  {row.kind === "service_charge" && (
                    <>
                      <fieldset className={styles.fieldset} aria-describedby={`tak-compulsory-${row.key}-hint`}>
                        <legend>{text.serviceChargeCompulsory}</legend>
                        <div className={styles.radioRow}>
                          {(["yes", "no"] as const).map((answer) => (
                            <label key={answer}>
                              <input type="radio" name={`tak-compulsory-${row.key}`} value={answer} checked={row.compulsory === answer} disabled={busy !== null} {...invalid(`compulsory-${row.key}`)} onChange={() => patchRow(row.key, { compulsory: answer })} />
                              {answer === "yes" ? copy.common.yes : copy.common.no}
                            </label>
                          ))}
                        </div>
                        <p className="money-hint" id={`tak-compulsory-${row.key}-hint`}>{text.serviceChargeCompulsoryHint}</p>
                        {fieldError(`compulsory-${row.key}`)}
                      </fieldset>
                      <div className="money-field">
                        <label htmlFor={`tak-passed-${row.key}`}>{text.serviceChargePassed}</label>
                        <input className="page-input" id={`tak-passed-${row.key}`} value={row.passed} maxLength={500} autoComplete="off" disabled={busy !== null} {...invalid(`passed-${row.key}`)} onChange={(event) => patchRow(row.key, { passed: event.target.value })} />
                        <p className="money-hint">{text.serviceChargePassedHint}</p>
                        {fieldError(`passed-${row.key}`)}
                      </div>
                    </>
                  )}
                  <div className="money-field">
                    <label htmlFor={`tak-note-${row.key}`}>{text.note}</label>
                    <input className="page-input" id={`tak-note-${row.key}`} value={row.note} maxLength={500} autoComplete="off" disabled={busy !== null} onChange={(event) => patchRow(row.key, { note: event.target.value })} />
                  </div>
                  {rows.length > 1 && (
                    <div className="page-actions">
                      <button className="tertiary-button" type="button" disabled={busy !== null} onClick={() => setRows((current) => current.filter((item) => item.key !== row.key))}>{fill(text.removeRow, { n: index + 1 })}</button>
                    </div>
                  )}
                </div>
              ))}
              <div className="page-actions">
                <button className="tertiary-button" type="button" disabled={busy !== null} onClick={() => setRows((current) => [...current, newRow()])}>{text.addRow}</button>
              </div>
            </fieldset>
            {hasCash && (
              <div className={styles.lineGridTakings}>
                {cashAccounts.length === 0 ? (
                  <div className="money-field"><p className="page-empty">{text.noCashAccount} <Link className="money-link" href={hrefFor(`/business/${businessId}/settings/accounts`)}>{text.noCashAccountLink}</Link></p>{fieldError("cashAccountId")}</div>
                ) : (
                  <div className="money-field">
                    <label htmlFor="tak-cashAccountId">{text.cashAccount}</label>
                    <select className="page-input" id="tak-cashAccountId" value={cashAccountId} disabled={busy !== null} aria-describedby={["tak-cash-hint", errors.cashAccountId ? "tak-cashAccountId-error" : ""].filter(Boolean).join(" ")} aria-invalid={errors.cashAccountId ? true : undefined} onChange={(event) => setCashAccountId(event.target.value)}>
                      <option value="">{text.chooseAccount}</option>
                      {cashAccounts.map((account) => <option key={account.id} value={account.id}>{account.name}</option>)}
                    </select>
                    <p className="money-hint" id="tak-cash-hint">{text.cashAccountHint}</p>
                    {fieldError("cashAccountId")}
                  </div>
                )}
                {incomeHeadings.length === 0 ? (
                  <div className="money-field"><p className="page-empty">{text.noIncomeHeading} <Link className="money-link" href={hrefFor(`/business/${businessId}/settings/workbook`)}>{text.noIncomeHeadingLink}</Link></p>{fieldError("headingId")}</div>
                ) : (
                  <div className="money-field">
                    <label htmlFor="tak-headingId">{text.cashHeading}</label>
                    <select className="page-input" id="tak-headingId" value={headingId} disabled={busy !== null} {...invalid("headingId")} onChange={(event) => setHeadingId(event.target.value)}>
                      <option value="">{text.chooseHeading}</option>
                      {incomeHeadings.map((heading) => <option key={heading.id} value={heading.id}>{heading.displayName}</option>)}
                    </select>
                    {fieldError("headingId")}
                  </div>
                )}
              </div>
            )}
            <div className="page-actions">
              <button className="primary-button" type="submit" disabled={busy !== null}>{busy === "save" ? copy.common.working : text.save}</button>
            </div>
            {fieldError("form")}
          </form>
          <p className="page-feedback" role="status" aria-live="polite">{status}</p>
        </div>
      )}
    </section>
  );
}
