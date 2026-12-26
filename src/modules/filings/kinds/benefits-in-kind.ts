import { formatPence } from "../../accounting/money";
import type { Employee } from "../../payroll/repository";
import { monthDayIn } from "../../profile/dates";
import { ruleAt } from "../../rules";
import { decryptIdentifier, maskIdentifier } from "../../security/identifier-crypto";
import type { BuildContext, PackBuilder } from "../builder";
import { readFilingInput, yearContaining } from "../inputs";
import { dateText, moneyText } from "../layout";
import { type PackBlocker, FILING_ERROR_CODES, FilingError, type BuiltPack, type PackFigure } from "../types";
import { NOT_RECORDED } from "./common";
import { OFFICIAL_URLS } from "./official-urls";

/** The owner input key, stored on the financial year that contains 31 December of the calendar year. */
export const BENEFITS_IN_KIND_INPUT = "benefits_in_kind";

export const BENEFIT_KINDS = ["company_car", "private_medical", "accommodation", "loan", "other"] as const;
export type BenefitKind = (typeof BENEFIT_KINDS)[number];

const KIND_LABELS: Record<BenefitKind, string> = {
  company_car: "Company car",
  private_medical: "Private medical cover",
  accommodation: "Accommodation",
  loan: "Loan",
  other: "Other benefit",
};

/** The prompts of the checklist, one per kind of benefit, in the same order. */
const PROMPTS: Record<BenefitKind, string> = {
  company_car: "Was a company car, or a car allowance, provided?",
  private_medical: "Was private medical insurance or treatment provided?",
  accommodation: "Was accommodation provided?",
  loan: "Was a loan made to the employee?",
  other: "Was anything else provided besides pay?",
};

/** One benefit of one employee for the calendar year. The input is a list of these. */
export interface BenefitInKindEntry {
  employeeId: string;
  kind: BenefitKind;
  description?: string;
  valuePence: number;
}
export type BenefitsInKindInput = BenefitInKindEntry[];

const YEAR = /^\d{4}$/;
const NO_BENEFITS = "No benefits provided";

const isBenefitKind = (value: unknown): value is BenefitKind => typeof value === "string" && (BENEFIT_KINDS as readonly string[]).includes(value);
const validEntry = (entry: BenefitInKindEntry): boolean => typeof entry?.employeeId === "string" && isBenefitKind(entry.kind) && Number.isSafeInteger(entry.valuePence) && entry.valuePence >= 0;

/**
 * FIL-8: the yearly checklist of benefits in kind, one section per employee paid in the year, with the figures to type.
 * The benefits are an owner input (the payroll records hold none). No file is made: the specification has not been
 * obtained yet.
 */
export const benefitsInKindBuilder: PackBuilder = {
  async build(context: BuildContext): Promise<BuiltPack> {
    const { businessId, periodKey, deps } = context;
    if (!YEAR.test(periodKey)) throw new FilingError(FILING_ERROR_CODES.INVALID_REQUEST, { periodKey });
    const yearEnd = `${periodKey}-12-31`;
    const dueRule = await ruleAt("employer.benefits_in_kind_due", yearEnd);
    const dueDate = monthDayIn(Number(periodKey) + 1, dueRule.value);

    const blockers: PackBlocker[] = [];
    const warnings: string[] = [];

    // Everyone paid in a posted run of the calendar year, then anyone the owner listed a benefit for.
    const runs = (await deps.payroll.listPayRuns(businessId, { status: "posted" })).filter((run) => run.period.startsWith(`${periodKey}-`));
    const ids = new Set(runs.flatMap((run) => run.lines.map((line) => line.employeeId)));

    const year = await yearContaining(deps, businessId, yearEnd);
    const input = year ? await readFilingInput<BenefitsInKindInput>(deps, businessId, year.id, BENEFITS_IN_KIND_INPUT) : null;
    const entries = Array.isArray(input) ? input : [];
    for (const entry of entries) if (typeof entry?.employeeId === "string") ids.add(entry.employeeId);

    const employees: Employee[] = [];
    const unknown = new Set<string>();
    for (const id of ids) {
      const employee = await deps.payroll.getEmployee(businessId, id);
      if (employee) employees.push(employee);
      else unknown.add(id);
    }
    employees.sort((left, right) => left.fullName.localeCompare(right.fullName) || left.id.localeCompare(right.id));

    if (!year) blockers.push({ en: `No financial year covers 31 December ${periodKey}, so the benefits cannot be recorded yet.`, es: `Ningún año contable incluye el 31 de diciembre de ${periodKey}, así que todavía no se pueden anotar los beneficios en especie.` });
    else if (input === null && employees.length > 0) blockers.push({ en: "Benefits in kind have not been entered. Enter them, or confirm that none were provided.", es: "Faltan los beneficios en especie. Anótalos o confirma que no hubo ninguno." });
    if (!Array.isArray(input) && input !== null) blockers.push({ en: "The benefits in kind entered cannot be read. Enter them again.", es: "No se pueden leer los beneficios en especie. Anótalos otra vez." });
    const bad = entries.filter((entry) => !validEntry(entry)).length;
    if (bad > 0) blockers.push({ en: `${bad} ${bad === 1 ? "benefit has" : "benefits have"} a missing employee, an unknown kind or a value that is not a whole number of pence.`, es: `${bad === 1 ? "A un beneficio le falta" : `A ${bad} beneficios les falta`} el empleado, el tipo o un importe válido.` });
    const orphaned = entries.filter((entry) => validEntry(entry) && unknown.has(entry.employeeId)).length;
    if (orphaned > 0) blockers.push({ en: `${orphaned} ${orphaned === 1 ? "benefit refers" : "benefits refer"} to a person who is not an employee in the payroll. Correct or remove ${orphaned === 1 ? "it" : "them"}.`, es: `${orphaned === 1 ? "Un beneficio es" : `${orphaned} beneficios son`} de alguien que no está en las nóminas. ${orphaned === 1 ? "Corrígelo o quítalo" : "Corrígelos o quítalos"}.` });

    const plain = employees.length > 0 ? (await context.identifiers()).plain : false;
    const identifiers: BuiltPack["identifiers"] = employees.length === 0 ? "none" : plain ? "shown" : "masked";
    const printed = (stored: string | null): string => {
      if (stored === null) return NOT_RECORDED;
      const value = decryptIdentifier(stored);
      return plain ? value : maskIdentifier(value);
    };
    const stored = (encrypted: string | null): string => (encrypted === null ? NOT_RECORDED : maskIdentifier(decryptIdentifier(encrypted)));
    const withoutIdentifiers = employees.filter((employee) => employee.tinEncrypted === null || employee.socialSecurityNumberEncrypted === null).length;
    if (withoutIdentifiers > 0) warnings.push(`${withoutIdentifiers} ${withoutIdentifiers === 1 ? "employee has" : "employees have"} no Tax Identification Number or Social Security number recorded.`);

    const figures: PackFigure[] = [
      { key: "period", label: "Calendar year", kind: "text", value: periodKey },
      { key: "due_date", label: "Return due", kind: "text", value: dueDate },
      { key: "employees", label: "Employees on the checklist", kind: "number", value: employees.length },
    ];
    const blocks: BuiltPack["blocks"] = [];
    const csvRows: string[][] = [["Employee", "Tax Identification Number (TIN)", "Social Security number (SSN)", "Benefit", "Description", "Value"]];
    let overall = 0;
    const sections: BuiltPack["blocks"] = [];

    employees.forEach((employee, index) => {
      const own = entries.filter((entry) => validEntry(entry) && entry.employeeId === employee.id);
      const total = own.reduce((sum, entry) => sum + entry.valuePence, 0);
      overall += total;
      const n = index + 1;
      const tin = printed(employee.tinEncrypted);
      const ssn = printed(employee.socialSecurityNumberEncrypted);
      figures.push(
        { key: `employee_${n}_name`, label: `Employee ${n}: name`, kind: "text", value: employee.fullName },
        { key: `employee_${n}_tin`, label: `Employee ${n}: Tax Identification Number (TIN)`, kind: "text", value: stored(employee.tinEncrypted) },
        { key: `employee_${n}_ssn`, label: `Employee ${n}: Social Security number (SSN)`, kind: "text", value: stored(employee.socialSecurityNumberEncrypted) },
      );
      own.forEach((entry, position) => {
        const description = entry.description?.trim() ?? "";
        figures.push({ key: `employee_${n}_benefit_${position + 1}`, label: `Employee ${n}: ${KIND_LABELS[entry.kind]}${description ? ` (${description})` : ""}`, kind: "pence", value: entry.valuePence });
        csvRows.push([employee.fullName, tin, ssn, KIND_LABELS[entry.kind], description, formatPence(entry.valuePence)]);
      });
      if (own.length === 0) csvRows.push([employee.fullName, tin, ssn, NO_BENEFITS, "", ""]);
      figures.push({ key: `employee_${n}_total`, label: `Employee ${n}: total benefits`, kind: "pence", value: total });

      sections.push(
        { type: "heading", text: `${employee.fullName}`, level: 2 },
        { type: "keyValues", rows: [["Tax Identification Number (TIN)", tin], ["Social Security number (SSN)", ssn]] },
        own.length === 0
          ? { type: "paragraph", text: NO_BENEFITS }
          : { type: "table", columns: ["Benefit", "Description", "Value"], rows: own.map((entry) => [KIND_LABELS[entry.kind], entry.description?.trim() || "-", moneyText(entry.valuePence)]), alignRight: [2] },
        { type: "keyValues", rows: [["Total for this employee", moneyText(total)]] },
      );
    });
    figures.push({ key: "total_benefits", label: "Total benefits, all employees", kind: "pence", value: overall });

    blocks.push(
      { type: "heading", text: `Benefits in kind: ${periodKey}`, level: 1 },
      { type: "paragraph", text: "A checklist and the figures to type into the benefits in kind return. The figures come from what you entered; check them against your records." },
      { type: "paragraph", text: "No file is prepared for this return yet: a file can only be made once its specification has been obtained. Until then you type the figures in yourself." },
      { type: "keyValues", rows: [["Calendar year", periodKey], ["Return due", dateText(dueDate)], ["Employees on the checklist", String(employees.length)], ["Total benefits, all employees", moneyText(overall)], ["Official page", OFFICIAL_URLS.benefitsInKind]] },
      { type: "heading", text: "Kinds of benefit to consider", level: 2 },
      { type: "table", columns: ["Kind", "Question"], rows: BENEFIT_KINDS.map((kind) => [KIND_LABELS[kind], PROMPTS[kind]]) },
      { type: "heading", text: "Employees", level: 2 },
      ...(employees.length === 0 ? [{ type: "paragraph" as const, text: "No employee was paid in this calendar year." }] : sections),
    );
    csvRows.push(["Total", "", "", "", "", formatPence(overall)]);

    return {
      title: `Benefits in kind ${periodKey}`,
      figures,
      blocks,
      csvRows,
      ruleRows: [dueRule],
      evidenceIds: runs.map((run) => run.id),
      officialUrl: OFFICIAL_URLS.benefitsInKind,
      payByDate: null,
      payPence: null,
      financialYearId: null,
      warnings,
      blockers,
      identifiers,
    };
  },
};
