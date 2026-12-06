"use client";

import Link from "next/link";
import { use, useEffect, useState } from "react";

import { messages } from "@/i18n/config";
import { formatPence } from "@/modules/accounting/money";
import type { ObligationPeriodView } from "@/modules/profile/service";
import type { WatchWarning } from "@/modules/profile/watch";
import { useUrlLocale } from "@/ui/useUrlLocale";

import styles from "./calendar.module.css";

type Data = { today: string; periods: ObligationPeriodView[]; warnings: WatchWarning[] };
type Draft = { status: string; filedOn: string; paidOn: string; reference: string };

const fill = (text: string, values: Record<string, string | number>) => text.replace(/\{(\w+)\}/g, (match, key: string) => (key in values ? String(values[key]) : match));

export default function CalendarPage({ params }: { params: Promise<{ businessId: string }> }) {
  const { businessId } = use(params);
  const { locale, hrefFor } = useUrlLocale();
  const copy = messages[locale].profile;
  const api = `/api/businesses/${businessId}/obligations`;
  const [data, setData] = useState<Data | null>(null);
  const [state, setState] = useState<"loading" | "ready" | "forbidden" | "error">("loading");
  const [drafts, setDrafts] = useState<Record<string, Draft>>({});
  const [notice, setNotice] = useState<Record<string, string>>({});
  const [reminded, setReminded] = useState<string | null>(null);

  const load = async () => {
    try {
      const response = await fetch(api);
      if (response.status === 403 || response.status === 404) { setState("forbidden"); return; }
      if (!response.ok) throw new Error();
      setData(await response.json() as Data);
      setState("ready");
    } catch {
      setState("error");
    }
  };
  useEffect(() => { void load(); }, [businessId]);

  const date = (iso: string) => new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeZone: "UTC" }).format(new Date(`${iso}T00:00:00Z`));
  const pounds = (pence: number) => new Intl.NumberFormat(locale, { style: "currency", currency: "GBP", currencyDisplay: "narrowSymbol" }).format(formatPence(pence) as `${number}`);
  const kinds = copy.kinds as Record<string, string>;
  const words = copy.periodWords as Record<string, string>;
  const authorities = copy.authority as Record<string, string>;
  const statusLabels = copy.status as Record<string, string>;
  const watchText = copy.watch as unknown as Record<string, Record<string, string>>;
  const actionLabels = copy.watch.actions as Record<string, string>;

  const label = (period: ObligationPeriodView) => {
    const suffix = period.periodKey.split("-").at(-1) ?? "";
    const base = kinds[period.kind] ?? period.kind;
    return period.kind === "personal_tax_payment" ? `${base} ${period.periodKey.slice(0, 4)} (${words[suffix] ?? suffix})` : period.periodKey.length > 0 && !/^\d{4}-\d{2}-\d{2}$/.test(period.periodKey) ? `${base} ${period.periodKey}` : base;
  };
  const draftOf = (period: ObligationPeriodView): Draft => drafts[period.id] ?? { status: period.status, filedOn: period.filedOn ?? data!.today, paidOn: period.paidOn ?? data!.today, reference: "" };
  const setDraft = (period: ObligationPeriodView, changes: Partial<Draft>) => setDrafts((current) => ({ ...current, [period.id]: { ...draftOf(period), ...changes } }));

  const save = async (period: ObligationPeriodView) => {
    const draft = draftOf(period);
    const body: Record<string, unknown> = { kind: period.kind, periodKey: period.periodKey, status: draft.status };
    if (draft.status === "filed") { body.filedOn = draft.filedOn; if (draft.reference) body.filedReference = draft.reference; }
    if (draft.status === "paid") { body.paidOn = draft.paidOn; if (draft.reference) body.paidReference = draft.reference; }
    const response = await fetch(api, { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
    if (response.ok) {
      setNotice((current) => ({ ...current, [period.id]: copy.calendar.saved }));
      setDrafts((current) => { const next = { ...current }; delete next[period.id]; return next; });
      await load();
    } else {
      const reason = (await response.json().catch(() => null) as { error?: { code?: string } } | null)?.error?.code ?? String(response.status);
      setNotice((current) => ({ ...current, [period.id]: fill(copy.calendar.saveError, { reason }) }));
    }
  };

  const remind = async () => {
    const response = await fetch(`${api}/reminders`, { method: "POST" });
    if (response.ok) setReminded(fill(copy.calendar.reminded, { count: ((await response.json()) as { reminded: number }).reminded }));
  };

  return (
    <main className="operational-page settings-page">
      <div className="page-shell settings-shell">
        <section className="page-card" aria-labelledby="calendar-title">
          <p className="page-eyebrow">{copy.calendar.eyebrow}</p>
          <h1 className="page-title" id="calendar-title">{copy.calendar.title}</h1>
          <p className="money-hint">{copy.calendar.intro}</p>
          {state === "loading" && <p role="status">{copy.calendar.loading}</p>}
          {state === "error" && <p role="alert">{copy.calendar.loadError}</p>}
          {state === "forbidden" && <p role="alert">{copy.calendar.forbidden}</p>}
          {state === "ready" && data && (
            <>
              {data.warnings.map((warning) => (
                <section className={styles.warning} key={warning.kind} aria-label={watchText[warning.kind][warning.level] ?? watchText[warning.kind].reached}>
                  <strong>{watchText[warning.kind][warning.level] ?? watchText[warning.kind].reached}</strong>
                  <span>{copy.watch.current}: {pounds(warning.currentPence)}. {copy.watch.limit}: {pounds(warning.limitPence)}.</span>
                  <span className={styles.warningActions}>{warning.actions.map((action) => <span className={styles.badge} key={action}>{actionLabels[action]}</span>)}</span>
                </section>
              ))}
              <div className={styles.toolbar}>
                <button type="button" onClick={() => void remind()}>{copy.calendar.remind}</button>
                {reminded && <span role="status">{reminded}</span>}
                <Link className="money-link" href={hrefFor(`/business/${businessId}/profile`)}>{copy.calendar.profileLink}</Link>
              </div>
              {data.periods.length === 0 ? <p className="page-empty">{copy.calendar.empty}</p> : (
                <ul className={styles.list}>
                  {data.periods.map((period) => {
                    const draft = draftOf(period);
                    const finished = period.status === "filed" || period.status === "paid";
                    const overdue = !finished && period.dueDate < data.today;
                    return (
                      <li key={period.id} className={`${styles.item} ${overdue ? styles.itemOverdue : ""}`}>
                        <div className={styles.head}>
                          <h2 className={styles.title}>{label(period)}</h2>
                          <span className={styles.due}>{copy.calendar.due} {date(period.dueDate)} {overdue && <span className={styles.overdue}>{copy.calendar.overdue}</span>}</span>
                        </div>
                        <p className={styles.meta}>
                          <span className={styles.badge}>{statusLabels[period.status]}</span>
                          <span>{copy.calendar.where}: {authorities[period.authority] ?? period.authority}</span>
                          {period.feePence !== null && <span>{copy.calendar.fee}: {pounds(period.feePence)}</span>}
                          {period.kind === "annual_confirmation" && period.periodStart && period.periodEnd && <span>{fill(copy.calendar.window, { start: date(period.periodStart), end: date(period.periodEnd) })}</span>}
                          {period.filedOn && <span>{fill(copy.calendar.filedOn, { date: date(period.filedOn) })}{period.filedReference ? `, ${fill(copy.calendar.reference, { value: period.filedReference })}` : ""}</span>}
                          {period.paidOn && <span>{fill(copy.calendar.paidOn, { date: date(period.paidOn) })}{period.paidReference ? `, ${fill(copy.calendar.reference, { value: period.paidReference })}` : ""}</span>}
                        </p>
                        <form className={styles.form} onSubmit={(event) => { event.preventDefault(); void save(period); }}>
                          <label>{copy.calendar.setStatus}
                            <select value={draft.status} onChange={(event) => setDraft(period, { status: event.target.value })}>
                              {Object.keys(statusLabels).map((status) => <option key={status} value={status}>{statusLabels[status]}</option>)}
                            </select>
                          </label>
                          {draft.status === "filed" && <label>{copy.calendar.filedDate}<input type="date" value={draft.filedOn} onChange={(event) => setDraft(period, { filedOn: event.target.value })} /></label>}
                          {draft.status === "paid" && <label>{copy.calendar.paidDate}<input type="date" value={draft.paidOn} onChange={(event) => setDraft(period, { paidOn: event.target.value })} /></label>}
                          {(draft.status === "filed" || draft.status === "paid") && <label>{copy.calendar.referenceLabel}<input type="text" maxLength={200} value={draft.reference} onChange={(event) => setDraft(period, { reference: event.target.value })} /></label>}
                          <button type="submit">{copy.calendar.save}</button>
                          {notice[period.id] && <span role="status">{notice[period.id]}</span>}
                        </form>
                      </li>
                    );
                  })}
                </ul>
              )}
              <p className="money-hint">{copy.calendar.official}</p>
            </>
          )}
        </section>
      </div>
    </main>
  );
}
