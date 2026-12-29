import { messages, type SupportedLocale } from "@/i18n/config";
import type { BalanceSheet } from "@/modules/reports/balance-sheet";
import type { ProfitAndLoss } from "@/modules/reports/profit-and-loss";
import type { Figure, FigureSet } from "@/modules/reports/types";
import { buildReportView, type ReportData, type ReportView, type ViewRow } from "@/modules/reports/view";
import { formatMoney, formatMonth } from "@/ui/format";

const fill = (text: string, values: Record<string, string>) => text.replace(/\{(\w+)\}/g, (match, key: string) => values[key] ?? match);

export interface ReportSection { title: string | null; rows: ViewRow[] }

const zero = (figure: Figure | undefined) => (figure?.pence ?? 0) === 0;
const isZero = (set: FigureSet) => zero(set.current) && zero(set.comparative) && (set.months ?? []).every(zero);

/** The profit and loss without its cost of sales when there is none: many businesses never have any. While the books are incomplete it stays: its zero may be what is missing. */
function withoutEmptyCosts(report: ProfitAndLoss): ProfitAndLoss {
  return { ...report, sections: report.sections.filter((section) => section.key !== "cost_of_sales" || !isZero(section) || section.lines.some((line) => !isZero(line) || line.accounts.some((account) => !isZero(account)))) };
}

/** Two or more months in a row with nothing in or out are one row, with the balance they ended with. */
function joinQuietMonths(rows: ViewRow[], text: string): ViewRow[] {
  const quiet = (row: ViewRow | undefined) => row?.kind === "line" && row.cells[0].figure?.pence === 0 && row.cells[1].figure?.pence === 0;
  const joined: ViewRow[] = [];
  for (let first = 0; first < rows.length; first += 1) {
    let last = first;
    if (quiet(rows[first])) while (quiet(rows[last + 1])) last += 1;
    if (last === first) { joined.push(rows[first]); continue; }
    joined.push({ kind: "line", label: fill(text, { from: rows[first].label, to: rows[last].label }), cells: [{ text: "" }, { text: "" }, rows[last].cells[2]] });
    first = last;
  }
  return joined;
}

/** True when a balance sheet holds money no category has taken yet. */
export function hasUnsorted(report: BalanceSheet): boolean {
  return report.sections.some((section) => section.lines.some((line) => line.accounts.some((account) => account.key === "suspense" && !(zero(account.current) && zero(account.comparative)))));
}

/** The report as the screen shows it: the shared view with its amounts written as in the rest of the app. The PDF and the CSV keep their own. */
export function screenView(data: ReportData, locale: SupportedLocale): ReportView {
  const copy = messages[locale].reports;
  // Why a profit is short is a row with a link here, not a note.
  const incomplete = data.kind === "profitAndLoss" && Boolean(data.incomplete);
  const view = buildReportView(data.kind === "profitAndLoss" ? { ...data, report: data.incomplete ? data.report : withoutEmptyCosts(data.report), incomplete: null } : data, locale);
  const rows = view.rows.map((row) => ({ ...row, cells: row.cells.map((cell) => (cell.figure ? { ...cell, text: formatMoney(cell.figure.pence) } : cell)) }));
  if (incomplete && rows.length > 0) rows[rows.length - 1] = { ...rows[rows.length - 1], label: messages[locale].experience.incomplete.result };
  if (data.kind === "cash") return { ...view, rows: joinQuietMonths(rows, copy.cash.quiet) };
  if (data.kind === "gst") return { ...view, rows, notes: rows.some((row) => row.cells.some((cell) => (cell.figure?.pence ?? 0) < 0)) ? view.notes : [] };
  if (data.kind !== "balanceSheet") return { ...view, rows };
  const { check } = data.report;
  const difference = check.balances ? check.comparativeBalances === false ? check.comparativeDifferencePence ?? 0 : null : check.differencePence;
  // With money still to sort, "it balances" would read as "it is finished".
  if (difference === null) return { ...view, rows, notes: hasUnsorted(data.report) ? [] : view.notes };
  return { ...view, rows, notes: [copy.balanceCheck.off.replace("{amount}", formatMoney(Math.abs(difference)))] };
}

/** What the report says, in one sentence above its tables. Nothing when the figure is zero or known to be short. */
export function answerOf(data: ReportData, locale: SupportedLocale, today: string): { text: string; detail?: string } | null {
  const copy = messages[locale].reports.answer;
  const say = (text: string, pence: number) => ({ text: fill(text, { amount: formatMoney(Math.abs(pence)) }) });
  switch (data.kind) {
    case "profitAndLoss": {
      const profit = data.report.netProfit.current.pence;
      if (data.incomplete || profit === 0) return null;
      const total = (key: string) => data.report.sections.find((section) => section.key === key)?.current.pence ?? 0;
      return { ...say(profit > 0 ? copy.made : copy.lost, profit), detail: fill(copy.madeOf, { income: formatMoney(total("income")), costs: formatMoney(total("cost_of_sales") + total("expenses")) }) };
    }
    case "balanceSheet": {
      const net = data.report.netAssets.current.pence;
      return net === 0 || hasUnsorted(data.report) ? null : say(net > 0 ? copy.owns : copy.owes, net);
    }
    case "cash": {
      const month = data.report.accounts.flatMap((account) => account.months.map((row) => row.month)).filter((row) => row <= today.slice(0, 7)).sort().at(-1);
      if (!month) return null;
      const pence = data.report.accounts.reduce((sum, account) => sum + (account.months.find((row) => row.month === month)?.closing.pence ?? 0), 0);
      if (pence === 0) return null;
      // An overdrawn balance keeps its minus: "in the bank" says nothing about the side.
      return { text: fill(month === today.slice(0, 7) ? copy.cashNow : copy.cashAt, { amount: formatMoney(pence), month: formatMonth(month, locale) }) };
    }
    case "owed": {
      const { total, buckets } = data.report.totals;
      // Below zero they were paid too much: nothing is owed, and the table says it.
      if (total.pence <= 0) return null;
      return { ...say(data.report.side === "suppliers" ? copy.suppliers : copy.customers, total.pence), ...(buckets.over_90.pence > 0 ? { detail: say(copy.old, buckets.over_90.pence).text } : {}) };
    }
    case "gst": {
      const owed = data.report.owed.pence;
      return owed === 0 ? null : say(owed > 0 ? copy.gstOwe : copy.gstBack, owed);
    }
  }
}

/**
 * A report view is a flat list of rows with "heading" rows in it. Each heading starts a section and becomes its
 * title; rows before the first heading form one untitled section. No section holds a heading row.
 */
export function splitSections(rows: ViewRow[]): ReportSection[] {
  const sections: ReportSection[] = [];
  for (const row of rows) {
    if (row.kind === "heading") {
      sections.push({ title: row.label, rows: [] });
      continue;
    }
    if (sections.length === 0) sections.push({ title: null, rows: [] });
    sections[sections.length - 1].rows.push(row);
  }
  return sections;
}
