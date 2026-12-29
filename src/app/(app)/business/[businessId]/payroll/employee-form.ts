import type { WageLine } from "@/modules/payroll/wage-payments";
import { messages, type SupportedLocale } from "@/i18n/config";
import type { PayRun } from "@/modules/payroll/repository";
import type { EmployeeView } from "@/modules/payroll/service";
import { dueText, type DueText } from "@/ui/due-text";
import { formatDate } from "@/ui/format";
import { cleanMagnitude } from "@/ui/primitives/amount-text";

/** What the employee form holds while the person types: every field is text, so nothing is lost on the way. */
export interface EmployeeFormState {
  fullName: string;
  tin: string;
  socialSecurityNumber: string;
  payBasis: "salary" | "hourly";
  amount: string;
  itisRatePercent: string;
  itisNoticeDate: string;
  paymentMethod: EmployeeView["paymentMethod"];
  contractType: EmployeeView["contractType"];
  isDirector: boolean;
  shareholdingPercent: string;
  isActive: boolean;
}

export function emptyEmployeeForm(): EmployeeFormState {
  return {
    fullName: "", tin: "", socialSecurityNumber: "", payBasis: "salary", amount: "", itisRatePercent: "", itisNoticeDate: "",
    paymentMethod: "bank_transfer", contractType: "full_time", isDirector: false, shareholdingPercent: "0", isActive: true,
  };
}

/** The edit form starts from the stored record. The number fields start empty: the page never holds a number it was not asked to show. */
export function formFromEmployee(employee: EmployeeView): EmployeeFormState {
  return {
    fullName: employee.fullName,
    tin: "",
    socialSecurityNumber: "",
    payBasis: employee.payBasis,
    amount: (employee.payBasis === "salary" ? employee.monthlySalary : employee.hourlyRate) ?? "",
    itisRatePercent: employee.itisRatePercent ?? "",
    itisNoticeDate: employee.itisNoticeDate ?? "",
    paymentMethod: employee.paymentMethod,
    contractType: employee.contractType,
    isDirector: employee.isDirector,
    shareholdingPercent: employee.shareholdingPercent,
    isActive: employee.isActive,
  };
}

/** "37,5" and "37.5" are the same number of hours; so are the percentages. */
export const decimalPoint = (text: string) => text.replace(",", ".");

const AMOUNT = /^\d{1,9}(\.\d{1,2})?$/;
const PERCENT = /^\d{1,3}(\.\d{1,2})?$/;
const HOURS = /^\d{1,4}(\.\d{1,2})?$/;
const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;

export type EmployeeFieldKey = "fullName" | "amount" | "rate" | "noticeDate" | "shareholding";
export interface EmployeeValidationCopy { name: string; amount: string; ratePair: string; rate: string; share: string }

/** The first problem of each field, as the sentence to show under it. An empty object means the form can be sent. */
export function validateEmployeeForm(form: EmployeeFormState, copy: EmployeeValidationCopy): Partial<Record<EmployeeFieldKey, string>> {
  const errors: Partial<Record<EmployeeFieldKey, string>> = {};
  if (!form.fullName.trim()) errors.fullName = copy.name;
  if (!AMOUNT.test(cleanMagnitude(form.amount).magnitude)) errors.amount = copy.amount;

  const rate = form.itisRatePercent.trim();
  const noticeDate = form.itisNoticeDate.trim();
  if (rate && (!PERCENT.test(rate) || Number(rate) > 100)) errors.rate = copy.rate;
  else if (!rate && noticeDate) errors.rate = copy.ratePair;
  if (rate && !noticeDate) errors.noticeDate = copy.ratePair;

  const share = form.shareholdingPercent.trim();
  if (form.isDirector && share && (!PERCENT.test(share) || Number(share) > 100)) errors.shareholding = copy.share;
  return errors;
}

/**
 * The request body of the add and the edit form.
 * Add: the typed fields, nothing else. Edit: because the server replaces the whole record,
 * the fields this form does not edit are sent back as they were stored. A number is sent only when it was typed:
 * an omitted key keeps the stored number, so there is never an empty string or a null here.
 */
export function employeeBody(form: EmployeeFormState, existing: EmployeeView | null): Record<string, unknown> {
  const amount = cleanMagnitude(form.amount).magnitude;
  const tin = form.tin.trim();
  const socialSecurityNumber = form.socialSecurityNumber.trim();
  const body: Record<string, unknown> = {
    fullName: form.fullName.trim(),
    ...(tin ? { tin } : {}),
    ...(socialSecurityNumber ? { socialSecurityNumber } : {}),
    payBasis: form.payBasis,
    ...(form.payBasis === "salary" ? { monthlySalary: amount } : { hourlyRate: amount }),
    itisRatePercent: form.itisRatePercent.trim() || null,
    itisNoticeDate: form.itisNoticeDate.trim() || null,
    isDirector: form.isDirector,
    shareholdingPercent: form.shareholdingPercent.trim() || "0",
    paymentMethod: form.paymentMethod,
    contractType: form.contractType,
  };
  if (existing) {
    Object.assign(body, {
      employmentType: existing.employmentType,
      weeklyHours: existing.weeklyHours,
      registrationCard: existing.registrationCard ?? null,
      housingStatus: existing.housingStatus ?? null,
      usesLicensedPermission: existing.usesLicensedPermission,
      startDate: existing.startDate,
      endDate: existing.endDate,
      isActive: form.isActive,
    });
  }
  return body;
}

// ---------------------------------------------------------------- the new pay run form

export interface RunFormState { period: string; runDate: string; included: Record<string, boolean>; hours: Record<string, string> }
export interface RunValidationCopy { none: string; hours: string; month: string; date: string }
export interface RunFormErrors { none?: string; period?: string; runDate?: string; hours?: Record<string, string> }

/** The month the next run is for: the one after the newest run that still counts, or this month when there is none. `due` is false when it has not begun. */
export function monthToDo(runs: Array<Pick<PayRun, "period" | "status">>, today: string): { period: string; due: boolean } {
  const current = today.slice(0, 7);
  const newest = runs.filter((run) => run.status !== "void").map((run) => run.period).sort().at(-1);
  if (!newest) return { period: current, due: true };
  const [year, month] = newest.split("-").map(Number);
  const period = month === 12 ? `${year + 1}-01` : `${year}-${String(month + 1).padStart(2, "0")}`;
  return { period, due: period <= current };
}

/** The runs in their order, each month's cancelled ones below the ones that count. */
export const cancelledLast = <Run extends Pick<PayRun, "period" | "status">>(runs: readonly Run[]): Run[] =>
  [...runs].sort((left, right) => right.period.localeCompare(left.period) || Number(left.status === "void") - Number(right.status === "void"));

export function validateRunForm(form: RunFormState, employees: EmployeeView[], copy: RunValidationCopy): RunFormErrors {
  const errors: RunFormErrors = {};
  if (!MONTH.test(form.period)) errors.period = copy.month;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(form.runDate)) errors.runDate = copy.date;
  const paid = employees.filter((employee) => employee.isActive && form.included[employee.id]);
  if (paid.length === 0) errors.none = copy.none;
  const hours: Record<string, string> = {};
  for (const employee of paid) if (employee.payBasis === "hourly" && !HOURS.test((form.hours[employee.id] ?? "").trim())) hours[employee.id] = copy.hours;
  if (Object.keys(hours).length > 0) errors.hours = hours;
  return errors;
}

/** The `lines` of the calculate request: an hourly employee carries the hours as typed, as before. */
export function runLines(form: RunFormState, employees: EmployeeView[]): Array<{ employeeId: string; hours?: string }> {
  return employees
    .filter((employee) => employee.isActive && form.included[employee.id])
    .map((employee) => ({ employeeId: employee.id, ...(employee.payBasis === "hourly" ? { hours: (form.hours[employee.id] ?? "").trim() } : {}) }));
}

// ---------------------------------------------------------------- errors

export interface PayrollErrorCopy { locked: string; importRow: string; import: string; ruleMissing: string; network: string; save: string; paid?: string }

/** The sentence for an error code of the payroll API. `NETWORK` stands for a request that never got an answer. */
export function payrollErrorText(code: string | undefined, detail: { row?: number } | undefined, copy: PayrollErrorCopy): string {
  if (code === "PERIOD_LOCKED") return copy.locked;
  if (code === "IMPORT_INVALID") return typeof detail?.row === "number" ? copy.importRow.replace("{row}", String(detail.row)) : copy.import;
  if (code === "PAY_RUN_HAS_PAYMENTS" && copy.paid) return copy.paid;
  if (code === "RULE_MISSING") return copy.ruleMissing;
  if (code === "NETWORK") return copy.network;
  return copy.save;
}

// ---------------------------------------------------------------- numbers missing, and the return

export function missingNumbers(employee: Pick<EmployeeView, "tin" | "socialSecurityNumber">): "both" | "tin" | "ssn" | null {
  if (employee.tin === null && employee.socialSecurityNumber === null) return "both";
  if (employee.tin === null) return "tin";
  if (employee.socialSecurityNumber === null) return "ssn";
  return null;
}

/** The same rule the server applies to the return: someone paid by a posted run of the month who has no TIN or no social security number. */
export function blockedEmployees(
  employees: EmployeeView[],
  runs: Array<Pick<PayRun, "period" | "status"> & { lines: Array<{ employeeId: string }> }>,
  month: string,
): EmployeeView[] {
  return employees.filter((employee) => !employee.identifiersComplete && runs.some((run) => run.status === "posted" && run.period === month && run.lines.some((line) => line.employeeId === employee.id)));
}

/** When the employer return of a month is due, and when it was sent and its two payments made. */
export interface ReturnDates { dueDate: string; filedOn: string | null; paidOn: string | null }

/** When what is left of a month is due; null when nothing is left. What was due before the business came in is not called overdue. */
export function returnDue(dates: ReturnDates | null | undefined, today: string, joinedOn: string | null, locale: SupportedLocale): DueText | null {
  if (!dates || (dates.filedOn && dates.paidOn)) return null;
  if (joinedOn !== null && dates.dueDate < joinedOn && dates.dueDate < today) return { text: messages[locale].experience.inbox.wasDue.replace("{date}", formatDate(dates.dueDate, locale)), late: false };
  return dueText(dates.dueDate, today, locale);
}

/** Months are written small in Spanish; a sentence starts with a capital. */
export const capital = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

export const isMonth = (text: string) => MONTH.test(text);

// ---------------------------------------------------------------- shared by the sections

export type PayrollCopy = (typeof messages)["en"]["payroll"];

/** What a request to the payroll API gave back: the body when it worked, the error fields when it did not. */
export type ApiResult =
  | { ok: true; status: number; json: unknown }
  | { ok: false; status: number; code: string | undefined; row?: number; employeeIds?: string[]; /** With ALREADY_SAVED: what an earlier try saved. */ saved?: unknown; /** With WAGES_ALREADY_PAID: the payments that may be this run's. */ lines?: WageLine[] };
export type Send = (method: "GET" | "POST" | "PATCH", path: string, body?: unknown) => Promise<ApiResult>;
export type Failure = Extract<ApiResult, { ok: false }>;

export function errorCopyOf(copy: PayrollCopy): PayrollErrorCopy {
  return { locked: copy.lockedError, importRow: copy.errors.importRow, import: copy.errors.import, ruleMissing: copy.errors.ruleMissing, network: copy.errors.network, save: copy.saveError, paid: copy.errors.paid };
}
