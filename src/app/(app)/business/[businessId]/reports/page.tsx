"use client";

import { use, useEffect, useMemo, useRef, useState } from "react";
import type { ReactNode } from "react";

import { messages } from "@/i18n/config";
import { withLocale } from "@/i18n/locale";
import type { FinancialYear } from "@/modules/accounting/money-repository";
import { IncompleteRow } from "@/modules/experience/ui/IncompleteRow";
import type { ReportData, ViewCell, ViewRow } from "@/modules/reports/view";
import { formatDateRange } from "@/ui/format";
import { Badge, Button, ButtonLink, DataTable, EmptyState, ErrorState, Field, LoadingState, Notice, PageHeader, Select, TextInput } from "@/ui/primitives";
import type { Column } from "@/ui/primitives";
import { RowChevron } from "@/ui/RowChevron";
import { useUrlLocale } from "@/ui/useUrlLocale";

import compact from "../calendar/compact.module.css";

import styles from "./reports.module.css";
import { useEntries } from "./EntriesSheet";
import { answerOf, hasUnsorted, screenView, splitSections } from "./sections";
import { readReportState, REPORT_NAMES, usesAt, usesComparative, usesMonthly, usesRange, usesYear, writeReportState, type ReportName } from "./url-state";
import { useBooksGap } from "./useBooksGap";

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
  const { open, sheet } = useEntries(businessId, locale);
  const latest = useRef({ yearId, from, to });
  latest.current = { yearId, from, to };

  useEffect(() => {
    let current = true;
    setYearsState("loading");
    void (async () => {
      try {
        const response = await fetch(`/api/businesses/${businessId}/financial-years`);
        // Read to the end even when it is late: an answer nobody reads keeps its connection taken.
        if (!current) { await response.arrayBuffer(); return; }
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
        // Read to the end even when it is late: an answer nobody reads keeps its connection taken.
        if (!current) { await response.arrayBuffer(); return; }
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

  const answer = useMemo(() => (shown ? answerOf(shown.data, locale, today()) : null), [shown, locale]);
  const unsorted = shown?.data.kind === "balanceSheet" && hasUnsorted(shown.data.report) ? shown.data.report : null;
  // A payment without a category has its GST left out too: this report does not say so itself, and the answer waits until it is known.
  const gst = shown?.data.kind === "gst" ? shown.data.report : null;
  const booksGap = useBooksGap(businessId, unsorted ? { from: unsorted.yearStart, to: unsorted.at } : gst ? gst.range : null);
  const profitGap = shown?.data.kind === "profitAndLoss" ? shown.data.incomplete ?? null : null;
  const incomplete = profitGap !== null || unsorted !== null || (gst !== null && booksGap.gap !== null);
  const answerKnown = gst === null || booksGap.status === "ready";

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
    if (!single && figure.pence === 0 && row.kind !== "total") return <span className={styles.zero}>{cell.text}</span>;
    const label = single ? fill(copy.figure.one, { row: row.label, amount: cell.text }) : fill(copy.figure.many, { row: row.label, column, amount: cell.text });
    return (
      <span className={styles.figure}>
        <Button variant="quiet" aria-label={label} onClick={() => open(row.label, figure.drill)}>{cell.text}{single ? <RowChevron /> : null}</Button>
      </span>
    );
  };

  const reportBody = (current: NonNullable<typeof view>, data: ReportData): ReactNode => {
    const single = current.columns.length === 1;
    // The result of books with something missing is not a result yet: it does not stand out as one.
    const soFar = profitGap ? current.rows.at(-1) : undefined;
    const rowClass = (row: ViewRow) => (row === soFar ? styles.rowSoFar : row.kind === "total" ? styles.rowTotal : row.kind === "account" ? styles.rowAccount : undefined);
    const columns: Column<Line>[] = [
      {
        key: "label",
        header: current.title,
        primary: true,
        cell: ({ row }) => <span className={rowClass(row)}>{row.label}</span>,
      },
      ...current.columns.map((column, columnIndex): Column<Line> => ({
        key: `c${columnIndex}`,
        header: column,
        align: "end",
        hideLabelInCard: single,
        hideOnPhone: ({ row }) => {
          const cell = row.cells[columnIndex];
          if (single) return false;
          if (!cell || cell.text === "") return true;
          // The last column always says something: a name with nothing beside it reads as a fault. Totals keep their zeros while they fit in a line.
          return cell.figure?.pence === 0 && columnIndex < current.columns.length - 1 && (row.kind !== "total" || current.columns.length > 3);
        },
        cell: ({ row }) => {
          const cell = row.cells[columnIndex];
          if (!cell) return null;
          return <span className={row.kind === "total" ? rowClass(row) : undefined}>{figureCell(row, cell, column, single)}</span>;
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
        {data.kind === "owed" ? (
          <div className="lh-actions">
            {data.report.side === "suppliers"
              ? <ButtonLink variant="secondary" href={`${withLocale(`/business/${businessId}/invoices`, "", locale)}&status=unpaid`}>{copy.seeBills}</ButtonLink>
              : <ButtonLink variant="secondary" href={withLocale(`/business/${businessId}/sales`, "", locale)}>{copy.seeSales}</ButtonLink>}
          </div>
        ) : null}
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
              <h2 className={compact.title} id="report-title">{view.title}{incomplete ? <> <Badge tone="warning">{messages[locale].experience.dashboard.incomplete}</Badge></> : null}</h2>
              <p className={compact.muted}>{view.subtitle}</p>
            </div>
            {view.rows.length === 0 ? null : (
              <div className={styles.downloads}>
                <ButtonLink href={href("pdf")} variant="secondary" aria-label={copy.controls.downloadPdf} download>PDF</ButtonLink>
                <ButtonLink href={href("csv")} variant="secondary" aria-label={copy.controls.downloadCsv} download>CSV</ButtonLink>
              </div>
            )}
          </div>
          {incomplete ? (
            <div className={compact.tight}>
              {booksGap.status === "loading" ? null : <IncompleteRow gap={profitGap ?? booksGap.gap} businessId={businessId} locale={locale} />}
              <p className={compact.muted}>{copy.fileIncomplete}</p>
            </div>
          ) : answer && answerKnown ? (
            <div>
              <p className={styles.answer} data-testid="report-answer">{answer.text}</p>
              {answer.detail ? <p className={compact.muted}>{answer.detail}</p> : null}
            </div>
          ) : null}
          {view.rows.length === 0 ? <EmptyState title={copy.emptyTitle} body={copy.empty} /> : reportBody(view, shown.data)}
        </div>
      );
    } else body = <LoadingState label={copy.loading} />;
  }

  return (
    <div className="lh-page">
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
        ? <section className={view.columns.length === 1 ? "lh-card lh-measure" : "lh-card"} aria-labelledby="report-title">{body}</section>
        : body}

      {sheet}
    </div>
  );
}
