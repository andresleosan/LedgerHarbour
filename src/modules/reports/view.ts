import { messages, type SupportedLocale } from "../../i18n/config";
import { accountName } from "../../ui/labels/account-name";
import type { ProfitGap } from "../ledger/profit-gap";
import type { AgedBalances } from "./aged-balances";
import type { BalanceSheet, BalanceSheetFigures } from "./balance-sheet";
import type { CashByMonth } from "./cash-by-month";
import type { GstAccount } from "./gst-account";
import type { ProfitAndLoss } from "./profit-and-loss";
import { AGE_BUCKETS, type Figure, type FigureSet } from "./types";

type Copy = (typeof messages)["en"]["reports"];

/** One number on a report, as text for the screen and the PDF; `figure` is what the number opens. */
export interface ViewCell {
  text: string;
  figure?: Figure;
}

export interface ViewRow {
  kind: "heading" | "line" | "account" | "total";
  label: string;
  cells: ViewCell[];
}

/** A report as rows and columns. The screen, the PDF and the CSV all read this one structure. */
export interface ReportView {
  title: string;
  subtitle: string;
  /** Column headings after the label column. */
  columns: string[];
  rows: ViewRow[];
  notes: string[];
}

export type ReportData =
  | { kind: "profitAndLoss"; report: ProfitAndLoss; /** Why the profit is known to be short, when it is. */ incomplete?: ProfitGap | null }
  | { kind: "balanceSheet"; report: BalanceSheet }
  | { kind: "cash"; report: CashByMonth }
  | { kind: "owed"; report: AgedBalances }
  | { kind: "gst"; report: GstAccount };

const INTL: Record<SupportedLocale, string> = { en: "en-GB", es: "es-ES" };

export function formatMoney(pence: number, locale: SupportedLocale): string {
  return new Intl.NumberFormat(INTL[locale], { style: "currency", currency: "GBP", currencyDisplay: "narrowSymbol" }).format(pence / 100);
}

export function formatDate(date: string, locale: SupportedLocale): string {
  return new Intl.DateTimeFormat(INTL[locale], { dateStyle: "medium", timeZone: "UTC" }).format(new Date(`${date}T00:00:00Z`));
}

function formatMonth(month: string, locale: SupportedLocale): string {
  return new Intl.DateTimeFormat(INTL[locale], { month: "short", year: "numeric", timeZone: "UTC" }).format(new Date(`${month}-01T00:00:00Z`));
}

const fill = (text: string, values: Record<string, string>) => text.replace(/\{(\w+)\}/g, (match, key: string) => values[key] ?? match);

function lineLabel(key: string, copy: Copy, fallback?: string): string {
  const labels = copy.lines as Record<string, string>;
  return labels[key] ?? fallback ?? key.split(".").pop()!.replace(/_/g, " ");
}

export function buildReportView(data: ReportData, locale: SupportedLocale): ReportView {
  const copy = messages[locale].reports;
  const money = (figure: Figure | undefined): ViewCell => ({ text: figure ? formatMoney(figure.pence, locale) : "", figure });
  const empty = (count: number): ViewCell[] => Array.from({ length: count }, () => ({ text: "" }));
  const range = (from: string, to: string) => fill(copy.periods.range, { from: formatDate(from, locale), to: formatDate(to, locale) });

  switch (data.kind) {
    case "profitAndLoss": {
      const { report } = data;
      const columns = [
        ...(report.months ? report.months.map((month) => formatMonth(month, locale)) : []),
        report.months ? copy.periods.total : range(report.range.from, report.range.to),
        ...(report.comparativeRange ? [fill(copy.periods.lastYear, { from: formatDate(report.comparativeRange.from, locale), to: formatDate(report.comparativeRange.to, locale) })] : []),
      ];
      const cells = (set: FigureSet) => [...(set.months ?? []).map(money), money(set.current), ...(set.comparative ? [money(set.comparative)] : [])];
      const rows: ViewRow[] = [];
      for (const section of report.sections) {
        rows.push({ kind: "heading", label: copy.sections[section.key], cells: empty(columns.length) });
        for (const line of section.lines) {
          rows.push({ kind: "line", label: lineLabel(line.key, copy), cells: cells(line) });
          if (line.accounts.length > 1) for (const account of line.accounts) rows.push({ kind: "account", label: accountName(account, locale), cells: cells(account) });
        }
        rows.push({ kind: "total", label: copy.totals[section.key], cells: cells(section) });
        if (section.key === "cost_of_sales") rows.push({ kind: "total", label: copy.totals.grossProfit, cells: cells(report.grossProfit) });
      }
      // Home says "loss" when it is one: so does the report, unless this year and the last one disagree. A month keeps its own sign.
      const signs = [report.netProfit.current, ...(report.netProfit.comparative ? [report.netProfit.comparative] : [])].map((figure) => Math.sign(figure.pence)).filter((sign) => sign !== 0);
      const net = signs.every((sign) => sign > 0) ? copy.totals.netProfit : signs.every((sign) => sign < 0) ? copy.totals.netLoss : copy.totals.netResult;
      rows.push({ kind: "total", label: net, cells: cells(report.netProfit) });
      return { title: copy.titles.profitAndLoss, subtitle: range(report.range.from, report.range.to), columns, rows, notes: data.incomplete ? [locale === "es" ? data.incomplete.es : data.incomplete.detail] : [] };
    }

    case "balanceSheet": {
      const { report } = data;
      const columns = [fill(copy.periods.at, { date: formatDate(report.at, locale) }), ...(report.comparativeAt ? [fill(copy.periods.lastYearAt, { date: formatDate(report.comparativeAt, locale) })] : [])];
      const cells = (figures: BalanceSheetFigures) => [money(figures.current), ...(figures.comparative ? [money(figures.comparative)] : [])];
      const rows: ViewRow[] = [];
      for (const section of report.sections) {
        rows.push({ kind: "heading", label: copy.sections[section.key], cells: empty(columns.length) });
        for (const line of section.lines) {
          rows.push({ kind: "line", label: lineLabel(line.key, copy), cells: cells(line) });
          if (line.accounts.length > 1) for (const account of line.accounts) rows.push({ kind: "account", label: accountName(account, locale), cells: cells(account) });
        }
        rows.push({ kind: "total", label: copy.totals[section.key], cells: cells(section) });
        if (section.key === "liabilities") rows.push({ kind: "total", label: copy.totals.netAssets, cells: cells(report.netAssets) });
      }
      const off = !report.check.balances || report.check.comparativeBalances === false;
      const difference = report.check.balances ? report.check.comparativeDifferencePence ?? 0 : report.check.differencePence;
      return {
        title: copy.titles.balanceSheet,
        subtitle: fill(copy.periods.at, { date: formatDate(report.at, locale) }),
        columns,
        rows,
        notes: [off ? fill(copy.balanceCheck.off, { amount: formatMoney(Math.abs(difference), locale) }) : copy.balanceCheck.balances],
      };
    }

    case "cash": {
      const { report } = data;
      const rows: ViewRow[] = [];
      for (const account of report.accounts) {
        rows.push({ kind: "heading", label: accountName(account, locale), cells: empty(3) });
        rows.push({ kind: "line", label: copy.cash.opening, cells: [{ text: "" }, { text: "" }, money(account.opening)] });
        for (const month of account.months) rows.push({ kind: "line", label: formatMonth(month.month, locale), cells: [money(month.moneyIn), money(month.moneyOut), money(month.closing)] });
      }
      return { title: copy.titles.cash, subtitle: range(report.from, report.to), columns: [copy.cash.moneyIn, copy.cash.moneyOut, copy.cash.closing], rows, notes: [] };
    }

    case "owed": {
      const { report } = data;
      const cells = (row: { buckets: AgedBalances["totals"]["buckets"]; unallocated: Figure; total: Figure }) => [...AGE_BUCKETS.map((bucket) => money(row.buckets[bucket])), money(row.unallocated), money(row.total)];
      const rows: ViewRow[] = report.contacts.map((contact) => ({ kind: "line", label: contact.name ?? copy.owed.noContact, cells: cells(contact) }));
      rows.push({ kind: "total", label: copy.owed.totalRow, cells: cells(report.totals) });
      return {
        title: report.side === "suppliers" ? copy.titles.owedToSuppliers : copy.titles.owedByCustomers,
        subtitle: fill(copy.periods.at, { date: formatDate(report.at, locale) }),
        columns: [...AGE_BUCKETS.map((bucket) => copy.owed[bucket]), copy.owed.unallocated, copy.owed.total],
        rows,
        notes: [],
      };
    }

    case "gst": {
      const { report } = data;
      const rows: ViewRow[] = [
        { kind: "line", label: copy.gst.opening, cells: [money(report.opening)] },
        { kind: "line", label: copy.gst.charged, cells: [money(report.charged)] },
        { kind: "line", label: copy.gst.reclaimed, cells: [money(report.reclaimed)] },
        { kind: "line", label: copy.gst.paid, cells: [money(report.paid)] },
        { kind: "line", label: copy.gst.adjustments, cells: [money(report.adjustments)] },
        { kind: "total", label: copy.gst.owed, cells: [money(report.owed)] },
      ];
      return { title: copy.titles.gst, subtitle: range(report.range.from, report.range.to), columns: [range(report.range.from, report.range.to)], rows, notes: [copy.gst.owedNote] };
    }
  }
}
