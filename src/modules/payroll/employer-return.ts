import { formatPence } from "../accounting/money";
import { decryptIdentifier, maskIdentifier } from "../security/identifier-crypto";
import type { BusinessId } from "../tenancy/types";
import { percentLabel } from "./format";
import { PAYROLL_ERROR_CODES, PayrollError, payrollRepositoryOf, type Employee, type PayLine, type PayrollRepository } from "./repository";

const EMPLOYMENT_TYPES: Record<Employee["employmentType"], string> = {
  employed: "Employed",
  subcontractor: "Sub-contractor",
  exempt_subcontractor: "Exempt sub-contractor",
};
const CONTRACT_TYPES: Record<Employee["contractType"], string> = { full_time: "Full time", part_time: "Part time", zero_hours: "Zero hours" };

/**
 * The fields of the online Combined Employer Return, in the order the form asks for them
 * (gov.je "Completing the Combined Employer Return"). Fields the app does not record
 * (superannuation, business reference, staff-limit exemption) are empty, never guessed.
 */
export const EMPLOYER_RETURN_FIELDS = [
  "Name",
  "Tax Identification Number (TIN)",
  "Social Security number (SSN)",
  "Employment or contract start date",
  "Employment or contract finish date",
  "Employment type",
  "Exempt identification number",
  "Gross taxable pay this month",
  "Superannuation this month",
  "Effective rate %",
  "Tax deducted",
  "More than one rate used in the month",
  "Class 1 or Class 2 contributions",
  "Registration card",
  "Social Security pay this month",
  "Employee primary contributions",
  "Employer secondary contributions",
  "Business (undertaking) reference",
  "Exempt from the staff limit",
  "Licensed permission used",
  "Contract type",
  "Weekly contracted hours",
] as const;

export interface EmployerReturnDependencies {
  payroll?: PayrollRepository;
  /** Show identifiers masked (all but the last three characters) instead of in full. */
  maskIdentifiers?: boolean;
}

function sum(lines: PayLine[], pick: (line: PayLine) => number): number {
  return lines.reduce((total, line) => total + pick(line), 0);
}

/**
 * One row per employee paid in `month` ("YYYY-MM") by a posted run, with the fields of the online form.
 * An employee with no TIN or no Social Security number blocks the return (`IDENTIFIERS_MISSING`, ids only).
 * Nothing is returned for a month with no posted run; the caller decides what a nil return needs.
 */
export async function employerReturnRows(businessId: BusinessId, month: string, dependencies: EmployerReturnDependencies = {}): Promise<Array<Record<string, string>>> {
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) throw new PayrollError(PAYROLL_ERROR_CODES.INVALID_PAYROLL_REQUEST);
  const payroll = dependencies.payroll ?? payrollRepositoryOf((await import("../persistence/repository-factory")).getPersistenceContext());
  const runs = (await payroll.listPayRuns(businessId, { period: month, status: "posted" }));
  const linesByEmployee = new Map<string, PayLine[]>();
  for (const line of runs.flatMap((run) => run.lines)) linesByEmployee.set(line.employeeId, [...(linesByEmployee.get(line.employeeId) ?? []), line]);

  const staff: Array<{ employee: Employee; lines: PayLine[] }> = [];
  for (const [employeeId, lines] of linesByEmployee) {
    const employee = await payroll.getEmployee(businessId, employeeId);
    if (employee) staff.push({ employee, lines });
  }
  staff.sort((left, right) => left.employee.fullName.localeCompare(right.employee.fullName) || left.employee.id.localeCompare(right.employee.id));

  const missing = staff.filter(({ employee }) => employee.tinEncrypted === null || employee.socialSecurityNumberEncrypted === null).map(({ employee }) => employee.id);
  if (missing.length > 0) throw new PayrollError(PAYROLL_ERROR_CODES.IDENTIFIERS_MISSING, { employeeIds: missing });

  const show = (stored: string | null): string => {
    if (stored === null) return "";
    const plain = decryptIdentifier(stored);
    return dependencies.maskIdentifiers ? maskIdentifier(plain) : plain;
  };

  return staff.map(({ employee, lines }) => {
    const imported = runs.some((run) => run.source === "imported" && run.lines.some((line) => lines.includes(line)));
    const gross = sum(lines, (line) => line.grossPence);
    const itis = sum(lines, (line) => line.itisPence);
    const class2 = lines.every((line) => line.contributionClass === "class_2");
    // The rate each line was taxed at, not the employee's current notice; imported lines state none.
    const rates = [...new Set(lines.map((line) => line.itisRate))];
    const rate = rates.length > 0 && rates.every((value) => value !== null) ? percentLabel(rates[rates.length - 1]!) : "";
    return {
      "Name": employee.fullName,
      "Tax Identification Number (TIN)": show(employee.tinEncrypted),
      "Social Security number (SSN)": show(employee.socialSecurityNumberEncrypted),
      "Employment or contract start date": employee.startDate ?? "",
      "Employment or contract finish date": employee.endDate ?? "",
      "Employment type": EMPLOYMENT_TYPES[employee.employmentType],
      "Exempt identification number": show(employee.exemptIdEncrypted),
      "Gross taxable pay this month": formatPence(gross),
      "Superannuation this month": "",
      "Effective rate %": rate,
      "Tax deducted": formatPence(itis),
      "More than one rate used in the month": rates.length > 1 ? "Yes" : "No",
      "Class 1 or Class 2 contributions": class2 ? "Class 2" : "Class 1",
      "Registration card": employee.registrationCard ?? "",
      // An imported summary carries no contribution earnings: the figure is left for the owner to read from the other payroll.
      "Social Security pay this month": imported ? "" : formatPence(sum(lines, (line) => line.socialSecurityPayPence)),
      "Employee primary contributions": formatPence(sum(lines, (line) => line.primaryPence)),
      "Employer secondary contributions": formatPence(sum(lines, (line) => line.secondaryPence)),
      "Business (undertaking) reference": "",
      "Exempt from the staff limit": "",
      "Licensed permission used": employee.usesLicensedPermission ? "Yes" : "No",
      "Contract type": CONTRACT_TYPES[employee.contractType],
      "Weekly contracted hours": employee.weeklyHours ?? "",
    };
  });
}
