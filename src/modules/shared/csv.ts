const NEEDS_QUOTES = /[",\r\n]/;

function cell(value: string): string {
  return NEEDS_QUOTES.test(value) ? `"${value.replace(/"/g, '""')}"` : value;
}

/** RFC 4180 rows joined by CRLF, with a trailing CRLF. A cell that could run as a spreadsheet formula is prefixed with a quote. */
export function toCsv(rows: string[][]): string {
  return rows.map((row) => row.map((value) => cell(formulaSafe(value))).join(",")).join("\r\n") + (rows.length ? "\r\n" : "");
}

/** Guards against spreadsheet formula injection from text typed by an owner or read from a document. */
function formulaSafe(value: string): string {
  return /^[=+@\t\r]/.test(value) || (value.startsWith("-") && !/^-[\d.,]+$/.test(value)) ? `'${value}` : value;
}
