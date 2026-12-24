"use client";

import { use, useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { ReactNode } from "react";

import { messages } from "@/i18n/config";
import { withLocale } from "@/i18n/locale";
import type { FinancialYear } from "@/modules/accounting/money-repository";
import type { DrillEntry } from "@/modules/reports/ledger-read";
import { IncompleteRow } from "@/modules/experience/ui/IncompleteRow";
import type { Drill } from "@/modules/reports/types";
import type { ReportData, ViewCell, ViewRow } from "@/modules/reports/view";
import { formatDate, formatDateRange, formatMoney } from "@/ui/format";
import { Badge, Button, ButtonLink, DataTable, EmptyState, ErrorState, Field, LoadingState, Notice, PageHeader, Select, Sheet, TextInput } from "@/ui/primitives";
import type { Column } from "@/ui/primitives";
import { RowChevron } from "@/ui/RowChevron";
import { useUrlLocale } from "@/ui/useUrlLocale";

import compact from "../calendar/compact.module.css";

import styles from "./reports.module.css";
import { screenView, splitSections } from "./sections";
import { readReportState, REPORT_NAMES, usesAt, usesComparative, usesMonthly, usesRange, usesYear, writeReportState, type ReportName } from "./url-state";

const TAB_KEYS = {
  "profit-and-loss": "profitAndLoss",
  "balance-sheet": "balanceSheet",
  cash: "cash",
  suppliers: "owedToSuppliers",
  customers: "owedByCustomers",
  gst: "gst",
} as const satisfies Record<ReportName, string>;

const today = () => new Date().toISOString().slice(0, 10);
const fill = (text: string, values: Record<string, string>) => text.replace(/\{(\w+)\}/g, (match, key: string) => values[key] ?? match);

type YearsState = "loading" | "ready" | "error" | "forbidden";
type DrillState =
  | { label: string; figure: Drill; status: "loading" | "error" }
  | { label: string; figure: Drill; status: "ready"; entries: DrillEntry[]; totalPence: number };
interface Line { row: ViewRow; index: number }

export default function ReportsPage({ params }: { params: Promise<{ businessId: string }> }) {
  const { businessId } = use(params);
  const { locale, searchParams } = useUrlLocale();
  const copy = messages[locale].reports;
  const api = `/api/businesses/${businessId}/reports`;
  const home = withLocale(`/business/${businessId}`, "", locale);

  const [initial] = useState(() => readReportState(searchParams, today()));
  const [report, setReport] = useState<ReportName>(initial.report);
  const [years, setYears] = useState<FinancialYear[]>([]);
  const [yearsState, setYearsState] = useState<YearsState>("loading");
  const [yearsTick, setYearsTick] = useState(0);
  const [yearId, setYearId] = useState(initial.yearId);
  const [from, setFrom] = useState(initial.from);
  const [to, setTo] = useState(initial.to);
  const [optionsOpen, setOptionsOpen] = useState(initial.comparative || initial.monthly);
  const [at, setAt] = useState(initial.at);
  const [comparative, setComparative] = useState(initial.comparative);
  const [monthly, setMonthly] = useState(initial.monthly);
  const [loaded, setLoaded] = useState<{ report: ReportName; key: string; data: ReportData } | null>(null);
  const [state, setState] = useState<"loading" | "ready" | "forbidden" | "error">("loading");
  const [tick, setTick] = useState(0);
  const [drill, setDrill] = useState<DrillState | null>(null);
  const drillTicket = useRef(0);
  const latest = useRef({ yearId, from, to });
  latest.current = { yearId, from, to };

  useEffect(() => {
    let current = true;
    setYearsState("loading");
    void (async () => {
      try {
        const response = await fetch(`/api/businesses/${businessId}/financial-years`);
        if (!current) return;
        if (response.status === 403 || response.status === 404) { setYearsState("forbidden"); return; }
        if (!response.ok) throw new Error();
        const list = (await response.json() as FinancialYear[]).sort((a, b) => (a.status === "open" ? 0 : 1) - (b.status === "open" ? 0 : 1) || b.startDate.localeCompare(a.startDate));
        if (!current) return;
        setYears(list);
        const wanted = latest.current;
        const chosen = list.find((year) => year.id === wanted.yearId) ?? list[0];
        if (chosen) {
          const nextFrom = wanted.from || chosen.startDate;
          const nextTo = wanted.to || chosen.endDate;
          setYearId(chosen.id);
          setFrom(nextFrom);
          setTo(nextTo);
          if (nextFrom !== chosen.startDate || nextTo !== chosen.endDate) setOptionsOpen(true);
        }
        setYearsState("ready");
      } catch {
        if (current) setYearsState("error");
      }
    })();
    return () => { current = false; };
  }, [businessId, yearsTick]);

  // The address always says what is on screen, so a reload or a shared link shows the same report.
  useEffect(() => {
    const next = writeReportState({ report, yearId, from, to, at, comparative, monthly }, new URLSearchParams(window.location.search));
    if (next !== window.location.search.replace(/^\?/, "")) window.history.replaceState(null, "", `${window.location.pathname}?${next}`);
  }, [report, yearId, from, to, at, comparative, monthly]);

  const rangeInvalid = usesRange(report) && from !== "" && to !== "" && from > to;
  const ready = !rangeInvalid && (report === "cash" ? yearId !== "" : usesAt(report) ? at !== "" : from !== "" && to !== "");
  const needsYears = usesRange(report) || report === "cash";

  const query = useMemo(() => {
    const search = new URLSearchParams({ locale });
    if (usesRange(report)) { search.set("from", from); search.set("to", to); }
    if (report === "profit-and-loss" && comparative) search.set("comparative", "1");
    if (usesMonthly(report) && monthly) search.set("monthly", "1");
    if (report === "balance-sheet") { search.set("at", at); if (comparative) search.set("comparative", "1"); }
    if (report === "cash") search.set("yearId", yearId);
    if (report === "suppliers" || report === "customers") search.set("at", at);
    return search;
  }, [report, from, to, at, comparative, monthly, yearId, locale]);
  const key = `${report}?${query}`;

  useEffect(() => {
    if (!ready) return;
    let current = true;
    setState("loading");
    void (async () => {
      try {
        const response = await fetch(`${api}/${report}?${query}`);
        if (!current) return;
        if (response.status === 403 || response.status === 404) { setState("forbidden"); return; }
        if (!response.ok) throw new Error();
        const data = await response.json() as ReportData;
        if (!current) return;
        setLoaded({ report, key, data });
        setState("ready");
      } catch {
        if (current) setState("error");
      }
    })();
    return () => { current = false; };
  }, [api, report, query, key, ready, tick]);

  const shown = loaded && loaded.report === report ? loaded : null;
  const view = useMemo(() => (shown ? screenView(shown.data, locale) : null), [shown, locale]);
  const busy = state === "loading" || (shown !== null && shown.key !== key);

  const open = useCallback(async (label: string, figure: Drill) => {
    const ticket = ++drillTicket.current;
    setDrill({ label, figure, status: "loading" });
    try {
      const response = await fetch(`${api}/entries?drill=${encodeURIComponent(JSON.stringify(figure))}`);
      if (!response.ok) throw new Error();
      const body = await response.json() as { entries: DrillEntry[]; totalPence: number };
      if (ticket === drillTicket.current) setDrill({ label, figure, status: "ready", ...body });
    } catch {
      if (ticket === drillTicket.current) setDrill({ label, figure, status: "error" });
    }
  }, [api]);
  const closeDrill = () => { drillTicket.current += 1; setDrill(null); };

  const pickYear = (id: string) => {
    setYearId(id);
    const year = years.find((candidate) => candidate.id === id);
    if (year) { setFrom(year.startDate); setTo(year.endDate); }
  };
  const href = (format: "csv" | "pdf") => `${api}/${report}?${query}&format=${format}`;

  const forbidden = (
    <EmptyState title={copy.forbiddenTitle} body={copy.forbidden} action={<ButtonLink href={home} variant="primary">{copy.backHome}</ButtonLink>} />
  );

  const figureCell = (row: ViewRow, cell: ViewCell, column: string, single: boolean): ReactNode => {
    const figure = cell.figure;
    if (!figure) return cell.text;
    const label = single ? fill(copy.figure.one, { row: row.label, amount: cell.text }) : fill(copy.figure.many, { row: row.label, column, amount: cell.text });
    return (
      <span className={styles.figure}>
        <Button variant="quiet" aria-label={label} onClick={() => void open(row.label, figure.drill)}>{cell.text}{single ? <RowChevron /> : null}</Button>
      </span>
    );
  };

  const reportBody = (current: NonNullable<typeof view>, data: ReportData): ReactNode => {
    const single = current.columns.length === 1;
    const columns: Column<Line>[] = [
      {
        key: "label",
        header: current.title,
        primary: true,
        cell: ({ row }) => <span className={row.kind === "total" ? styles.rowTotal : row.kind === "account" ? styles.rowAccount : undefined}>{row.label}</span>,
      },
      ...current.columns.map((column, columnIndex): Column<Line> => ({
        key: `c${columnIndex}`,
        header: column,
        align: "end",
        hideLabelInCard: single,
        cell: ({ row }) => {
          const cell = row.cells[columnIndex];
          if (!cell) return null;
          return <span className={row.kind === "total" ? styles.rowTotal : undefined}>{figureCell(row, cell, column, single)}</span>;
        },
      })),
    ];
    const balanceOff = data.kind === "balanceSheet" && (!data.report.check.balances || data.report.check.comparativeBalances === false);
    return (
      <>
        {splitSections(current.rows).map((section, sectionIndex) => (
          <div className={`${compact.table} ${compact.plain} ${single ? `${compact.pairs} ${styles.single}` : ""} ${styles.section}`} key={sectionIndex}><DataTable
            caption={section.title ?? current.title}
            captionHidden={section.title === null}
            columns={columns}
            rows={section.rows.map((row, index) => ({ row, index }))}
            rowKey={(line) => String(line.index)}
            empty={null}
          /></div>
        ))}
        {current.notes.map((note, index) => (data.kind === "balanceSheet" && balanceOff && index === 0
          ? <Notice key={note} tone="warning">{note}</Notice>
          : <p key={note} className={compact.muted}>{note}</p>))}
      </>
    );
  };

  let body: ReactNode = null;
  if (!ready && needsYears && !rangeInvalid) {
    if (yearsState === "loading") body = <LoadingState label={copy.loading} />;
    else if (yearsState === "forbidden") body = forbidden;
    else if (yearsState === "error") body = <ErrorState title={copy.loadErrorTitle} body={copy.yearsError} retry={{ label: copy.retry, onClick: () => setYearsTick((value) => value + 1) }} />;
    else body = (
      <EmptyState
        title={copy.noYearTitle}
        body={copy.noYearBody}
        action={<ButtonLink href={withLocale(`/business/${businessId}/settings/accounts`, "", locale)} variant="primary">{copy.noYearLink}</ButtonLink>}
      />
    );
  } else if (ready) {
    if (state === "forbidden") body = forbidden;
    else if (state === "error") body = <ErrorState title={copy.loadErrorTitle} body={copy.loadError} retry={{ label: copy.retry, onClick: () => setTick((value) => value + 1) }} />;
    else if (shown && view) {
      body = (
        <div className={`${compact.stack} ${busy ? compact.busy : ""}`} aria-busy={busy}>
          {busy ? <p className="sr-only" role="status">{copy.loading}</p> : null}
          <div className={styles.head}>
            <div>
              <h2 className={compact.title} id="report-title">{view.title}{shown.data.kind === "profitAndLoss" && shown.data.incomplete ? <> <Badge tone="warning">{messages[locale].experience.dashboard.incomplete}</Badge></> : null}</h2>
              <p className={compact.muted}>{view.subtitle}</p>
            </div>
            {view.rows.length === 0 ? null : (
              <div className={styles.downloads}>
                <ButtonLink href={href("pdf")} variant="secondary" aria-label={copy.controls.downloadPdf} download>PDF</ButtonLink>
                <ButtonLink href={href("csv")} variant="secondary" aria-label={copy.controls.downloadCsv} download>CSV</ButtonLink>
              </div>
            )}
          </div>
          {shown.data.kind === "profitAndLoss" && shown.data.incomplete ? <IncompleteRow gap={shown.data.incomplete} businessId={businessId} locale={locale} /> : null}
          {view.rows.length === 0 ? <EmptyState title={copy.emptyTitle} body={copy.empty} /> : reportBody(view, shown.data)}
        </div>
      );
    } else body = <LoadingState label={copy.loading} />;
  }

  const drillTotal = drill?.status === "ready" ? <strong>{copy.drill.total} {formatMoney(drill.totalPence)}</strong> : null;

  return (
    <div className={compact.page}>
      <PageHeader title={copy.title} description={copy.description} />

      <div className={compact.tight}>
        <div className={compact.bar}>
          <Field label={copy.chooser.label}>
            {(control) => (
              <Select {...control} value={report} onChange={(event) => setReport(event.target.value as ReportName)}>
                {REPORT_NAMES.map((name) => <option key={name} value={name}>{copy.tabs[TAB_KEYS[name]]}</option>)}
              </Select>
            )}
          </Field>
          {usesYear(report) && years.length > 0 ? (
            <Field label={copy.controls.year}>
              {(control) => (
                <Select {...control} value={yearId} onChange={(event) => pickYear(event.target.value)}>
                  {years.map((year) => <option key={year.id} value={year.id}>{formatDateRange(year.startDate, year.endDate, locale)}</option>)}
                </Select>
              )}
            </Field>
          ) : null}
          {usesAt(report) ? (
            <Field label={copy.controls.at}>
              {(control) => <TextInput {...control} type="date" value={at} onChange={(event) => setAt(event.target.value)} />}
            </Field>
          ) : null}
        </div>

        {usesRange(report) || usesComparative(report) ? (
          <details className={`lh-disclosure ${styles.options}`} open={optionsOpen} onToggle={(event) => setOptionsOpen(event.currentTarget.open)}>
            <summary>{copy.controls.options}</summary>
            <div className={styles.optionsBody}>
              {usesRange(report) ? (
                <div className={styles.fields}>
                  <Field label={copy.controls.from}>
                    {(control) => <TextInput {...control} type="date" value={from} onChange={(event) => setFrom(event.target.value)} />}
                  </Field>
                  <Field label={copy.controls.to} error={rangeInvalid ? copy.controls.rangeInvalid : null}>
                    {(control) => <TextInput {...control} type="date" value={to} onChange={(event) => setTo(event.target.value)} />}
                  </Field>
                </div>
              ) : null}
              {usesComparative(report) ? <label className="lh-choice"><input type="checkbox" checked={comparative} onChange={(event) => setComparative(event.target.checked)} />{copy.controls.comparative}</label> : null}
              {usesMonthly(report) ? <label className="lh-choice"><input type="checkbox" checked={monthly} onChange={(event) => setMonthly(event.target.checked)} />{copy.controls.monthly}</label> : null}
            </div>
          </details>
        ) : null}
      </div>

      {body && shown && view && state !== "forbidden" && state !== "error"
        ? <section className="lh-card" aria-labelledby="report-title">{body}</section>
        : body}

      <Sheet open={drill !== null} onClose={closeDrill} title={fill(copy.drill.title, { row: drill?.label ?? "" })}>
        {drill?.status === "loading" ? <LoadingState label={copy.drill.loading} rows={2} /> : null}
        {drill?.status === "error" ? (
          <div className={compact.stack}>
            <Notice tone="error">{copy.drill.loadError}</Notice>
            <div className="lh-actions"><Button variant="secondary" onClick={() => void open(drill.label, drill.figure)}>{copy.drill.retry}</Button></div>
          </div>
        ) : null}
        {drill?.status === "ready" ? (
          <div className={compact.stack}>
            <DataTable
              compact
              caption={fill(copy.drill.title, { row: drill.label })}
              captionHidden
              columns={[
                {
                  key: "what",
                  header: copy.drill.description,
                  primary: true,
                  cell: (entry: DrillEntry) => (
                    <span className={styles.entry}>
                      {entry.narrative}
                      {entry.documentHref ? <ButtonLink href={entry.documentHref} variant="quiet">{copy.drill.document}</ButtonLink> : null}
                    </span>
                  ),
                },
                { key: "date", header: copy.drill.date, hideLabelInCard: true, cell: (entry: DrillEntry) => formatDate(entry.date, locale) },
                { key: "amount", header: copy.drill.amount, align: "end", cell: (entry: DrillEntry) => formatMoney(entry.pence) },
              ]}
              rows={drill.entries}
              rowKey={(entry) => entry.id}
              empty={drillTotal}
              footer={drillTotal}
            />
          </div>
        ) : null}
      </Sheet>
    </div>
  );
}
