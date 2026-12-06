import { parsePounds } from "../accounting/money";
import { PAYROLL_ERROR_CODES, PayrollError } from "./repository";

export const SUMMARY_MAX_BYTES = 256 * 1024;
export const SUMMARY_MAX_ROWS = 500;

export interface SummaryRow {
  /** An employee id or an exact full name. */
  employee: string;
  grossPence: number;
  itisPence: number;
  primaryPence: number;
  secondaryPence: number;
  netPence: number;
}

const COLUMNS = ["employee", "gross", "itis", "primary", "secondary", "net"] as const;

function splitRecords(text: string): string[][] {
  const records: string[][] = [];
  let record: string[] = [];
  let field = "";
  let quoted = false;
  for (let index = 0; index < text.length; index += 1) {
    const char = text[index];
    if (quoted) {
      if (char === '"' && text[index + 1] === '"') {
        field += '"';
        index += 1;
      } else if (char === '"') quoted = false;
      else field += char;
    } else if (char === '"') quoted = true;
    else if (char === ",") {
      record.push(field);
      field = "";
    } else if (char === "\n" || char === "\r") {
      if (char === "\r" && text[index + 1] === "\n") index += 1;
      record.push(field);
      field = "";
      if (record.some((value) => value.trim() !== "")) records.push(record);
      record = [];
    } else field += char;
  }
  record.push(field);
  if (record.some((value) => value.trim() !== "")) records.push(record);
  return records;
}

function amount(value: string, row: number): number {
  try {
    return parsePounds(value.trim().replace(/^£/, "").replace(/,/g, ""));
  } catch {
    throw new PayrollError(PAYROLL_ERROR_CODES.IMPORT_INVALID, { row });
  }
}

/**
 * Reads a monthly payroll summary: one row per employee with `employee, gross, itis, primary, secondary, net`
 * in pounds. It only reads: the figures are the other payroll's and nothing is calculated here.
 * A row whose net pay is not gross less ITIS less the primary contribution would not balance and is refused.
 */
export function parseSummaryCsv(text: string): SummaryRow[] {
  if (Buffer.byteLength(text, "utf8") > SUMMARY_MAX_BYTES) throw new PayrollError(PAYROLL_ERROR_CODES.IMPORT_INVALID);
  const [header, ...records] = splitRecords(text.replace(/^﻿/, ""));
  if (!header || records.length === 0 || records.length > SUMMARY_MAX_ROWS) throw new PayrollError(PAYROLL_ERROR_CODES.IMPORT_INVALID);
  const names = header.map((name) => name.trim().toLowerCase());
  const index = COLUMNS.map((column) => names.indexOf(column));
  if (index.some((position) => position < 0)) throw new PayrollError(PAYROLL_ERROR_CODES.IMPORT_INVALID, { row: 1 });
  const seen = new Set<string>();
  return records.map((record, offset) => {
    const row = offset + 2;
    const cell = (column: (typeof COLUMNS)[number]) => record[index[COLUMNS.indexOf(column)]] ?? "";
    const employee = cell("employee").trim();
    if (!employee || seen.has(employee)) throw new PayrollError(PAYROLL_ERROR_CODES.IMPORT_INVALID, { row });
    seen.add(employee);
    const parsed: SummaryRow = {
      employee,
      grossPence: amount(cell("gross"), row),
      itisPence: amount(cell("itis"), row),
      primaryPence: amount(cell("primary"), row),
      secondaryPence: amount(cell("secondary"), row),
      netPence: amount(cell("net"), row),
    };
    const amounts = [parsed.grossPence, parsed.itisPence, parsed.primaryPence, parsed.secondaryPence, parsed.netPence];
    if (amounts.some((value) => value < 0) || parsed.grossPence - parsed.itisPence - parsed.primaryPence !== parsed.netPence) {
      throw new PayrollError(PAYROLL_ERROR_CODES.IMPORT_INVALID, { row });
    }
    return parsed;
  });
}
