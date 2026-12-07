"use client";

import Link from "next/link";
import { use, useCallback, useEffect, useState, type FormEvent } from "react";

import { messages } from "@/i18n/config";
import { formatPence, parsePounds } from "@/modules/accounting/money";
import { formToValue, FormValueError, INPUT_FORMS, valueToForm, type InputForm, type SimpleField } from "@/modules/filings/input-forms";
import type { PackView } from "@/modules/filings/pack";
import type { FilingRow } from "@/modules/filings/service";
import type { PackFigure } from "@/modules/filings/types";
import { useUrlLocale } from "@/ui/useUrlLocale";

import "./filings.css";

type Year = { id: string; startDate: string; endDate: string };
type DistributionRow = { id: string; date: string; shareholderName: string; amountPence: number; notes: string | null };
type Copy = (typeof messages)["en"]["filings"];

const fill = (text: string, values: Record<string, string | number>) => text.replace(/\{(\w+)\}/g, (match, key: string) => (key in values ? String(values[key]) : match));
const HIDDEN_FIGURES = new Set(["year_snapshot", "identifiers", "warnings", "blockers"]);


/** What the forms need from the page. They are components of their own so that typing in one is not lost when the page redraws. */
interface Ctx {
  api: string;
  copy: Copy;
  locale: string;
  yearId: string;
  years: Year[];
  setYearId: (id: string) => void;
  date: (iso: string) => string;
  pounds: (pence: number) => string;
  setError: (message: string) => void;
  setNotice: (message: string) => void;
  failure: (body: { error?: { code?: string } } | null) => void;
  post: (path: string, body?: unknown) => Promise<{ pack?: { id: string }; error?: { code?: string } } | null>;
  open: (packId: string) => Promise<void>;
  load: () => Promise<void>;
}

function YearSelect({ ctx, id }: { ctx: Ctx; id: string }) {
  return (
    <div className="filings-field">
      <label htmlFor={id}>{ctx.copy.inputs.year}</label>
      <select className="page-input" id={id} value={ctx.yearId} onChange={(event) => ctx.setYearId(event.target.value)}>
        {ctx.years.map((year) => <option key={year.id} value={year.id}>{ctx.date(year.startDate)} - {ctx.date(year.endDate)}</option>)}
      </select>
    </div>
  );
}

function RecordForm({ ctx, packId, mode, defaults }: { ctx: Ctx; packId: string; mode: "filed" | "paid"; defaults: { amount: string } }) {
  const { copy, post, open, load, setError, setNotice } = ctx;
  const [day, setDay] = useState("");
  const [reference, setReference] = useState("");
  const [amount, setAmount] = useState(defaults.amount);
  const [saving, setSaving] = useState(false);
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setSaving(true);
    let amountPence: number | undefined;
    try { amountPence = mode === "paid" && amount.trim() ? parsePounds(amount.trim()) : undefined; } catch { setError(copy.errors.INVALID_REQUEST); setSaving(false); return; }
    const saved = await post(`/packs/${packId}/${mode}`, mode === "filed" ? { filedOn: day, reference } : { paidOn: day, reference, amountPence });
    setSaving(false);
    if (saved) { setNotice(copy.record.saved); await open(packId); await load(); }
  };
  return (
    <form className="filings-form" onSubmit={(event) => void submit(event)} aria-label={mode === "filed" ? copy.record.filedTitle : copy.record.paidTitle}>
      <h3>{mode === "filed" ? copy.record.filedTitle : copy.record.paidTitle}</h3>
      <div className="filings-field"><label htmlFor={`${mode}-date`}>{copy.record.date}</label><input className="page-input" id={`${mode}-date`} type="date" required value={day} onChange={(event) => setDay(event.target.value)} /></div>
      <div className="filings-field"><label htmlFor={`${mode}-ref`}>{copy.record.reference}</label><input className="page-input" id={`${mode}-ref`} maxLength={200} value={reference} onChange={(event) => setReference(event.target.value)} /></div>
      {mode === "paid" && <div className="filings-field"><label htmlFor="paid-amount">{copy.record.amount}</label><input className="page-input" id="paid-amount" inputMode="decimal" value={amount} onChange={(event) => setAmount(event.target.value)} /></div>}
      <div className="page-actions"><button className="primary-button" type="submit" disabled={saving}>{saving ? copy.record.saving : mode === "filed" ? copy.record.filedSubmit : copy.record.paidSubmit}</button></div>
    </form>
  );
}

function InputsEditor({ ctx }: { ctx: Ctx }) {
  const { api, copy, yearId, setError, failure } = ctx;
  const [formKey, setFormKey] = useState(INPUT_FORMS[0].key);
  const form = INPUT_FORMS.find((candidate) => candidate.key === formKey) as InputForm;
  const [values, setValues] = useState<Record<string, unknown>>({});
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState("");
  useEffect(() => {
    if (!yearId) return;
    void (async () => {
      const response = await fetch(`${api}/inputs?yearId=${encodeURIComponent(yearId)}`);
      const stored = response.ok ? (await response.json() as { inputs: Record<string, unknown> }).inputs[formKey] : undefined;
      setValues(valueToForm(form, stored));
      setSaved("");
    })();
  }, [formKey, form]);
  const set = (name: string, value: unknown) => setValues((current) => ({ ...current, [name]: value }));
  const label = (name: string) => copy.inputs.fields[name as keyof typeof copy.inputs.fields] ?? name;
  const control = (field: SimpleField, value: unknown, onChange: (next: unknown) => void, id: string) => {
    if (field.type === "boolean") return <input id={id} type="checkbox" checked={value === true} onChange={(event) => onChange(event.target.checked)} />;
    if (field.type === "lines") return <textarea className="page-input" id={id} rows={3} value={String(value ?? "")} onChange={(event) => onChange(event.target.value)} />;
    if (field.type === "choice") return <select className="page-input" id={id} value={String(value ?? "")} onChange={(event) => onChange(event.target.value)}><option value="" />{field.options?.map((option) => <option key={option} value={option}>{copy.inputs.benefitKinds[option as keyof typeof copy.inputs.benefitKinds] ?? option}</option>)}</select>;
    return <input className="page-input" id={id} type={field.type === "date" ? "date" : "text"} inputMode={field.type === "pounds" || field.type === "percent" ? "decimal" : undefined} value={String(value ?? "")} onChange={(event) => onChange(event.target.value)} />;
  };
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setError("");
    setSaved("");
    let value: unknown;
    try { value = formToValue(form, values); } catch (problem) {
      setError(fill(copy.inputs.invalid, { field: problem instanceof FormValueError ? label(problem.field) : "" }));
      return;
    }
    setSaving(true);
    const response = await fetch(`${api}/inputs`, { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ yearId, key: formKey, value }) });
    setSaving(false);
    if (!response.ok) { failure(await response.json().catch(() => null)); return; }
    setSaved(copy.inputs.saved);
  };
  const meta = copy.inputs.forms[formKey as keyof typeof copy.inputs.forms] as { title: string; hint: string; rows?: string };
  return (
    <form className="filings-form" onSubmit={(event) => void submit(event)}>
      <YearSelect ctx={ctx} id="inputs-year" />
      <div className="filings-field">
        <label htmlFor="inputs-form">{copy.inputs.form}</label>
        <select className="page-input" id="inputs-form" value={formKey} onChange={(event) => setFormKey(event.target.value)}>
          {INPUT_FORMS.map((candidate) => <option key={candidate.key} value={candidate.key}>{(copy.inputs.forms[candidate.key as keyof typeof copy.inputs.forms] as { title: string }).title}</option>)}
        </select>
      </div>
      <p className="money-hint">{meta.hint}</p>
      {form.fields.map((field) => field.type === "rows" ? (
        <fieldset key={field.name}>
          <legend>{meta.rows ?? label(field.name)}</legend>
          {((values[field.name] as Array<Record<string, unknown>> | undefined) ?? []).map((row, index) => (
            <div className="filings-subrow" key={index}>
              {field.fields.map((sub) => (
                <div className="filings-field" key={sub.name}>
                  <label htmlFor={`row-${index}-${sub.name}`}>{label(sub.name)}</label>
                  {control(sub, row[sub.name], (next) => set(field.name, ((values[field.name] as Array<Record<string, unknown>>) ?? []).map((existing, at) => (at === index ? { ...existing, [sub.name]: next } : existing))), `row-${index}-${sub.name}`)}
                </div>
              ))}
              <button className="tertiary-button" type="button" onClick={() => set(field.name, ((values[field.name] as unknown[]) ?? []).filter((_, at) => at !== index))}>{copy.inputs.removeRow}</button>
            </div>
          ))}
          <button className="tertiary-button" type="button" onClick={() => set(field.name, [...((values[field.name] as unknown[]) ?? []), {}])}>{copy.inputs.addRow}</button>
        </fieldset>
      ) : (
        <div className="filings-field" key={field.name}>
          <label htmlFor={`field-${field.name}`}>{label(field.name)}</label>
          {control(field, values[field.name], (next) => set(field.name, next), `field-${field.name}`)}
        </div>
      ))}
      {saved && <p className="page-feedback" role="status" aria-live="polite">{saved}</p>}
      <div className="page-actions"><button className="primary-button" type="submit" disabled={saving || !yearId}>{saving ? copy.inputs.saving : copy.inputs.save}</button></div>
    </form>
  );
}

function Distributions({ ctx }: { ctx: Ctx }) {
  const { api, copy, date, pounds, setError, failure } = ctx;
  const [list, setList] = useState<DistributionRow[]>([]);
  const [day, setDay] = useState("");
  const [holder, setHolder] = useState("");
  const [amount, setAmount] = useState("");
  const [notes, setNotes] = useState("");
  const [saving, setSaving] = useState(false);
  const reload = useCallback(async () => {
    const response = await fetch(`${api}/distributions`);
    if (response.ok) setList((await response.json() as { distributions: DistributionRow[] }).distributions);
  }, []);
  useEffect(() => { void reload(); }, [reload]);
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setError("");
    let amountPence: number;
    try { amountPence = parsePounds(amount.trim()); } catch { setError(copy.errors.INVALID_REQUEST); return; }
    setSaving(true);
    const response = await fetch(`${api}/distributions`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ date: day, shareholderName: holder, amountPence, notes: notes || undefined }) });
    setSaving(false);
    if (!response.ok) { failure(await response.json().catch(() => null)); return; }
    setDay(""); setHolder(""); setAmount(""); setNotes("");
    await reload();
  };
  const total = list.reduce((sum, row) => sum + row.amountPence, 0);
  return (
    <>
      <p className="money-hint" data-testid="voucher-notice">{copy.distributions.notice}</p>
      {list.length === 0 ? <p className="page-empty">{copy.distributions.empty}</p> : (
        <div className="filings-table-wrap">
          <table className="filings-table">
            <caption>{copy.distributions.title}</caption>
            <thead><tr><th scope="col">{copy.distributions.date}</th><th scope="col">{copy.distributions.shareholder}</th><th scope="col" className="filings-number">{copy.distributions.amount}</th></tr></thead>
            <tbody>
              {list.map((row) => <tr key={row.id}><td>{date(row.date)}</td><td>{row.shareholderName}</td><td className="filings-number">{pounds(row.amountPence)}</td></tr>)}
              <tr><th scope="row" colSpan={2}>{copy.distributions.total}</th><td className="filings-number">{pounds(total)}</td></tr>
            </tbody>
          </table>
        </div>
      )}
      <form className="filings-form" onSubmit={(event) => void submit(event)}>
        <div className="filings-field"><label htmlFor="dist-date">{copy.distributions.date}</label><input className="page-input" id="dist-date" type="date" required value={day} onChange={(event) => setDay(event.target.value)} /></div>
        <div className="filings-field"><label htmlFor="dist-holder">{copy.distributions.shareholder}</label><input className="page-input" id="dist-holder" required maxLength={200} value={holder} onChange={(event) => setHolder(event.target.value)} /></div>
        <div className="filings-field"><label htmlFor="dist-amount">{copy.distributions.amount}</label><input className="page-input" id="dist-amount" required inputMode="decimal" value={amount} onChange={(event) => setAmount(event.target.value)} /></div>
        <div className="filings-field"><label htmlFor="dist-notes">{copy.distributions.notes}</label><input className="page-input" id="dist-notes" maxLength={500} value={notes} onChange={(event) => setNotes(event.target.value)} /></div>
        <div className="page-actions"><button className="primary-button" type="submit" disabled={saving}>{saving ? copy.distributions.saving : copy.distributions.add}</button></div>
      </form>
    </>
  );
}

export default function FilingsPage({ params }: { params: Promise<{ businessId: string }> }) {
  const { businessId } = use(params);
  const { locale, hrefFor } = useUrlLocale();
  const copy: Copy = messages[locale].filings;
  const api = `/api/businesses/${businessId}/filings`;
  const [rows, setRows] = useState<FilingRow[] | null>(null);
  const [years, setYears] = useState<Year[]>([]);
  const [yearId, setYearId] = useState("");
  const [view, setView] = useState<PackView | null>(null);
  const [state, setState] = useState<"loading" | "ready" | "forbidden" | "notFound" | "failed">("loading");
  const [busy, setBusy] = useState("");
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");

  const date = (iso: string) => new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeZone: "UTC" }).format(new Date(`${iso}T00:00:00Z`));
  const pounds = (pence: number) => new Intl.NumberFormat(locale, { style: "currency", currency: "GBP", currencyDisplay: "narrowSymbol" }).format(formatPence(pence) as `${number}`);
  const shown = (figure: PackFigure) => {
    if (figure.value === null || figure.value === "") return "-";
    if (figure.kind === "pence") return pounds(figure.value as number);
    if (figure.kind === "pounds") return new Intl.NumberFormat(locale, { style: "currency", currency: "GBP", currencyDisplay: "narrowSymbol", maximumFractionDigits: 0 }).format(figure.value as number);
    return String(figure.value);
  };
  const kindLabel = (kind: string) => copy.kinds[kind as keyof typeof copy.kinds] ?? kind;
  const statusLabel = (status: string) => copy.status[status as keyof typeof copy.status] ?? status;
  const failure = (body: { error?: { code?: string } } | null) => {
    const code = body?.error?.code ?? "default";
    setError(copy.errors[code as keyof typeof copy.errors] ?? copy.errors.default);
  };

  const load = useCallback(async () => {
    try {
      const response = await fetch(api);
      if (response.status === 403) { setState("forbidden"); return; }
      if (response.status === 404) { setState("notFound"); return; }
      if (!response.ok) { setState("failed"); return; }
      setRows((await response.json() as { rows: FilingRow[] }).rows);
      setState("ready");
    } catch { setState("failed"); }
  }, [api]);

  const open = useCallback(async (packId: string) => {
    const response = await fetch(`${api}/packs/${packId}`);
    if (response.ok) setView(await response.json() as PackView);
  }, [api]);

  useEffect(() => {
    void load();
    void (async () => {
      const response = await fetch(`/api/businesses/${businessId}/financial-years`);
      if (!response.ok) return;
      const list = (await response.json() as Year[]).sort((a, b) => b.startDate.localeCompare(a.startDate));
      setYears(list);
      if (list[0]) setYearId(list[0].id);
    })();
    const requested = new URLSearchParams(window.location.search).get("pack");
    if (requested) void open(requested);
  }, [businessId, load, open]);

  const post = async (path: string, body: unknown = {}) => {
    setError("");
    setNotice("");
    const response = await fetch(`${api}${path}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
    const json = await response.json().catch(() => null) as { pack?: { id: string }; error?: { code?: string } } | null;
    if (!response.ok) { failure(json); return null; }
    return json;
  };

  const prepare = async (kind: string, periodKey: string) => {
    setBusy(`${kind}:${periodKey}`);
    const built = await post("/packs", { kind, periodKey });
    if (built?.pack) { await open(built.pack.id); await load(); }
    setBusy("");
  };

  const approve = async (packId: string) => {
    setBusy("approve");
    if (await post(`/packs/${packId}/approve`)) { await open(packId); await load(); }
    setBusy("");
  };

  const ctx: Ctx = { api, copy, locale, yearId, years, setYearId, date, pounds, setError, setNotice, failure, post, open, load };

  const renderRows = () => (
    <section className="page-card" aria-labelledby="filings-rows-title">
      <h2 id="filings-rows-title">{copy.rows.title}</h2>
      {rows && rows.length === 0 && <p className="page-empty">{copy.rows.empty}</p>}
      {rows && rows.length > 0 && (
        <div className="filings-table-wrap">
          <table className="filings-table">
            <caption>{copy.rows.caption}</caption>
            <thead>
              <tr>
                <th scope="col">{copy.rows.columns.what}</th>
                <th scope="col">{copy.rows.columns.period}</th>
                <th scope="col">{copy.rows.columns.due}</th>
                <th scope="col">{copy.rows.columns.status}</th>
                <th scope="col">{copy.rows.columns.action}</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr key={`${row.kind}:${row.periodKey}`} data-testid={`filing-row-${row.kind}-${row.periodKey}`}>
                  <th scope="row">{kindLabel(row.kind)}</th>
                  <td>{row.periodKey}</td>
                  <td>{date(row.dueDate)}</td>
                  <td>
                    <span className={`filings-badge${row.pack?.status === "invalid" ? " filings-badge-invalid" : row.pack?.status === "approved" ? " filings-badge-approved" : ""}`}>
                      {row.pack ? statusLabel(row.pack.status) : copy.rows.notPrepared}
                    </span>{" "}
                    <small className="money-hint">{copy.obligation[row.obligationStatus as keyof typeof copy.obligation] ?? row.obligationStatus}</small>
                  </td>
                  <td>
                    <div className="filings-row-actions">
                      {row.pack && <button className="tertiary-button" type="button" onClick={() => void open(row.pack!.id)}>{copy.rows.open}</button>}
                      {(!row.pack || row.pack.status === "invalid") && (
                        <button className="primary-button" type="button" disabled={busy !== ""} onClick={() => void prepare(row.kind, row.periodKey)}>
                          {busy === `${row.kind}:${row.periodKey}` ? copy.pack.building : copy.rows.prepare}
                        </button>
                      )}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );

  const renderPack = (current: PackView) => {
    const { pack, obligation } = current;
    const blockers = String(pack.figures.find((figure) => figure.key === "blockers")?.value ?? "");
    const warnings = String(pack.figures.find((figure) => figure.key === "warnings")?.value ?? "");
    const identifiers = pack.figures.find((figure) => figure.key === "identifiers")?.value;
    const file = (format: string) => `${api}/packs/${pack.id}/download?format=${format}`;
    return (
      <section className="page-card" aria-labelledby="filings-pack-title" data-testid="filing-pack">
        <h2 id="filings-pack-title">{fill(copy.pack.title, { kind: kindLabel(pack.kind), period: pack.periodKey })}</h2>
        <p>
          <span className={`filings-badge${pack.status === "invalid" ? " filings-badge-invalid" : pack.status === "approved" ? " filings-badge-approved" : ""}`}>{statusLabel(pack.status)}</span>{" "}
          {fill(copy.pack.version, { version: pack.version })}
        </p>
        {pack.status === "invalid" && <p className="page-error" role="alert">{copy.pack.invalidNote}</p>}
        {identifiers === "masked" && <p className="money-hint">{copy.pack.identifiersMasked}</p>}
        {identifiers === "shown" && <p className="money-hint">{copy.pack.identifiersShown}</p>}
        {blockers && <><h3>{copy.pack.blockers}</h3><ul className="filings-list"><li>{blockers}</li></ul></>}
        {warnings && <><h3>{copy.pack.warnings}</h3><ul className="filings-list"><li>{warnings}</li></ul></>}
        {pack.payPence !== null && pack.payByDate && <><h3>{copy.pack.payTitle}</h3><p>{fill(copy.pack.pay, { amount: pounds(pack.payPence), date: date(pack.payByDate) })}</p></>}
        <h3>{copy.pack.figures}</h3>
        <div className="filings-table-wrap">
          <table className="filings-table">
            <caption>{copy.pack.figures}</caption>
            <tbody>
              {pack.figures.filter((figure) => !HIDDEN_FIGURES.has(figure.key)).map((figure) => (
                <tr key={figure.key}><th scope="row">{figure.label}</th><td className="filings-number">{shown(figure)}</td></tr>
              ))}
            </tbody>
          </table>
        </div>
        {current.changes.length > 0 && (
          <>
            <h3>{copy.pack.changes}</h3>
            {current.changes.filter((change) => !HIDDEN_FIGURES.has(change.key)).map((change) => (
              <p className="filings-change" key={change.key}>{fill(copy.pack.changeRow, { label: change.label, before: change.before === undefined || change.before === null ? "-" : String(change.before), after: change.after === undefined || change.after === null ? "-" : String(change.after) })}</p>
            ))}
          </>
        )}
        {current.versions.length > 1 && (
          <>
            <h3>{copy.pack.versions}</h3>
            <ul className="filings-list">{current.versions.map((entry) => <li key={entry.id}>{fill(copy.pack.versionRow, { version: entry.version, status: statusLabel(entry.status) })}</li>)}</ul>
          </>
        )}
        <div className="page-actions">
          {pack.status === "draft" && <button className="primary-button" type="button" disabled={busy !== ""} onClick={() => void approve(pack.id)}>{busy === "approve" ? copy.pack.approving : copy.pack.approve}</button>}
          {pack.status !== "approved" && <button className="tertiary-button" type="button" disabled={busy !== ""} onClick={() => void prepare(pack.kind, pack.periodKey)}>{copy.pack.rebuild}</button>}
          {pack.status === "approved" && <p className="money-hint">{copy.pack.approvedNote}</p>}
        </div>
        <div className="filings-row-actions">
          <a className="tertiary-button" href={file("pdf")}>{copy.pack.downloadPdf}</a>
          <a className="tertiary-button" href={file("csv")}>{copy.pack.downloadCsv}</a>
          {pack.officialUrl && <a className="tertiary-button" href={pack.officialUrl} target="_blank" rel="noreferrer">{copy.pack.official}</a>}
        </div>
        {pack.status === "approved" && obligation && (
          <>
            <h3>{copy.record.title}</h3>
            {obligation.filedOn && <p>{fill(copy.record.filedOn, { date: date(obligation.filedOn), reference: obligation.filedReference ? fill(copy.record.referenceSuffix, { reference: obligation.filedReference }) : "" })}</p>}
            {obligation.paidOn && <p>{fill(copy.record.paidOn, { date: date(obligation.paidOn), reference: obligation.paidReference ? fill(copy.record.referenceSuffix, { reference: obligation.paidReference }) : "" })}</p>}
            {!obligation.filedOn && <RecordForm ctx={ctx} packId={pack.id} mode="filed" defaults={{ amount: "" }} />}
            {!obligation.paidOn && <RecordForm ctx={ctx} packId={pack.id} mode="paid" defaults={{ amount: pack.payPence === null ? "" : formatPence(pack.payPence) }} />}
          </>
        )}
      </section>
    );
  };

  return (
    <main className="operational-page settings-page">
      <div className="page-shell settings-shell money-shell">
        <Link className="page-back" href={hrefFor(`/business/${businessId}/invoices`)}>{copy.back}</Link>
        <section className="page-card" aria-labelledby="filings-title">
          <p className="page-eyebrow">{copy.eyebrow}</p>
          <h1 className="page-title" id="filings-title">{copy.title}</h1>
          <p className="page-description">{copy.description}</p>
          {state === "forbidden" && <p className="page-empty">{copy.forbidden}</p>}
          {state === "notFound" && <p className="page-empty">{copy.notFound}</p>}
          {state === "failed" && <p className="page-error" role="alert">{copy.loadError}</p>}
          {state === "loading" && <p className="page-feedback" role="status">{copy.loading}</p>}
          {error && <p className="page-error" role="alert">{error}</p>}
          {notice && <p className="page-feedback" role="status" aria-live="polite">{notice}</p>}
        </section>
        {state === "ready" && (
          <>
            {renderRows()}
            {view && renderPack(view)}
            <section className="page-card" aria-labelledby="filings-distributions-title">
              <h2 id="filings-distributions-title">{copy.distributions.title}</h2>
              <Distributions ctx={ctx} />
            </section>
            <section className="page-card" aria-labelledby="filings-inputs-title">
              <h2 id="filings-inputs-title">{copy.inputs.title}</h2>
              <p className="page-description">{copy.inputs.intro}</p>
              <InputsEditor ctx={ctx} />
            </section>
            <section className="page-card" aria-labelledby="filings-handoff-title">
              <h2 id="filings-handoff-title">{copy.handoff.title}</h2>
              <p className="page-description">{copy.handoff.intro}</p>
              <YearSelect ctx={ctx} id="handoff-year" />
              <div className="page-actions">
                <a className="primary-button" href={yearId ? `${api}/handoff?yearId=${encodeURIComponent(yearId)}` : undefined} aria-disabled={!yearId}>{copy.handoff.download}</a>
              </div>
            </section>
            <div className="page-actions"><button className="tertiary-button" type="button" onClick={() => void load()}>{copy.refresh}</button></div>
          </>
        )}
      </div>
    </main>
  );
}
