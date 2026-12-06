import { formatPence } from "../accounting/money";
import { renderPdf, type PdfBlock } from "../pdf/render";
import { toCsv } from "../shared/csv";
import type { ReportView } from "./view";

/**
 * A text value that a spreadsheet could run as a formula gets a leading quote. This is stricter than `toCsv`,
 * which lets `-` followed by a digit through because it cannot tell a text from an amount; here every text is known.
 */
const FORMULA_START = /^[=+\-@\t\r]/;
export const csvText = (value: string): string => (FORMULA_START.test(value) ? `'${value}` : value);

/** CSV of a report: the same rows as the screen, amounts as plain pounds so a spreadsheet can add them. */
export function reportToCsv(view: ReportView): string {
  const rows: string[][] = [[csvText(view.title)], [csvText(view.subtitle)], ["", ...view.columns.map(csvText)]];
  for (const row of view.rows) {
    rows.push([csvText(row.label), ...row.cells.map((cell) => (cell.figure ? formatPence(cell.figure.pence) : csvText(cell.text)))]);
  }
  for (const note of view.notes) rows.push([csvText(note)]);
  return toCsv(rows);
}

const PDF_VALUE_COLUMNS = 3;

/**
 * PDF of a report, drawn from the same rows as the screen. The page is portrait with equal columns, so a
 * report with many columns (months, age bands) is printed as several tables that repeat the label column.
 */
export async function reportToPdf(view: ReportView, generatedLine: string): Promise<Uint8Array> {
  const tables: PdfBlock[] = [];
  for (let first = 0; first < Math.max(view.columns.length, 1); first += PDF_VALUE_COLUMNS) {
    const columns = view.columns.slice(first, first + PDF_VALUE_COLUMNS);
    tables.push({
      type: "table",
      columns: ["", ...columns],
      rows: view.rows.map((row) => [row.kind === "account" ? `  ${row.label}` : row.label, ...columns.map((_, index) => row.cells[first + index]?.text ?? "")]),
      alignRight: columns.map((_, index) => index + 1),
    });
  }
  return renderPdf({
    title: view.title,
    blocks: [
      { type: "paragraph", text: view.subtitle },
      ...tables,
      ...view.notes.map((text): PdfBlock => ({ type: "paragraph", text })),
      { type: "paragraph", text: generatedLine },
    ],
  });
}
