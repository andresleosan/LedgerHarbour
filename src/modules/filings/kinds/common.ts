import { maskIdentifier } from "../../security/identifier-crypto";
import type { IdentifierKind } from "../../profile/identifier-kinds";
import type { BuildContext } from "../builder";
import { FILING_ERROR_CODES, FilingError, type BuiltPack } from "../types";

/** Printed where an identifier the owner never recorded would go. */
export const NOT_RECORDED = "(not recorded)";

export interface IdentifierText {
  mode: BuiltPack["identifiers"];
  /** What the PDF and CSV print: in full for the owner level, masked otherwise. */
  printed(kind: IdentifierKind): string;
  /** What the stored figures hold: always masked, so a plain value never reaches the database or the API. */
  stored(kind: IdentifierKind): string;
  missing(kind: IdentifierKind): boolean;
}

/** SEC-3. The business identifiers of a sheet, read through the profile so that the read is audited and capability-checked. */
export async function readIdentifierText(context: BuildContext): Promise<IdentifierText> {
  const read = await context.identifiers();
  const value = (kind: IdentifierKind) => read.values[kind];
  return {
    mode: read.plain ? "shown" : "masked",
    printed: (kind) => value(kind) ?? NOT_RECORDED,
    stored: (kind) => (value(kind) === null ? NOT_RECORDED : read.plain ? maskIdentifier(value(kind)!) : value(kind)!),
    missing: (kind) => value(kind) === null,
  };
}

/** A calendar period key such as "2026-Q4", "2026-11" or "2026" as a date range; anything else is an invalid request. */
export function periodRange(periodKey: string): { from: string; to: string } {
  const invalid = () => new FilingError(FILING_ERROR_CODES.INVALID_REQUEST, { periodKey });
  const quarter = /^(\d{4})-Q([1-4])$/.exec(periodKey);
  if (quarter) {
    const year = Number(quarter[1]);
    const endMonth = Number(quarter[2]) * 3;
    return { from: `${year}-${String(endMonth - 2).padStart(2, "0")}-01`, to: monthEnd(year, endMonth) };
  }
  const month = /^(\d{4})-(0[1-9]|1[0-2])$/.exec(periodKey);
  if (month) return { from: `${month[1]}-${month[2]}-01`, to: monthEnd(Number(month[1]), Number(month[2])) };
  const year = /^(\d{4})$/.exec(periodKey);
  if (year) return { from: `${year[1]}-01-01`, to: `${year[1]}-12-31` };
  throw invalid();
}

export function monthEnd(year: number, month: number): string {
  return new Date(Date.UTC(year, month, 0)).toISOString().slice(0, 10);
}
