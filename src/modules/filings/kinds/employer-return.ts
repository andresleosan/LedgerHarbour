import { parsePounds } from "../../accounting/money";
import { EMPLOYER_RETURN_FIELDS, employerReturnRows } from "../../payroll/employer-return";
import { PAYROLL_ERROR_CODES, PayrollError } from "../../payroll/repository";
import { addDays } from "../../profile/dates";
import { ruleAt } from "../../rules";
import { maskIdentifier } from "../../security/identifier-crypto";
import type { BuildContext, PackBuilder } from "../builder";
import { dateText, filedRecordBlocks, moneyText, officialBlocks } from "../layout";
import { type PackBlocker, FILING_ERROR_CODES, FilingError, type BuiltPack, type PackFigure } from "../types";
import { periodRange } from "./common";
import { OFFICIAL_URLS } from "./official-urls";

/** The fields of the form that carry a TIN, a Social Security number or a similar identifier: stored masked, whatever the actor may read. */
const IDENTIFIER_FIELDS = new Set<string>(["Tax Identification Number (TIN)", "Social Security number (SSN)", "Exempt identification number"]);

/** Shown where the app holds no value, so the owner knows to complete the field from their own records. */
const BLANK = "-";

const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;

const totalOf = (rows: Array<Record<string, string>>, field: (typeof EMPLOYER_RETURN_FIELDS)[number]): number =>
  rows.reduce((sum, row) => sum + (row[field] ? parsePounds(row[field]) : 0), 0);

/**
 * PAY-5 and FIL-7: the typed sheet of the monthly Combined Employer Return. A cover page, then one page per employee with
 * every field of the online form in its order. No file is made and nothing is sent: the owner types the values in.
 */
export const employerReturnBuilder: PackBuilder = {
  async build(context: BuildContext): Promise<BuiltPack> {
    const { businessId, periodKey, deps } = context;
    if (!MONTH.test(periodKey)) throw new FilingError(FILING_ERROR_CODES.INVALID_REQUEST, { periodKey });
    const period = periodRange(periodKey);
    const dueDays = await ruleAt("employer.return_due_days", period.to);
    const dueDate = addDays(period.to, Number(dueDays.value));

    const runs = await deps.payroll.listPayRuns(businessId, { period: periodKey, status: "posted" });
    const warnings: string[] = [];
    const blockers: PackBlocker[] = [];
    let rows: Array<Record<string, string>> = [];
    let identifiers: BuiltPack["identifiers"] = "none";

    if (runs.length === 0) {
      warnings.push("No pay run was posted for this month. This app does not prepare a nil return yet: the specification shows how a nil return is filed only later, so check the official page for what applies.");
    } else {
      const plain = (await context.identifiers()).plain;
      try {
        rows = await employerReturnRows(businessId, periodKey, { payroll: deps.payroll, maskIdentifiers: !plain });
        identifiers = plain ? "shown" : "masked";
      } catch (error) {
        if (!(error instanceof PayrollError) || error.code !== PAYROLL_ERROR_CODES.IDENTIFIERS_MISSING) throw error;
        const missing = Array.isArray(error.detail?.employeeIds) ? error.detail.employeeIds.length : 0;
        blockers.push({ en: `${missing} ${missing === 1 ? "employee has" : "employees have"} no Tax Identification Number or Social Security number recorded. Add them in payroll, then build the sheet again.`, es: `${missing === 1 ? "A un empleado le falta" : `A ${missing} empleados les falta`} el número fiscal (TIN) o el de la seguridad social. Añádelo en Nóminas y prepara la hoja otra vez.` });
      }
    }

    const totals = rows.length > 0 || runs.length === 0
      ? { gross: totalOf(rows, "Gross taxable pay this month"), tax: totalOf(rows, "Tax deducted"), employee: totalOf(rows, "Employee primary contributions"), employer: totalOf(rows, "Employer secondary contributions") }
      : null;
    const payPence = totals ? totals.tax + totals.employee + totals.employer : null;

    const cover: PackFigure[] = [
      { key: "period", label: "Month", kind: "text", value: periodKey },
      { key: "due_date", label: "Return due", kind: "text", value: dueDate },
      { key: "employees", label: "Employees on the return", kind: "number", value: totals ? rows.length : null },
      { key: "total_gross", label: "Total gross pay", kind: "pence", value: totals?.gross ?? null },
      { key: "total_tax", label: "Total tax deducted", kind: "pence", value: totals?.tax ?? null },
      { key: "total_employee_contributions", label: "Total employee contributions", kind: "pence", value: totals?.employee ?? null },
      { key: "total_employer_contributions", label: "Total employer contributions", kind: "pence", value: totals?.employer ?? null },
    ];
    // Everything a page prints is also a figure, so a change to any value makes a new version instead of reusing the old files.
    const perEmployee: PackFigure[] = rows.flatMap((row, index) => EMPLOYER_RETURN_FIELDS.map((field) => ({
      key: `employee_${index + 1}_${String(EMPLOYER_RETURN_FIELDS.indexOf(field) + 1).padStart(2, "0")}`,
      label: `Employee ${index + 1}: ${field}`,
      kind: "text" as const,
      value: IDENTIFIER_FIELDS.has(field) && row[field] ? maskIdentifier(row[field]) : row[field],
    })));

    const money = (pence: number | null) => (pence === null ? BLANK : moneyText(pence));

    const blocks: BuiltPack["blocks"] = [
      { type: "heading", text: `Combined Employer Return: ${periodKey}`, level: 1 },
      { type: "paragraph", text: "Type these values into the online return. They come from your pay runs; the return is yours to check and file." },
      { type: "keyValues", rows: [
        ["Month", periodKey],
        ["Return due", dateText(dueDate)],
        ["Employees on the return", totals ? String(rows.length) : BLANK],
        ["Total gross pay", money(totals?.gross ?? null)],
        ["Total tax deducted", money(totals?.tax ?? null)],
        ["Total employee contributions", money(totals?.employee ?? null)],
        ["Total employer contributions", money(totals?.employer ?? null)],
      ] },
      { type: "paragraph", text: "The tax and the contributions are paid with the return." },
      ...officialBlocks({ officialUrl: OFFICIAL_URLS.employerReturn, payByDate: payPence === null ? null : dueDate, payPence }),
      { type: "paragraph", text: `A dash on an employee page means the app holds no value for that field; complete it from your own records on the form.` },
      ...filedRecordBlocks(),
    ];
    rows.forEach((row, index) => {
      blocks.push(
        { type: "pageBreak" },
        { type: "heading", text: `Employee ${index + 1} of ${rows.length}`, level: 2 },
        { type: "keyValues", rows: EMPLOYER_RETURN_FIELDS.map((field): [string, string] => [field, row[field] === "" ? BLANK : row[field]]) },
      );
    });

    return {
      title: `Combined Employer Return ${periodKey}`,
      figures: [...cover, ...perEmployee],
      blocks,
      csvRows: [[...EMPLOYER_RETURN_FIELDS], ...rows.map((row) => EMPLOYER_RETURN_FIELDS.map((field) => row[field]))],
      ruleRows: [dueDays],
      evidenceIds: runs.map((run) => run.id),
      officialUrl: OFFICIAL_URLS.employerReturn,
      payByDate: payPence === null ? null : dueDate,
      payPence,
      financialYearId: null,
      warnings,
      blockers,
      identifiers,
    };
  },
};
