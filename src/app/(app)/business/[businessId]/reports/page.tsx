"use client";

import Link from "next/link";
import { use, useEffect, useMemo, useState } from "react";

import { messages } from "@/i18n/config";
import type { FinancialYear } from "@/modules/accounting/money-repository";
import type { DrillEntry } from "@/modules/reports/ledger-read";
import type { Drill } from "@/modules/reports/types";
import { buildReportView, formatDate, formatMoney, type ReportData } from "@/modules/reports/view";
import { useUrlLocale } from "@/ui/useUrlLocale";

import styles from "./reports.module.css";

const REPORTS = [
  { name: "profit-and-loss", tab: "profitAndLoss" },
  { name: "balance-sheet", tab: "balanceSheet" },
  { name: "cash", tab: "cash" },
  { name: "suppliers", tab: "owedToSuppliers" },
  { name: "customers", tab: "owedByCustomers" },
  { name: "gst", tab: "gst" },
] as const;
type ReportName = (typeof REPORTS)[number]["name"];

const today = () => new Date().toISOString().slice(0, 10);

export default function ReportsPage({ params }: { params: Promise<{ businessId: string }> }) {
  const { businessId } = use(params);
  const { locale, hrefFor } = useUrlLocale();
  const copy = messages[locale].reports;
  const api = `/api/businesses/${businessId}/reports`;

  const [report, setReport] = useState<ReportName>("profit-and-loss");
  const [years, setYears] = useState<FinancialYear[]>([]);
  const [yearId, setYearId] = useState("");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [at, setAt] = useState(today());
  const [comparative, setComparative] = useState(false);
  const [monthly, setMonthly] = useState(false);
  const [data, setData] = useState<ReportData | null>(null);
  const [state, setState] = useState<"loading" | "ready" | "forbidden" | "error">("loading");
  const [drill, setDrill] = useState<{ label: string; entries: DrillEntry[]; totalPence: number } | "error" | null>(null);

  useEffect(() => {
    void (async () => {
      const response = await fetch(`/api/businesses/${businessId}/financial-years`);
      if (!response.ok) return;
      const loaded = (await response.json() as FinancialYear[]).sort((a, b) => (a.status === "open" ? 0 : 1) - (b.status === "open" ? 0 : 1) || b.startDate.localeCompare(a.startDate));
      setYears(loaded);
      if (loaded[0]) { setYearId(loaded[0].id); setFrom(loaded[0].startDate); setTo(loaded[0].endDate); }
    })();
  }, [businessId]);

  const query = useMemo(() => {
    const search = new URLSearchParams({ locale });
    if (report === "profit-and-loss" || report === "gst") { search.set("from", from); search.set("to", to); }
    if (report === "profit-and-loss" && comparative) search.set("comparative", "1");
    if (report === "profit-and-loss" && monthly) search.set("monthly", "1");
    if (report === "balance-sheet") { search.set("at", at); if (comparative) search.set("comparative", "1"); }
    if (report === "cash") search.set("yearId", yearId);
    if (report === "suppliers" || report === "customers") search.set("at", at);
    return search;
  }, [report, from, to, at, comparative, monthly, yearId, locale]);
  const ready = report === "cash" ? yearId !== "" : report === "balance-sheet" || report === "suppliers" || report === "customers" ? at !== "" : from !== "" && to !== "";

  useEffect(() => {
    if (!ready) return;
    let current = true;
    setState("loading");
    setDrill(null);
    void (async () => {
      try {
        const response = await fetch(`${api}/${report}?${query}`);
        if (!current) return;
        if (response.status === 403 || response.status === 404) { setState("forbidden"); return; }
        if (!response.ok) throw new Error();
        setData(await response.json() as ReportData);
        setState("ready");
      } catch {
        if (current) setState("error");
      }
    })();
    return () => { current = false; };
  }, [api, report, query, ready]);

  const view = data && state === "ready" ? buildReportView(data, locale) : null;

  const open = async (label: string, figureDrill: Drill) => {
    setDrill(null);
    try {
      const response = await fetch(`${api}/entries?drill=${encodeURIComponent(JSON.stringify(figureDrill))}`);
      if (!response.ok) throw new Error();
      setDrill({ label, ...(await response.json() as { entries: DrillEntry[]; totalPence: number }) });
    } catch {
      setDrill("error");
    }
  };

  const pickYear = (id: string) => {
    setYearId(id);
    const year = years.find((candidate) => candidate.id === id);
    if (year) { setFrom(year.startDate); setTo(year.endDate); }
  };
  const download = (format: "csv" | "pdf") => `${api}/${report}?${query}&format=${format}`;
  const needsRange = report === "profit-and-loss" || report === "gst";
  const needsAt = report === "balance-sheet" || report === "suppliers" || report === "customers";

  return (
    <main className="operational-page settings-page">
      <div className="page-shell settings-shell money-shell">
        <Link className="page-back" href={hrefFor(`/business/${businessId}/invoices`)}>LedgerHarbour / {copy.title}</Link>
        <section className="page-card" aria-labelledby="reports-title">
          <p className="page-eyebrow">{copy.eyebrow}</p>
          <h1 className="page-title" id="reports-title">{copy.title}</h1>
          <p className="page-description">{copy.description}</p>

          <div className={styles.tabs} role="group" aria-label={copy.title}>
            {REPORTS.map((item) => <button key={item.name} type="button" className={styles.tab} aria-pressed={report === item.name} onClick={() => setReport(item.name)}>{copy.tabs[item.tab]}</button>)}
          </div>

          <div className={styles.controls}>
            {(needsRange || report === "cash") && years.length > 0 && (
              <div className="money-field">
                <label htmlFor="report-year">{copy.controls.year}</label>
                <select className="page-input" id="report-year" value={yearId} onChange={(event) => pickYear(event.target.value)}>
                  {years.map((year) => <option key={year.id} value={year.id}>{formatDate(year.startDate, locale)} – {formatDate(year.endDate, locale)}</option>)}
                </select>
              </div>
            )}
            {needsRange && (
              <>
                <div className="money-field"><label htmlFor="report-from">{copy.controls.from}</label><input className="page-input" id="report-from" type="date" value={from} onChange={(event) => setFrom(event.target.value)} /></div>
                <div className="money-field"><label htmlFor="report-to">{copy.controls.to}</label><input className="page-input" id="report-to" type="date" value={to} onChange={(event) => setTo(event.target.value)} /></div>
              </>
            )}
            {needsAt && <div className="money-field"><label htmlFor="report-at">{copy.controls.at}</label><input className="page-input" id="report-at" type="date" value={at} onChange={(event) => setAt(event.target.value)} /></div>}
            {(report === "profit-and-loss" || report === "balance-sheet") && <label className={styles.check}><input type="checkbox" checked={comparative} onChange={(event) => setComparative(event.target.checked)} />{copy.controls.comparative}</label>}
            {report === "profit-and-loss" && <label className={styles.check}><input type="checkbox" checked={monthly} onChange={(event) => setMonthly(event.target.checked)} />{copy.controls.monthly}</label>}
          </div>

          <p className="page-feedback" role="status" aria-live="polite">{state === "loading" ? copy.loading : ""}</p>
          {state === "forbidden" && <p className="page-empty">{copy.forbidden}</p>}
          {state === "error" && <p className="page-error" role="alert">{copy.loadError}</p>}

          {view && (
            <>
              <h2>{view.title}</h2>
              <p className="page-description">{view.subtitle}</p>
              {view.rows.length === 0 ? <p className="page-empty">{copy.empty}</p> : (
                <div className={styles.scroll}>
                  <table className={styles.table}>
                    <thead><tr><th scope="col"><span className="sr-only">{view.title}</span></th>{view.columns.map((column) => <th key={column} scope="col">{column}</th>)}</tr></thead>
                    <tbody>
                      {view.rows.map((row, index) => (
                        <tr key={index} className={styles[row.kind]}>
                          <th scope="row">{row.label}</th>
                          {row.cells.map((cell, cellIndex) => (
                            <td key={cellIndex}>{cell.figure ? <button type="button" className={styles.figure} onClick={() => void open(row.label, cell.figure!.drill)}>{cell.text}</button> : cell.text}</td>
                          ))}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
              {view.notes.map((note) => <p key={note} className={`page-description ${styles.notes}`}>{note}</p>)}
              <div className={styles.downloads}>
                <a className="tertiary-button" href={download("pdf")} download>{copy.controls.downloadPdf}</a>
                <a className="tertiary-button" href={download("csv")} download>{copy.controls.downloadCsv}</a>
              </div>
            </>
          )}

          {drill === "error" && <p className="page-error" role="alert">{copy.drill.loadError}</p>}
          {drill && drill !== "error" && (
            <section className={styles.drill} aria-labelledby="drill-title">
              <h3 id="drill-title">{copy.drill.title}: {drill.label}</h3>
              <table className={styles.table}>
                <thead><tr><th scope="col">{copy.drill.description}</th><th scope="col">{copy.drill.date}</th><th scope="col">{copy.drill.amount}</th></tr></thead>
                <tbody>
                  {drill.entries.map((entry) => (
                    <tr key={entry.id}>
                      <th scope="row">{entry.narrative}{entry.documentHref && <> · <a className="money-link" href={entry.documentHref}>{copy.drill.document}</a></>}</th>
                      <td>{formatDate(entry.date, locale)}</td>
                      <td>{formatMoney(entry.pence, locale)}</td>
                    </tr>
                  ))}
                  <tr className={styles.total}><th scope="row">{copy.drill.total}</th><td /><td>{formatMoney(drill.totalPence, locale)}</td></tr>
                </tbody>
              </table>
              <button type="button" className="tertiary-button" onClick={() => setDrill(null)}>{copy.drill.close}</button>
            </section>
          )}
        </section>
      </div>
    </main>
  );
}
