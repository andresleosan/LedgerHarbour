import { endOfMonth, monthDayIn, parts } from "../../profile/dates";
import { ruleAt } from "../../rules";
import { decryptIdentifier, maskIdentifier } from "../../security/identifier-crypto";
import type { BuildContext, PackBuilder } from "../builder";
import { readFilingInput, yearContaining } from "../inputs";
import { dateText, filedRecordBlocks } from "../layout";
import { type PackBlocker, FILING_ERROR_CODES, FilingError, type BuiltPack, type PackFigure } from "../types";
import { NOT_RECORDED, readIdentifierText } from "./common";
import { OFFICIAL_URLS } from "./official-urls";

/** The owner input key, stored on the financial year that contains the position date. */
export const MANPOWER_OWNERS_INPUT = "manpower_owners";

/** One owner of a business with no employees. `socialSecurityNumber` is the ciphertext of `encryptIdentifier()`. */
export interface ManpowerOwner {
  name: string;
  socialSecurityNumber: string;
  residentialStatus: string;
  over25Hours: boolean;
}
export type ManpowerOwnersInput = ManpowerOwner[];

const KEY = /^(\d{4})-([12])$/;
const UNREADABLE = "(unreadable)";

/** The Social Security number of an owner as stored: plain text, or null when it cannot be read. Never echoed. */
function readSsn(stored: unknown): string | null {
  if (typeof stored !== "string" || stored === "") return null;
  try {
    return decryptIdentifier(stored);
  } catch {
    return null;
  }
}

/**
 * FIL-9: the reminder sheet of the manpower return of a business with no employees, due on the dates of the rule row
 * (key "YYYY-1" or "YYYY-2", the same keys as the obligation periods). The position is the last day of the month before the
 * due month. No file is made: the owner types the answers into the return.
 */
export const manpowerReturnBuilder: PackBuilder = {
  async build(context: BuildContext): Promise<BuiltPack> {
    const { businessId, periodKey, deps } = context;
    const key = KEY.exec(periodKey);
    if (!key) throw new FilingError(FILING_ERROR_CODES.INVALID_REQUEST, { periodKey });
    const calendarYear = Number(key[1]);
    const rule = await ruleAt("manpower.no_employees_return_dates", `${calendarYear}-01-01`);
    const monthDay = rule.value.split(";").map((part) => part.trim())[Number(key[2]) - 1];
    if (!monthDay) throw new FilingError(FILING_ERROR_CODES.INVALID_REQUEST, { periodKey });
    const dueDate = monthDayIn(calendarYear, monthDay);
    const due = parts(dueDate);
    const position = due.month === 1 ? endOfMonth(due.year - 1, 12) : endOfMonth(due.year, due.month - 1);

    const blockers: PackBlocker[] = [];
    const profile = await deps.gst.profiles.profileAt(businessId, position);
    if (profile.employer) blockers.push({ en: "This return is for a business with no employees", es: "Esta declaración es para negocios sin empleados." });

    const ids = await readIdentifierText(context);
    if (ids.missing("employerReference")) blockers.push({ en: "The business reference is not recorded yet; add it to your business details.", es: "Falta la referencia del negocio: añádela en los datos del negocio." });

    const year = await yearContaining(deps, businessId, position);
    const input = year ? await readFilingInput<ManpowerOwnersInput>(deps, businessId, year.id, MANPOWER_OWNERS_INPUT) : null;
    const owners = Array.isArray(input) ? input : [];
    if (!year) blockers.push({ en: `No financial year covers ${position}, so the owners cannot be recorded yet.`, es: `Ningún año contable incluye el ${position}, así que todavía no se pueden anotar los dueños.` });
    else if (input === null) blockers.push({ en: "The owners have not been entered. Enter each owner's details.", es: "Faltan los dueños. Anota los datos de cada uno." });
    else if (!Array.isArray(input)) blockers.push({ en: "The owners entered cannot be read. Enter them again.", es: "No se pueden leer los dueños. Anótalos otra vez." });
    else if (owners.length === 0) blockers.push({ en: "No owner is listed. Enter each owner's details.", es: "No hay ningún dueño. Anota los datos de cada uno." });

    const figures: PackFigure[] = [
      { key: "position_date", label: "Position at", kind: "text", value: position },
      { key: "due_date", label: "Return due", kind: "text", value: dueDate },
      { key: "business_reference", label: "Business reference", kind: "text", value: ids.stored("employerReference") },
      { key: "owners", label: "Owners listed", kind: "number", value: owners.length },
    ];
    const csvRows: string[][] = [["Owner", "Name", "Social Security number (SSN)", "Residential status", "Works over 25 hours a week"]];
    const sections: BuiltPack["blocks"] = [];
    let incomplete = 0;
    let unreadable = 0;

    owners.forEach((owner, index) => {
      const n = index + 1;
      const name = typeof owner?.name === "string" ? owner.name.trim() : "";
      const status = typeof owner?.residentialStatus === "string" ? owner.residentialStatus.trim() : "";
      const over = typeof owner?.over25Hours === "boolean" ? owner.over25Hours : null;
      const ssn = readSsn(owner?.socialSecurityNumber);
      if (!name || !status || over === null) incomplete += 1;
      if (ssn === null) unreadable += 1;
      const printedSsn = ssn === null ? (owner?.socialSecurityNumber ? UNREADABLE : NOT_RECORDED) : ids.mode === "shown" ? ssn : maskIdentifier(ssn);
      const storedSsn = ssn === null ? printedSsn : maskIdentifier(ssn);
      const overText = over === null ? "-" : over ? "Yes" : "No";
      figures.push(
        { key: `owner_${n}_name`, label: `Owner ${n}: name`, kind: "text", value: name },
        { key: `owner_${n}_ssn`, label: `Owner ${n}: Social Security number (SSN)`, kind: "text", value: storedSsn },
        { key: `owner_${n}_residential_status`, label: `Owner ${n}: residential status`, kind: "text", value: status },
        { key: `owner_${n}_over_25_hours`, label: `Owner ${n}: works over 25 hours a week`, kind: "text", value: overText },
      );
      csvRows.push([String(n), name, printedSsn, status, overText]);
      sections.push(
        { type: "heading", text: `Owner ${n}`, level: 2 },
        { type: "keyValues", rows: [["Name", name || "-"], ["Social Security number (SSN)", printedSsn], ["Residential status", status || "-"], ["Works over 25 hours a week", overText]] },
      );
    });
    if (incomplete > 0) blockers.push({ en: `${incomplete} ${incomplete === 1 ? "owner has" : "owners have"} no name, residential status or answer on the 25 hours.`, es: `${incomplete === 1 ? "A un dueño le falta" : `A ${incomplete} dueños les falta`} el nombre, la situación de residencia o la respuesta sobre las 25 horas.` });
    if (unreadable > 0) blockers.push({ en: `${unreadable} ${unreadable === 1 ? "owner has" : "owners have"} no readable Social Security number. Enter it again.`, es: `No se puede leer el número de la seguridad social de ${unreadable === 1 ? "un dueño" : `${unreadable} dueños`}. Anótalo otra vez.` });

    return {
      title: `Manpower return, position at ${position}`,
      figures,
      blocks: [
        { type: "heading", text: `Manpower return for a business with no employees: position at ${dateText(position)}`, level: 1 },
        { type: "paragraph", text: "A reminder of what the return asks for. The answers come from what you entered; check them against your records and file the return yourself." },
        { type: "keyValues", rows: [["Position at", dateText(position)], ["Return due", dateText(dueDate)], ["Business reference", ids.printed("employerReference")], ["Owners listed", String(owners.length)]] },
        { type: "heading", text: "Owners", level: 2 },
        ...(sections.length > 0 ? sections : [{ type: "paragraph" as const, text: "No owner has been entered yet." }]),
        ...filedRecordBlocks(),
      ],
      csvRows,
      ruleRows: [rule],
      evidenceIds: [],
      officialUrl: OFFICIAL_URLS.manpowerReturn,
      payByDate: null,
      payPence: null,
      financialYearId: null,
      warnings: [],
      blockers,
      identifiers: ids.mode,
    };
  },
};
