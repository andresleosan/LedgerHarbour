"use client";

import Link from "next/link";
import { use, useEffect, useState, type FormEvent } from "react";

import { messages } from "@/i18n/config";
import { formatPence, parsePounds } from "@/modules/accounting/money";
import type { GstReturnView } from "@/modules/gst/gst-service";
import type { GstAdjustment } from "@/modules/gst/repository";
import { ExplainLink } from "@/modules/experience/ui/ExplainLink";
import { useUrlLocale } from "@/ui/useUrlLocale";

import "./gst.css";

type Period = { from: string; to: string };

const BOXES = [1, 2, 3, 4, 5, 6, 7, 8] as const;

const fill = (text: string, values: Record<string, string | number>) => text.replace(/\{(\w+)\}/g, (match, key: string) => key in values ? String(values[key]) : match);
const plural = (forms: { one: string; other: string }, count: number) => count === 1 ? forms.one : forms.other;
const today = () => new Date().toISOString().slice(0, 10);

// The period of the same length before (-1) or after (+1) this one, by whole calendar months.
function shiftPeriod(period: Period, direction: -1 | 1): Period {
  const [fromYear, fromMonth] = period.from.split("-").map(Number);
  const [toYear, toMonth] = period.to.split("-").map(Number);
  const months = toYear * 12 + toMonth - (fromYear * 12 + fromMonth) + 1;
  const start = fromYear * 12 + (fromMonth - 1) + direction * months;
  const end = start + months - 1;
  const iso = (index: number, day: number) => `${String(Math.floor(index / 12)).padStart(4, "0")}-${String((index % 12) + 1).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
  const lastDay = new Date(Date.UTC(Math.floor(end / 12), (end % 12) + 1, 0)).getUTCDate();
  return { from: iso(start, 1), to: iso(end, lastDay) };
}

export default function GstPage({ params }: { params: Promise<{ businessId: string }> }) {
  const { businessId } = use(params);
  const { locale, hrefFor } = useUrlLocale();
  const copy = messages[locale].gst;
  const api = `/api/businesses/${businessId}/gst`;
  const [data, setData] = useState<GstReturnView | null>(null);
  const [forbidden, setForbidden] = useState(false);
  const [notFound, setNotFound] = useState(false);
  const [loadError, setLoadError] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadedAt, setLoadedAt] = useState<Date | null>(null);
  const [originalFrom, setOriginalFrom] = useState("");
  const [originalTo, setOriginalTo] = useState("");
  const [description, setDescription] = useState("");
  const [amount, setAmount] = useState("");
  const [box, setBox] = useState<"6" | "7">("6");
  const [saving, setSaving] = useState(false);
  // One key per correction the person is entering: a double click or a retry sends the same key, so the server records it once.
  const [clientKey, setClientKey] = useState(() => crypto.randomUUID());
  const [formError, setFormError] = useState("");
  const [notice, setNotice] = useState("");
  const [markingId, setMarkingId] = useState("");
  const [markError, setMarkError] = useState(false);

  const load = async (period?: Period) => {
    setLoading(true);
    try {
      const query = period ? `?from=${encodeURIComponent(period.from)}&to=${encodeURIComponent(period.to)}` : "";
      const response = await fetch(`${api}/returns${query}`);
      if (response.status === 403) { setForbidden(true); return; }
      if (response.status === 404) { setNotFound(true); return; }
      if (!response.ok) throw new Error();
      setData(await response.json() as GstReturnView);
      setLoadError(false);
      setLoadedAt(new Date());
    } catch {
      setLoadError(true);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => { void load(); }, [businessId]);

  const date = (iso: string) => new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeZone: "UTC" }).format(new Date(`${iso}T00:00:00Z`));
  const pounds = (pence: number) => new Intl.NumberFormat(locale, { style: "currency", currency: "GBP", currencyDisplay: "narrowSymbol" }).format(formatPence(pence) as `${number}`);
  const range = (period: Period) => fill(copy.period.range, { start: date(period.from), end: date(period.to) });

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setNotice("");
    setFormError("");
    if (!originalFrom || !originalTo || description.trim() === "" || amount.trim() === "") { setFormError(copy.corrections.form.missing); return; }
    let gstEffectPence: number;
    try {
      gstEffectPence = parsePounds(amount.trim());
    } catch {
      setFormError(copy.corrections.form.invalidAmount);
      return;
    }
    if (gstEffectPence === 0) { setFormError(copy.corrections.form.invalidAmount); return; }
    setSaving(true);
    try {
      const response = await fetch(`${api}/corrections`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ clientKey, originalFrom, originalTo, description: description.trim(), gstEffectPence, box: Number(box), date: today() }),
      });
      if (response.status === 403) { setForbidden(true); return; }
      if (!response.ok) { setFormError(copy.corrections.form.saveError); return; }
      const saved = await response.json() as GstAdjustment;
      setNotice(saved.route === "current_return" ? copy.corrections.form.savedCarried : copy.corrections.form.savedWaiting);
      setClientKey(crypto.randomUUID());
      setOriginalFrom("");
      setOriginalTo("");
      setDescription("");
      setAmount("");
      await load(data?.period);
    } catch {
      setFormError(copy.corrections.form.saveError);
    } finally {
      setSaving(false);
    }
  };

  const markReported = async (id: string) => {
    setMarkingId(id);
    setMarkError(false);
    setNotice("");
    try {
      const response = await fetch(`${api}/corrections/${encodeURIComponent(id)}`, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ reportedOn: today() }),
      });
      if (response.status === 403) { setForbidden(true); return; }
      if (!response.ok) { setMarkError(true); return; }
      setNotice(copy.corrections.reportedSaved);
      await load(data?.period);
    } catch {
      setMarkError(true);
    } finally {
      setMarkingId("");
    }
  };

  const renderStatus = (current: GstReturnView) => {
    const { settlement } = current;
    return (
      <section className="page-card" aria-labelledby="gst-period-title">
        <h2 id="gst-period-title">{copy.period.title}</h2>
        <div className="gst-period-nav">
          <button className="tertiary-button" type="button" disabled={loading} onClick={() => void load(shiftPeriod(current.period, -1))}>{copy.period.previous}</button>
          <p className="gst-period-range">{range(current.period)}</p>
          <button className="tertiary-button" type="button" disabled={loading || current.period.to >= today()} onClick={() => void load(shiftPeriod(current.period, 1))}>{copy.period.next}</button>
        </div>
        {!current.registered && <p className="page-empty">{copy.notRegistered}</p>}
        {current.dueDate !== null && <p>{fill(copy.period.due, { date: date(current.dueDate) })}</p>}
        {current.dueDate === null && current.annualDates === null && <p className="page-empty">{copy.period.noDue}</p>}
        <p className="gst-amount">{fill(copy.settlement[settlement.kind], { amount: pounds(settlement.amountPence) })} <ExplainLink businessId={businessId} figureKey="gst.settlement" locale={locale} /></p>
      </section>
    );
  };

  const renderBoxes = (current: GstReturnView) => (
    <section className="page-card" aria-labelledby="gst-boxes-title">
      <h2 id="gst-boxes-title">{copy.boxes.title}</h2>
      <p className="page-description">{copy.boxes.intro}</p>
      <div className="gst-table-wrap">
        <table className="gst-table">
          <caption>{copy.boxes.caption}</caption>
          <thead>
            <tr>
              <th scope="col">{copy.boxes.columns.box}</th>
              <th scope="col">{copy.boxes.columns.what}</th>
              <th scope="col" className="gst-number">{copy.boxes.columns.amount}</th>
              <th scope="col" className="gst-number">{copy.boxes.columns.entries}</th>
            </tr>
          </thead>
          <tbody>
            {BOXES.map((number) => {
              const count = current.return.lines[number]?.length ?? 0;
              return (
                <tr key={number} className={number === 8 ? "gst-total" : undefined}>
                  <th scope="row">{number}</th>
                  <td>{copy.boxes.labels[String(number) as keyof typeof copy.boxes.labels]} <ExplainLink businessId={businessId} figureKey={`gst.box.${number}`} locale={locale} /></td>
                  <td className="gst-number">{pounds(current.return.boxes[number - 1])}</td>
                  <td className="gst-number">{fill(plural(copy.boxes.entries, count), { count })}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </section>
  );

  const renderReview = (current: GstReturnView) => {
    const { checks } = current;
    const warnings = [...new Set([...current.return.warnings, ...checks.warnings])];
    return (
      <section className="page-card" aria-labelledby="gst-review-title">
        <h2 id="gst-review-title">{copy.review.title}</h2>
        <p className="gst-status">{checks.canApprove ? copy.review.ready : copy.review.notReady}</p>
        <p className="money-hint">{checks.canApprove ? copy.review.readyHint : copy.review.notReadyHint}</p>
        {checks.blockers.length > 0 && (
          <ul className="workbook-list">
            {checks.blockers.map((blocker) => (
              <li key={blocker.key}>
                {copy.review.blockers[blocker.key]}
                {(blocker.key === "uncoded_lines" || blocker.key === "tray_not_empty") && <> <Link className="money-link" href={hrefFor(`/business/${businessId}/movements/import`)}>{copy.review.fixTray}</Link></>}
                {blocker.detail && <small className="money-hint"> {blocker.detail}</small>}
              </li>
            ))}
          </ul>
        )}
        {warnings.length > 0 && (
          <>
            <h3>{copy.review.warningsTitle}</h3>
            <ul className="workbook-list">{warnings.map((warning) => <li key={warning}>{warning}</li>)}</ul>
          </>
        )}
      </section>
    );
  };

  const renderCompare = (current: GstReturnView) => {
    const previous = current.checks.previousBoxes;
    if (previous === null) return null;
    return (
      <section className="page-card" aria-labelledby="gst-compare-title">
        <h2 id="gst-compare-title">{copy.compare.title}</h2>
        <div className="gst-table-wrap">
          <table className="gst-table">
            <caption>{copy.compare.caption}</caption>
            <thead>
              <tr>
                <th scope="col">{copy.compare.columns.box}</th>
                <th scope="col" className="gst-number">{copy.compare.columns.current}</th>
                <th scope="col" className="gst-number">{copy.compare.columns.previous}</th>
                <th scope="col" className="gst-number">{copy.compare.columns.change}</th>
              </tr>
            </thead>
            <tbody>
              {BOXES.map((number) => (
                <tr key={number}>
                  <th scope="row">{number}</th>
                  <td className="gst-number">{pounds(current.return.boxes[number - 1])}</td>
                  <td className="gst-number">{pounds(previous[number - 1])}</td>
                  <td className="gst-number">{pounds(current.return.boxes[number - 1] - previous[number - 1])}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    );
  };

  const renderScheme = (current: GstReturnView) => {
    const { annualDates, partialExemption } = current;
    if (!annualDates && partialExemption.passes) return null;
    return (
      <>
        {annualDates && (
          <section className="page-card" aria-labelledby="gst-annual-title">
            <h2 id="gst-annual-title">{copy.scheme.annualTitle}</h2>
            <p className="money-hint">{copy.scheme.annualIntro}</p>
            <ul className="workbook-list">
              <li>{fill(copy.scheme.returnDue, { date: date(annualDates.returnDue) })}</li>
              <li>{fill(copy.scheme.interimDue, { date: date(annualDates.interimPaymentDue) })}</li>
            </ul>
          </section>
        )}
        {!partialExemption.passes && (
          <section className="page-card" aria-labelledby="gst-unsupported-title">
            <h2 id="gst-unsupported-title">{copy.scheme.notSupportedTitle}</h2>
            {partialExemption.notSupportedReason && <p>{partialExemption.notSupportedReason}</p>}
            {partialExemption.offerHandoffPack && <p className="money-hint">{copy.scheme.handoff}</p>}
          </section>
        )}
      </>
    );
  };

  const renderCorrection = (item: GstAdjustment) => {
    const effect = fill(item.gstEffectPence >= 0 ? copy.corrections.more : copy.corrections.less, { amount: pounds(Math.abs(item.gstEffectPence)) });
    const waiting = item.route === "revenue_jersey" && item.reportedOn === null;
    return (
      <li className="gst-correction" key={item.id}>
        <p><strong>{item.description}</strong></p>
        <p className="money-hint">{fill(copy.corrections.period, { start: date(item.originalPeriodFrom), end: date(item.originalPeriodTo) })}</p>
        <p>{effect}{item.box !== null && <>, {fill(copy.corrections.box, { box: item.box })}</>}</p>
        <p className="money-hint">
          {item.route === "current_return"
            ? (item.carriedPeriodFrom && item.carriedPeriodTo ? fill(copy.corrections.carriedIn, { start: date(item.carriedPeriodFrom), end: date(item.carriedPeriodTo) }) : copy.corrections.carried)
            : item.reportedOn !== null ? fill(copy.corrections.reportedOn, { date: date(item.reportedOn) }) : copy.corrections.waiting}
        </p>
        {waiting && (
          <div className="page-actions">
            <button className="tertiary-button" type="button" disabled={markingId === item.id} onClick={() => void markReported(item.id)}>
              {markingId === item.id ? copy.corrections.marking : copy.corrections.markReported}
            </button>
          </div>
        )}
      </li>
    );
  };

  const renderCorrections = (current: GstReturnView) => (
    <section className="page-card" aria-labelledby="gst-corrections-title">
      <h2 id="gst-corrections-title">{copy.corrections.title}</h2>
      <p className="money-hint">{copy.corrections.hint}</p>
      {current.corrections.length === 0 ? <p className="page-empty">{copy.corrections.empty}</p> : <ul className="gst-correction-list">{current.corrections.map(renderCorrection)}</ul>}
      {markError && <p className="page-error" role="alert">{copy.corrections.reportError}</p>}

      <h3 id="gst-correction-form-title">{copy.corrections.form.title}</h3>
      <form className="money-form" aria-labelledby="gst-correction-form-title" onSubmit={(event) => void submit(event)}>
        <div className="money-dates">
          <div className="money-field">
            <label htmlFor="gst-original-from">{copy.corrections.form.originalFrom}</label>
            <input className="page-input" id="gst-original-from" type="date" value={originalFrom} onChange={(event) => setOriginalFrom(event.target.value)} />
          </div>
          <div className="money-field">
            <label htmlFor="gst-original-to">{copy.corrections.form.originalTo}</label>
            <input className="page-input" id="gst-original-to" type="date" value={originalTo} onChange={(event) => setOriginalTo(event.target.value)} />
          </div>
        </div>
        <div className="money-field">
          <label htmlFor="gst-description">{copy.corrections.form.description}</label>
          <input className="page-input" id="gst-description" type="text" maxLength={500} aria-describedby="gst-description-hint" value={description} onChange={(event) => setDescription(event.target.value)} />
          <p className="money-hint" id="gst-description-hint">{copy.corrections.form.descriptionHint}</p>
        </div>
        <div className="money-field">
          <label htmlFor="gst-amount">{copy.corrections.form.amount}</label>
          <input className="page-input" id="gst-amount" type="text" inputMode="decimal" autoComplete="off" aria-describedby="gst-amount-hint" value={amount} onChange={(event) => setAmount(event.target.value)} />
          <p className="money-hint" id="gst-amount-hint">{copy.corrections.form.amountHint}</p>
        </div>
        <div className="money-field">
          <label htmlFor="gst-box">{copy.corrections.form.box}</label>
          <select className="page-input" id="gst-box" value={box} onChange={(event) => setBox(event.target.value as "6" | "7")}>
            <option value="6">{copy.corrections.form.box6}</option>
            <option value="7">{copy.corrections.form.box7}</option>
          </select>
        </div>
        {formError && <p className="page-error" role="alert">{formError}</p>}
        {notice && <p className="page-feedback" role="status" aria-live="polite">{notice}</p>}
        <div className="page-actions">
          <button className="primary-button" type="submit" disabled={saving}>{saving ? copy.corrections.form.saving : copy.corrections.form.submit}</button>
        </div>
      </form>
    </section>
  );

  return (
    <main className="operational-page settings-page">
      <div className="page-shell settings-shell money-shell">
        <Link className="page-back" href={hrefFor(`/business/${businessId}/invoices`)}>{copy.back}</Link>
        <section className="page-card" aria-labelledby="gst-title">
          <p className="page-eyebrow">{copy.eyebrow}</p>
          <h1 className="page-title" id="gst-title">{copy.title}</h1>
          <p className="page-description">{copy.description}</p>
          {forbidden && <p className="page-empty">{copy.forbidden}</p>}
          {notFound && <p className="page-empty">{copy.notFound}</p>}
          {loadError && <p className="page-error" role="alert">{copy.loadError}</p>}
        </section>

        {!forbidden && !notFound && data && (
          <>
            {renderStatus(data)}
            {renderBoxes(data)}
            {renderReview(data)}
            {renderCompare(data)}
            {renderScheme(data)}
            {renderCorrections(data)}
          </>
        )}

        {!forbidden && !notFound && (
          <div className="page-actions">
            <p className="page-feedback" role="status" aria-live="polite">{loading ? copy.loading : loadedAt ? fill(copy.loadedAt, { time: new Intl.DateTimeFormat(locale, { timeStyle: "short" }).format(loadedAt) }) : ""}</p>
            <button className="tertiary-button" type="button" disabled={loading} onClick={() => void load(data?.period)}>{copy.refresh}</button>
          </div>
        )}
      </div>
    </main>
  );
}
