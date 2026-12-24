import { messages, type SupportedLocale } from "@/i18n/config";
import { buildReportView, type ReportData, type ReportView, type ViewRow } from "@/modules/reports/view";
import { formatMoney } from "@/ui/format";

export interface ReportSection { title: string | null; rows: ViewRow[] }

/** The report as the screen shows it: the shared view with its amounts written as in the rest of the app. The PDF and the CSV keep their own. */
export function screenView(data: ReportData, locale: SupportedLocale): ReportView {
  // Why a profit is short is a row with a link here, not a note.
  const view = buildReportView(data.kind === "profitAndLoss" ? { ...data, incomplete: null } : data, locale);
  const rows = view.rows.map((row) => ({ ...row, cells: row.cells.map((cell) => (cell.figure ? { ...cell, text: formatMoney(cell.figure.pence) } : cell)) }));
  if (data.kind !== "balanceSheet") return { ...view, rows };
  const { check } = data.report;
  const difference = check.balances ? check.comparativeBalances === false ? check.comparativeDifferencePence ?? 0 : null : check.differencePence;
  return difference === null ? { ...view, rows } : { ...view, rows, notes: [messages[locale].reports.balanceCheck.off.replace("{amount}", formatMoney(Math.abs(difference)))] };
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
