import { createHash, randomUUID } from "node:crypto";

import { z } from "zod";

import { formatPence, parsePounds } from "../accounting/money";
import { assertPeriodOpen, type LedgerStore } from "../ledger/contract";
import type { Capability } from "../permissions/capabilities";
import type { AllocationReader } from "../registry/contract";
import { AuthorizationError, can, requireCapability } from "../permissions/authorize";
import { renderPdf, type PdfBlock } from "../pdf/render";
import { decryptIdentifier, encryptIdentifier, maskIdentifier } from "../security/identifier-crypto";
import { CLIENT_KEY_PATTERN, MAX_PREVIOUS_KEYS, refuseSavedBefore } from "../shared/client-key";
import { BusinessLifecycleError, requireOperationalMembership } from "../tenancy/business-lifecycle-service";
import { defaultOnboardingRepository, resolveOnboardingActor, type OnboardingActor, type OnboardingRepository } from "../tenancy/business-service";
import type { BusinessId, Membership, UserId } from "../tenancy/types";
import { calculatePay, fractionFromRatio, ratioFromFraction, type CalcEmployee } from "./calculation";
import { percentLabel } from "./format";
import { employerReturnRows } from "./employer-return";
import { buildPayRunPosting } from "./posting";
import {
  PAYROLL_ERROR_CODES,
  PayrollError,
  type Employee,
  type PayLine,
  type PayRun,
  type PayrollRepository,
} from "./repository";
import { parseSummaryCsv } from "./summary-import";
import type { WagePayments } from "./wage-payments";

export interface PayrollDependencies {
  tenancyRepository?: OnboardingRepository;
  payroll?: PayrollRepository;
  ledger?: LedgerStore;
  /** The bank's side, to find wages it already paid; the runtime one, or none when the other stores are given without it. */
  wages?: WagePayments;
  /** What the bank lines paid; without it a posted run is cancelled unchecked, so the routes always give it. */
  allocations?: AllocationReader;
  /** Today as an ISO date; the clock when absent. */
  today?: () => string;
  newId?: () => string;
}

interface Context {
  businessId: BusinessId;
  actorId: UserId;
  membership: Membership;
  tenancy: OnboardingRepository;
  payroll: PayrollRepository;
  allocations: AllocationReader | null;
  ledger: LedgerStore;
  wages: WagePayments | null;
  today: () => string;
  newId: () => string;
}

async function persistenceDefaults() {
  const { getPersistenceContext } = await import("../persistence/repository-factory");
  return getPersistenceContext();
}

export async function resolvePayrollRepository(dependencies: PayrollDependencies = {}): Promise<PayrollRepository> {
  return dependencies.payroll ?? (await persistenceDefaults()).payrollRepository;
}

async function authorize(businessId: unknown, actor: OnboardingActor, dependencies: PayrollDependencies, capability: Capability): Promise<Context> {
  const persistence = dependencies.tenancyRepository && dependencies.payroll && dependencies.ledger ? null : await persistenceDefaults();
  const tenancy = dependencies.tenancyRepository ?? persistence?.tenancyRepository ?? defaultOnboardingRepository;
  const actorId = await resolveOnboardingActor(tenancy, actor);
  if (typeof businessId !== "string" || !businessId.trim()) throw new PayrollError(PAYROLL_ERROR_CODES.BUSINESS_ACCESS_DENIED);
  let membership: Membership;
  try {
    membership = await requireOperationalMembership(tenancy, actorId, businessId as BusinessId);
    requireCapability(membership, capability);
  } catch (error) {
    if (error instanceof AuthorizationError && error.code === "CAPABILITY_REQUIRED") throw new PayrollError(PAYROLL_ERROR_CODES.INSUFFICIENT_CAPABILITY);
    if (error instanceof AuthorizationError || error instanceof BusinessLifecycleError) throw new PayrollError(PAYROLL_ERROR_CODES.BUSINESS_ACCESS_DENIED);
    throw error;
  }
  return {
    businessId: businessId as BusinessId,
    actorId,
    membership,
    tenancy,
    payroll: dependencies.payroll ?? persistence!.payrollRepository,
    ledger: dependencies.ledger ?? persistence!.ledgerStore,
    wages: dependencies.wages ?? (persistence && (await import("../bank/wage-payments")).wagePayments(persistence)),
    allocations: dependencies.allocations ?? persistence?.allocationReader ?? null,
    today: dependencies.today ?? (() => new Date().toISOString().slice(0, 10)),
    newId: dependencies.newId ?? randomUUID,
  };
}

/** The audit trail never carries an identifier, a name or an amount of pay: ids and counts only. */
async function audit(context: Context, type: string, entityId: string, metadata: Record<string, unknown> = {}): Promise<void> {
  await context.tenancy.transaction((transaction) => transaction.appendAuditEvent({ businessId: context.businessId, actorId: context.actorId, type, entityId, metadata }));
}

const invalid = () => new PayrollError(PAYROLL_ERROR_CODES.INVALID_PAYROLL_REQUEST);

/** What puts a run in the books or takes it out reads it, and what paid it, in the bank's turn: nobody matches a payment meanwhile. */
const inTurn = <T>(context: Context, operation: () => Promise<T>): Promise<T> => context.wages ? context.wages.settling(context.businessId, operation) : operation();

/**
 * Runs `create`. With a client key, a request that lost a race to an earlier one with the same key (the repository refuses the
 * second row) gets the record that request stored, and `created` is false so the caller adds nothing more.
 */
async function keyedCreate<T>(key: string | null, find: () => Promise<T | null>, create: () => Promise<T>): Promise<{ record: T; created: boolean }> {
  try {
    return { record: await create(), created: true };
  } catch (error) {
    if (key && error instanceof PayrollError && error.code === PAYROLL_ERROR_CODES.PAYROLL_REPOSITORY_CONFLICT) {
      const stored = await find();
      if (stored) return { record: stored, created: false };
    }
    throw error;
  }
}

// ---------------------------------------------------------------- employees

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine((value) => !Number.isNaN(Date.parse(`${value}T00:00:00Z`)) && new Date(`${value}T00:00:00Z`).toISOString().startsWith(value));
const clientKeyText = z.string().regex(CLIENT_KEY_PATTERN);
const poundsText = z.string().regex(/^\d{1,9}(\.\d{1,2})?$/);

export const employeeInputSchema = z.object({
  fullName: z.string().trim().min(1).max(200),
  /** `undefined` keeps the stored value; `null` clears it. */
  tin: z.string().trim().min(1).max(40).nullable().optional(),
  socialSecurityNumber: z.string().trim().min(1).max(40).nullable().optional(),
  exemptIdNumber: z.string().trim().min(1).max(40).nullable().optional(),
  payBasis: z.enum(["salary", "hourly"]),
  monthlySalary: poundsText.nullable().optional(),
  hourlyRate: poundsText.nullable().optional(),
  paymentMethod: z.enum(["bank_transfer", "cash", "cheque"]).default("bank_transfer"),
  /** The effective ITIS rate as a percentage such as "22" or "22.5"; null when there is no rate notice. */
  itisRatePercent: z.string().regex(/^\d{1,3}(\.\d{1,2})?$/).nullable().optional(),
  itisNoticeDate: isoDate.nullable().optional(),
  employmentType: z.enum(["employed", "subcontractor", "exempt_subcontractor"]).default("employed"),
  contractType: z.enum(["full_time", "part_time", "zero_hours"]).default("full_time"),
  weeklyHours: z.string().regex(/^\d{1,3}(\.\d{1,2})?$/).nullable().optional(),
  registrationCard: z.string().trim().max(40).nullable().optional(),
  housingStatus: z.string().trim().max(60).nullable().optional(),
  usesLicensedPermission: z.boolean().default(false),
  isDirector: z.boolean().default(false),
  shareholdingPercent: z.string().regex(/^\d{1,3}(\.\d{1,2})?$/).default("0"),
  startDate: isoDate.nullable().optional(),
  endDate: isoDate.nullable().optional(),
  isActive: z.boolean().default(true),
  /** Makes a create safe to repeat: the same key again returns the employee already made. Ignored when an employee is updated. */
  clientKey: clientKeyText.optional(),
  /** Tries whose answer was lost: one that did get through is told (`ALREADY_SAVED`) instead of adding the person twice. */
  previousKeys: z.array(clientKeyText).max(MAX_PREVIOUS_KEYS).optional(),
}).strict();
export type EmployeeInput = z.input<typeof employeeInputSchema>;

/** An employee as the screens see them: identifiers are masked, never the stored ciphertext. */
export interface EmployeeView {
  id: string;
  fullName: string;
  tin: string | null;
  socialSecurityNumber: string | null;
  payBasis: Employee["payBasis"];
  monthlySalary: string | null;
  hourlyRate: string | null;
  paymentMethod: Employee["paymentMethod"];
  itisRatePercent: string | null;
  itisNoticeDate: string | null;
  employmentType: Employee["employmentType"];
  contractType: Employee["contractType"];
  weeklyHours: string | null;
  registrationCard: string | null;
  housingStatus: string | null;
  usesLicensedPermission: boolean;
  isDirector: boolean;
  shareholdingPercent: string;
  startDate: string | null;
  endDate: string | null;
  isActive: boolean;
  identifiersComplete: boolean;
}

function percentFromFraction(fraction: string | null): string | null {
  return fraction === null ? null : percentLabel(fraction);
}

function fractionFromPercent(percent: string): string {
  const [whole, decimals = ""] = percent.split(".");
  const basis = Number(whole) * 100 + Number(decimals.padEnd(2, "0"));
  if (basis > 10000) throw invalid();
  return `${Math.floor(basis / 10000)}.${String(basis % 10000).padStart(4, "0")}`;
}

function maskedOrNull(stored: string | null): string | null {
  return stored === null ? null : maskIdentifier(decryptIdentifier(stored));
}

export function toEmployeeView(employee: Employee): EmployeeView {
  return {
    id: employee.id,
    fullName: employee.fullName,
    tin: maskedOrNull(employee.tinEncrypted),
    socialSecurityNumber: maskedOrNull(employee.socialSecurityNumberEncrypted),
    payBasis: employee.payBasis,
    monthlySalary: employee.monthlySalaryPence === null ? null : formatPence(employee.monthlySalaryPence),
    hourlyRate: employee.hourlyRatePence === null ? null : formatPence(employee.hourlyRatePence),
    paymentMethod: employee.paymentMethod,
    itisRatePercent: percentFromFraction(employee.itisRate),
    itisNoticeDate: employee.itisNoticeDate,
    employmentType: employee.employmentType,
    contractType: employee.contractType,
    weeklyHours: employee.weeklyHours,
    registrationCard: employee.registrationCard,
    housingStatus: employee.housingStatus,
    usesLicensedPermission: employee.usesLicensedPermission,
    isDirector: employee.isDirector,
    shareholdingPercent: employee.shareholdingPercent,
    startDate: employee.startDate,
    endDate: employee.endDate,
    isActive: employee.isActive,
    identifiersComplete: employee.tinEncrypted !== null && employee.socialSecurityNumberEncrypted !== null,
  };
}

export async function listEmployees(businessId: BusinessId, actor: OnboardingActor, dependencies: PayrollDependencies = {}): Promise<EmployeeView[]> {
  const context = await authorize(businessId, actor, dependencies, "manage_payroll");
  return (await context.payroll.listEmployees(context.businessId)).map(toEmployeeView);
}

function applyIdentifier(current: string | null, next: string | null | undefined): string | null {
  if (next === undefined) return current;
  return next === null ? null : encryptIdentifier(next);
}

export async function saveEmployee(businessId: BusinessId, employeeId: string | null, input: unknown, actor: OnboardingActor, dependencies: PayrollDependencies = {}): Promise<EmployeeView> {
  const context = await authorize(businessId, actor, dependencies, "manage_payroll");
  const parsed = employeeInputSchema.safeParse(input);
  if (!parsed.success) throw invalid();
  const data = parsed.data;
  if (data.payBasis === "salary" && !data.monthlySalary) throw invalid();
  if (data.payBasis === "hourly" && !data.hourlyRate) throw invalid();
  if (Number(data.shareholdingPercent) > 100) throw invalid();
  if (data.startDate && data.endDate && data.endDate < data.startDate) throw invalid();
  if ((data.itisRatePercent == null) !== (data.itisNoticeDate == null)) throw invalid();
  const existing = employeeId ? await context.payroll.getEmployee(context.businessId, employeeId) : null;
  if (employeeId && !existing) throw new PayrollError(PAYROLL_ERROR_CODES.EMPLOYEE_NOT_FOUND);
  const clientKey = existing ? null : data.clientKey ?? null;
  const repeated = clientKey ? await context.payroll.findEmployeeByClientKey(context.businessId, clientKey) : null;
  if (repeated) return toEmployeeView(repeated);
  if (!existing) await refuseSavedBefore(data.previousKeys, async (key) => { const saved = await context.payroll.findEmployeeByClientKey(context.businessId, key); return saved && toEmployeeView(saved); });
  const now = new Date().toISOString();
  const { record: saved, created } = await keyedCreate(clientKey, () => context.payroll.findEmployeeByClientKey(context.businessId, clientKey!), () => context.payroll.saveEmployee({
    id: existing?.id ?? context.newId(),
    businessId: context.businessId,
    fullName: data.fullName,
    tinEncrypted: applyIdentifier(existing?.tinEncrypted ?? null, data.tin),
    socialSecurityNumberEncrypted: applyIdentifier(existing?.socialSecurityNumberEncrypted ?? null, data.socialSecurityNumber),
    exemptIdEncrypted: applyIdentifier(existing?.exemptIdEncrypted ?? null, data.exemptIdNumber),
    payBasis: data.payBasis,
    monthlySalaryPence: data.monthlySalary ? parsePounds(data.monthlySalary) : null,
    hourlyRatePence: data.hourlyRate ? parsePounds(data.hourlyRate) : null,
    paymentMethod: data.paymentMethod,
    itisRate: data.itisRatePercent == null ? null : fractionFromPercent(data.itisRatePercent),
    itisNoticeDate: data.itisNoticeDate ?? null,
    employmentType: data.employmentType,
    contractType: data.contractType,
    weeklyHours: data.weeklyHours == null ? null : Number(data.weeklyHours).toFixed(2),
    registrationCard: data.registrationCard ?? null,
    housingStatus: data.housingStatus ?? null,
    usesLicensedPermission: data.usesLicensedPermission,
    isDirector: data.isDirector,
    shareholdingPercent: Number(data.shareholdingPercent).toFixed(2),
    startDate: data.startDate ?? null,
    endDate: data.endDate ?? null,
    isActive: data.isActive,
    clientKey: existing?.clientKey ?? clientKey,
    createdAt: existing?.createdAt ?? now,
    updatedAt: now,
  }));
  if (!created) return toEmployeeView(saved);
  await audit(context, existing ? "payroll_employee_updated" : "payroll_employee_created", saved.id);
  return toEmployeeView(saved);
}

/** The plain identifiers of one employee, for the people allowed to read them; every reveal is audited. */
export async function revealEmployeeIdentifiers(businessId: BusinessId, employeeId: string, actor: OnboardingActor, dependencies: PayrollDependencies = {}): Promise<{ tin: string | null; socialSecurityNumber: string | null }> {
  const context = await authorize(businessId, actor, dependencies, "read_payroll_identifiers");
  const employee = await context.payroll.getEmployee(context.businessId, employeeId);
  if (!employee) throw new PayrollError(PAYROLL_ERROR_CODES.EMPLOYEE_NOT_FOUND);
  await audit(context, "payroll_identifiers_revealed", employee.id);
  return {
    tin: employee.tinEncrypted === null ? null : decryptIdentifier(employee.tinEncrypted),
    socialSecurityNumber: employee.socialSecurityNumberEncrypted === null ? null : decryptIdentifier(employee.socialSecurityNumberEncrypted),
  };
}

// ---------------------------------------------------------------- pay runs

export interface PayRunLineInput {
  employeeId: string;
  /** Hours worked, for an hourly employee, such as "160" or "37.5". */
  hours?: string;
  /** Overrides the salary or the hours times the rate: a bonus, a part month. */
  grossPence?: number;
}

const payRunInputSchema = z.object({
  payRunId: z.string().min(1).max(100).optional(),
  /** Makes a create safe to repeat: the same key again returns the run already made. Not needed with a `payRunId`. */
  clientKey: clientKeyText.optional(),
  period: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/),
  runDate: isoDate,
  lines: z.array(z.object({
    employeeId: z.string().min(1),
    hours: z.string().regex(/^\d{1,4}(\.\d{1,2})?$/).optional(),
    grossPence: z.number().int().min(0).max(99_999_999_999).optional(),
  }).strict()).min(1).max(500),
}).strict();

function toCalcEmployee(employee: Employee): CalcEmployee {
  return {
    payBasis: employee.payBasis,
    hourlyRatePence: employee.hourlyRatePence,
    itisRate: employee.itisRate === null ? null : ratioFromFraction(employee.itisRate),
    itisNoticeDate: employee.itisNoticeDate,
    isDirector: employee.isDirector,
    shareholdingHundredths: Math.round(Number(employee.shareholdingPercent) * 100),
  };
}

function grossFor(employee: Employee, line: PayRunLineInput): number {
  if (line.grossPence !== undefined) return line.grossPence;
  if (employee.payBasis === "salary") {
    if (employee.monthlySalaryPence === null) throw invalid();
    return employee.monthlySalaryPence;
  }
  if (line.hours === undefined || employee.hourlyRatePence === null) throw invalid();
  const [whole, fraction = ""] = line.hours.split(".");
  const hundredths = Number(whole) * 100 + Number(fraction.padEnd(2, "0"));
  return Math.floor((hundredths * employee.hourlyRatePence * 2 + 100) / 200);
}

function totalsOf(lines: PayLine[]) {
  const sum = (pick: (line: PayLine) => number) => lines.reduce((total, line) => total + pick(line), 0);
  return {
    grossPence: sum((line) => line.grossPence),
    itisPence: sum((line) => line.itisPence),
    primaryPence: sum((line) => line.primaryPence),
    secondaryPence: sum((line) => line.secondaryPence),
    netPence: sum((line) => line.netPence),
  };
}

async function postingOf(context: Context, run: PayRun) {
  return buildPayRunPosting({ businessId: context.businessId, payRunId: run.id, period: run.period, date: run.runDate, totals: run });
}

export async function listPayRuns(businessId: BusinessId, filter: { period?: string; status?: PayRun["status"] }, actor: OnboardingActor, dependencies: PayrollDependencies = {}): Promise<PayRun[]> {
  const context = await authorize(businessId, actor, dependencies, "read_finance");
  const runs = await context.payroll.listPayRuns(context.businessId, filter);
  // Run totals are finance; what each person is paid is staff data, so it goes only to those who manage payroll.
  return can(context.membership.role, "manage_payroll") ? runs : runs.map((run) => ({ ...run, lines: [] }));
}

export async function getPayRun(businessId: BusinessId, payRunId: string, actor: OnboardingActor, dependencies: PayrollDependencies = {}): Promise<PayRun> {
  const context = await authorize(businessId, actor, dependencies, "read_finance");
  const run = await context.payroll.getPayRun(context.businessId, payRunId);
  if (!run) throw new PayrollError(PAYROLL_ERROR_CODES.PAY_RUN_NOT_FOUND);
  return can(context.membership.role, "manage_payroll") ? run : { ...run, lines: [] };
}

/** The calculated runs of the month paid before this one, which its contributions are worked out on top of. */
async function earlierRuns(context: Context, run: Pick<PayRun, "id" | "period" | "runDate" | "createdAt">, except?: string): Promise<PayRun[]> {
  return (await context.payroll.listPayRuns(context.businessId, { period: run.period }))
    .filter((other) => other.id !== run.id && other.id !== except && other.status !== "void" && other.source === "calculated" && (other.runDate < run.runDate || (other.runDate === run.runDate && other.createdAt <= run.createdAt)));
}

async function calculatedLine(context: Context, payRunId: string, employee: Employee, pay: { runDate: string; grossPence: number; hours: string | null }, earlier: PayRun[]): Promise<PayLine> {
  const priorGrossPence = earlier.flatMap((other) => other.lines).filter((prior) => prior.employeeId === employee.id).reduce((total, prior) => total + prior.grossPence, 0);
  const result = await calculatePay({ employee: toCalcEmployee(employee), runDate: pay.runDate, grossPence: pay.grossPence, priorGrossPence });
  return {
    id: context.newId(),
    payRunId,
    employeeId: employee.id,
    hours: pay.hours,
    grossPence: result.grossPence,
    itisPence: result.itisPence,
    primaryPence: result.primaryPence,
    secondaryPence: result.secondaryPence,
    netPence: result.netPence,
    itisRate: fractionFromRatio(result.itisRate),
    socialSecurityPayPence: result.socialSecurityPayPence,
    contributionClass: result.contributionClass,
    warnings: result.warnings.map((warning) => warning.code),
  };
}

/** Calculates a draft run. Sending the same `payRunId` again recalculates the draft instead of adding a second run. */
export async function createPayRun(businessId: BusinessId, input: unknown, actor: OnboardingActor, dependencies: PayrollDependencies = {}): Promise<PayRun> {
  const context = await authorize(businessId, actor, dependencies, "manage_payroll");
  const parsed = payRunInputSchema.safeParse(input);
  if (!parsed.success) throw invalid();
  const data = parsed.data;
  const clientKey = data.clientKey ?? null;
  const repeated = clientKey ? await context.payroll.findPayRunByClientKey(context.businessId, clientKey) : null;
  if (repeated) return repeated;
  const runId = data.payRunId ?? context.newId();
  const existing = await context.payroll.getPayRun(context.businessId, runId);
  if (existing && existing.status !== "draft") return existing;
  if (new Set(data.lines.map((line) => line.employeeId)).size !== data.lines.length) throw invalid();
  const createdAt = existing?.createdAt ?? new Date().toISOString();
  const earlier = await earlierRuns(context, { id: runId, period: data.period, runDate: data.runDate, createdAt });
  const lines: PayLine[] = [];
  for (const line of data.lines) {
    const employee = await context.payroll.getEmployee(context.businessId, line.employeeId);
    if (!employee || !employee.isActive) throw new PayrollError(PAYROLL_ERROR_CODES.EMPLOYEE_NOT_FOUND);
    lines.push(await calculatedLine(context, runId, employee, { runDate: data.runDate, grossPence: grossFor(employee, line), hours: line.hours === undefined ? null : Number(line.hours).toFixed(2) }, earlier));
  }
  const { record: run, created } = await keyedCreate(clientKey, () => context.payroll.findPayRunByClientKey(context.businessId, clientKey!), () => context.payroll.savePayRun({
    id: runId,
    businessId: context.businessId,
    period: data.period,
    runDate: data.runDate,
    source: "calculated",
    importChecksum: null,
    status: "draft",
    ...totalsOf(lines),
    postedAt: null,
    clientKey: existing?.clientKey ?? clientKey,
    createdBy: context.actorId,
    createdAt,
    lines,
  }));
  if (!created) return run;
  await audit(context, "payroll_run_created", run.id, { period: run.period, lineCount: run.lines.length });
  return run;
}

/**
 * Wages the bank already paid that month, and filed as wages, are the same cost as the run's: the owner says which of them
 * are its payment before it goes into the books (`paidBy`, empty for none).
 */
async function postRun(context: Context, run: PayRun, paidBy: string[] | undefined): Promise<PayRun> {
  await assertPeriodOpen(context.ledger, context.businessId, run.runDate);
  const filed = context.wages ? await context.wages.filed(context.businessId, run) : [];
  if (paidBy === undefined && filed.length > 0) throw new PayrollError(PAYROLL_ERROR_CODES.WAGES_ALREADY_PAID, { lines: filed });
  const payments = [...new Set(paidBy)];
  if (payments.some((id) => !filed.some((line) => line.id === id))) throw invalid();
  await context.ledger.post(await postingOf(context, run));
  const posted = await context.payroll.savePayRun({ ...run, status: "posted", postedAt: run.postedAt ?? new Date().toISOString() });
  await audit(context, "payroll_run_posted", posted.id, { period: posted.period, source: posted.source, ...(payments.length > 0 ? { movementIds: payments } : {}) });
  if (context.wages && payments.length > 0) await context.wages.join(context.businessId, posted, payments, context.actorId);
  await context.wages?.trim(context.businessId, posted, context.actorId);
  return posted;
}

/**
 * A calculated run takes the place of one of its month in the books, which keeps its id and with it the payments matched to it.
 * The pay is worked out again as if the other had never been: contributions are on the whole month. The draft is cancelled.
 */
async function replaceRun(context: Context, draft: PayRun, replacedId: string): Promise<PayRun> {
  const replaced = await context.payroll.getPayRun(context.businessId, replacedId);
  if (replaced?.status !== "posted" || replaced.period !== draft.period || replaced.id === draft.id) throw new PayrollError(PAYROLL_ERROR_CODES.PAY_RUN_NOT_FOUND);
  // Both dates, before anything is written: the entry leaves the old one and enters the new one.
  for (const date of new Set([draft.runDate, replaced.runDate])) await assertPeriodOpen(context.ledger, context.businessId, date);
  const earlier = await earlierRuns(context, draft, replaced.id);
  const lines: PayLine[] = [];
  for (const { employeeId, grossPence, hours } of draft.lines) {
    const employee = await context.payroll.getEmployee(context.businessId, employeeId);
    if (!employee) throw new PayrollError(PAYROLL_ERROR_CODES.EMPLOYEE_NOT_FOUND);
    lines.push(await calculatedLine(context, replaced.id, employee, { runDate: draft.runDate, grossPence, hours }, earlier));
  }
  const posted = await postRun(context, { ...replaced, runDate: draft.runDate, source: "calculated", importChecksum: null, ...totalsOf(lines), lines }, []);
  await context.payroll.savePayRun({ ...draft, status: "void" });
  await audit(context, "payroll_run_voided", draft.id, { period: draft.period });
  return posted;
}

const postInputSchema = z.object({
  paidBy: z.array(z.string().min(1).max(100)).max(500).optional(),
  /** The run of that month in the books which this one corrects, or null when it is another pay. */
  replaces: z.string().min(1).max(100).nullish(),
}).strict();

/**
 * Posts the run to the books, with the payments it was already paid by. Posting twice leaves one entry. One that pays somebody
 * whom another run of the month in the books pays may be that one again or a second pay: without `replaces` it is asked
 * (`SUMMARY_EXISTS`), as the import of a summary asks.
 */
export async function postPayRun(businessId: BusinessId, payRunId: string, actor: OnboardingActor, dependencies: PayrollDependencies = {}, input: unknown = {}): Promise<PayRun> {
  const context = await authorize(businessId, actor, dependencies, "manage_payroll");
  const parsed = postInputSchema.safeParse(input ?? {});
  if (!parsed.success) throw invalid();
  return inTurn(context, () => postInTurn(context, payRunId, parsed.data));
}

async function postInTurn(context: Context, payRunId: string, { paidBy, replaces }: z.infer<typeof postInputSchema>): Promise<PayRun> {
  const run = await context.payroll.getPayRun(context.businessId, payRunId);
  if (!run) throw new PayrollError(PAYROLL_ERROR_CODES.PAY_RUN_NOT_FOUND);
  if (run.status === "posted") {
    // The answer of a try that was cut off after the run went in: what is left of it is done now.
    const left = context.wages && paidBy ? (await context.wages.filed(context.businessId, run)).map((line) => line.id).filter((id) => paidBy.includes(id)) : [];
    if (left.length > 0) await context.wages!.join(context.businessId, run, left, context.actorId);
    return run;
  }
  if (run.status === "void") throw new PayrollError(PAYROLL_ERROR_CODES.PAY_RUN_NOT_EDITABLE);
  if (run.source === "calculated" && replaces === undefined) {
    const paid = new Set(run.lines.map((line) => line.employeeId));
    const same = (await context.payroll.listPayRuns(context.businessId, { period: run.period, status: "posted" })).find((other) => other.lines.some((line) => paid.has(line.employeeId)));
    if (same) throw new PayrollError(PAYROLL_ERROR_CODES.SUMMARY_EXISTS, { run: { id: same.id, runDate: same.runDate, netPence: same.netPence } });
  }
  return replaces ? replaceRun(context, run, replaces) : postRun(context, run, paidBy);
}

/**
 * True when the month's tax or contributions were paid beyond what the other runs of the month owe. Cancelling the run then
 * would leave that payment owed to nobody.
 */
async function hasPayments(context: Context, run: PayRun): Promise<boolean> {
  const { allocations } = context;
  if (!allocations) return false;
  const paid = async (source: string) => (await allocations.forItem(context.businessId, source, run.period)).reduce((total, part) => total + Math.abs(part.amountPence), 0);
  const others = (await context.payroll.listPayRuns(context.businessId, { period: run.period, status: "posted" })).filter((other) => other.id !== run.id);
  return (await paid("itis_payment")) > others.reduce((total, other) => total + other.itisPence, 0)
    || (await paid("contributions_payment")) > others.reduce((total, other) => total + other.primaryPence + other.secondaryPence, 0);
}

/** Reverses a posted run in the books (in the open period when its own is locked), lets go of what paid it and marks it void. */
export async function voidPayRun(businessId: BusinessId, payRunId: string, actor: OnboardingActor, dependencies: PayrollDependencies = {}): Promise<PayRun> {
  const context = await authorize(businessId, actor, dependencies, "manage_payroll");
  return inTurn(context, () => voidInTurn(context, payRunId));
}

async function voidInTurn(context: Context, payRunId: string): Promise<PayRun> {
  const run = await context.payroll.getPayRun(context.businessId, payRunId);
  if (!run) throw new PayrollError(PAYROLL_ERROR_CODES.PAY_RUN_NOT_FOUND);
  if (run.status === "void") return run;
  if (run.status === "posted") {
    if (await hasPayments(context, run)) throw new PayrollError(PAYROLL_ERROR_CODES.PAY_RUN_HAS_PAYMENTS);
    await context.wages?.release(context.businessId, run.id, context.actorId);
  }
  if (run.status === "posted") await context.ledger.voidSource(context.businessId, "pay_run", run.id, context.today());
  const voided = await context.payroll.savePayRun({ ...run, status: "void" });
  await audit(context, "payroll_run_voided", voided.id, { period: voided.period });
  return voided;
}

async function postUnlessPaid(context: Context, draft: PayRun): Promise<PayRun> {
  try {
    return await postRun(context, draft, undefined);
  } catch (error) {
    if (error instanceof PayrollError && error.code === PAYROLL_ERROR_CODES.WAGES_ALREADY_PAID) return draft;
    throw error;
  }
}

const summaryInputSchema = z.object({ period: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/), runDate: isoDate, csv: z.string().min(1), replaces: z.string().min(1).max(100).nullish() }).strict();

/**
 * Posts the monthly summary of a payroll run elsewhere. Nothing is calculated: the figures are the file's.
 * The same file for the same month is the same run. Another file that pays someone a run of the month pays already, imported or
 * in the books, may be that one corrected or a second pay: without `replaces` it is asked (`SUMMARY_EXISTS`). A run's id corrects that run, which
 * keeps the payments matched to it; `null` adds another. With wages of that month already paid by the bank a new run stays a
 * draft, for the owner to say which are its payment when they add it (postPayRun); one corrected was asked about before.
 */
export async function importPayrollSummary(businessId: BusinessId, input: { period: string; runDate: string; csv: string; replaces?: string | null }, actor: OnboardingActor, dependencies: PayrollDependencies = {}): Promise<PayRun> {
  const context = await authorize(businessId, actor, dependencies, "manage_payroll");
  const header = summaryInputSchema.safeParse(input);
  if (!header.success) throw invalid();
  return inTurn(context, () => importInTurn(context, header.data));
}

async function importInTurn(context: Context, data: z.infer<typeof summaryInputSchema>): Promise<PayRun> {
  const rows = parseSummaryCsv(data.csv);
  const checksum = createHash("sha256").update(`${data.period}\n${data.csv.replace(/\r\n/g, "\n").trim()}`).digest("hex");
  const existing = await context.payroll.findImportedRun(context.businessId, checksum);
  if (existing?.status === "draft") return postUnlessPaid(context, existing);
  if (existing?.status === "posted" && existing.runDate === data.runDate) return existing;
  const employees = await context.payroll.listEmployees(context.businessId);
  // The file of a cancelled run, or the same file with its pay date put right, is that run again.
  const runId = data.replaces ?? existing?.id ?? context.newId();
  const lines: PayLine[] = rows.map((row, offset) => {
    const matches = employees.filter((employee) => employee.id === row.employee || employee.fullName === row.employee);
    if (matches.length !== 1) throw new PayrollError(PAYROLL_ERROR_CODES.IMPORT_INVALID, { row: offset + 2 });
    return {
      id: context.newId(),
      payRunId: runId,
      employeeId: matches[0].id,
      hours: null,
      grossPence: row.grossPence,
      itisPence: row.itisPence,
      primaryPence: row.primaryPence,
      secondaryPence: row.secondaryPence,
      netPence: row.netPence,
      itisRate: null,
      socialSecurityPayPence: 0,
      contributionClass: "class_1",
      warnings: [],
    };
  });
  if (new Set(lines.map((line) => line.employeeId)).size !== lines.length) throw new PayrollError(PAYROLL_ERROR_CODES.IMPORT_INVALID);
  const live = (await context.payroll.listPayRuns(context.businessId, { period: data.period })).filter((run) => run.status === "posted" || (run.source === "imported" && run.status === "draft"));
  const corrected = live.find((run) => run.id === runId) ?? null;
  if (data.replaces && !corrected) throw new PayrollError(PAYROLL_ERROR_CODES.PAY_RUN_NOT_FOUND);
  const paid = new Set(lines.map((line) => line.employeeId));
  const same = live.find((run) => run.id !== runId && run.lines.some((line) => paid.has(line.employeeId)));
  if (same && data.replaces === undefined) throw new PayrollError(PAYROLL_ERROR_CODES.SUMMARY_EXISTS, { run: { id: same.id, runDate: same.runDate, netPence: same.netPence } });
  // Both dates, before anything is written: the entry leaves the old one and enters the new one.
  for (const date of new Set([data.runDate, ...(corrected ? [corrected.runDate] : [])])) await assertPeriodOpen(context.ledger, context.businessId, date);
  // A cancelled run that holds this very file gives its mark to the run that takes it.
  if (existing && existing.id !== runId) await context.payroll.savePayRun({ ...existing, importChecksum: null });
  const draft = await context.payroll.savePayRun({
    id: runId,
    businessId: context.businessId,
    period: data.period,
    runDate: data.runDate,
    source: "imported",
    importChecksum: checksum,
    status: "draft",
    ...totalsOf(lines),
    postedAt: null,
    createdBy: context.actorId,
    createdAt: corrected?.createdAt ?? existing?.createdAt ?? new Date().toISOString(),
    lines,
  });
  // A posted run being corrected is in the books already: left as a draft, its old figures would stay there.
  const posted = corrected?.status === "posted" ? await postRun(context, draft, []) : await postUnlessPaid(context, draft);
  await audit(context, "payroll_summary_imported", posted.id, { period: posted.period, lineCount: lines.length });
  return posted;
}

// ---------------------------------------------------------------- payslip

/** "22.00%" from the rate stored with the line; `null` for an imported line, which states none. */
function itisRateText(line: PayLine): string | null {
  return line.itisRate === null ? null : `${percentLabel(line.itisRate)}%`;
}

const PAYMENT_METHODS: Record<Employee["paymentMethod"], string> = { bank_transfer: "Bank transfer", cash: "Cash", cheque: "Cheque" };

/** The employee's payslip for one posted run, as PDF bytes. English: it is a document for the employee. */
export async function payslipPdf(businessId: BusinessId, payRunId: string, employeeId: string, actor: OnboardingActor, dependencies: PayrollDependencies = {}): Promise<Uint8Array> {
  const context = await authorize(businessId, actor, dependencies, "manage_payroll");
  const run = await context.payroll.getPayRun(context.businessId, payRunId);
  const employee = await context.payroll.getEmployee(context.businessId, employeeId);
  const line = run?.lines.find((candidate) => candidate.employeeId === employeeId);
  if (!run || !employee || !line) throw new PayrollError(PAYROLL_ERROR_CODES.PAY_RUN_NOT_FOUND);
  const pounds = (pence: number) => `£${formatPence(pence)}`;
  const rate = itisRateText(line);
  const blocks: PdfBlock[] = [
    { type: "heading", text: "Payslip", level: 1 },
    { type: "keyValues", rows: [
      ["Employee", employee.fullName],
      ["Pay period", run.period],
      ["Pay date", run.runDate],
      ["Payment method", PAYMENT_METHODS[employee.paymentMethod]],
    ] },
    { type: "table", columns: ["Item", "What it is for", "Amount"], alignRight: [2], rows: [
      ["Gross pay", "Your pay before deductions", pounds(line.grossPence)],
      ["Income tax (ITIS)", `Tax withheld and paid to Revenue Jersey at ${rate ?? "the rate on your notice"}`, `-${pounds(line.itisPence)}`],
      ["Social security", "Your Class 1 contribution to the Jersey social security scheme", `-${pounds(line.primaryPence)}`],
      ["Net pay", "What you are paid", pounds(line.netPence)],
    ] },
    { type: "paragraph", text: `Income tax rate applied: ${rate ?? "not stated"}. Your employer also pays a contribution of ${pounds(line.secondaryPence)} for you; it is not taken from your pay.` },
  ];
  await audit(context, "payroll_payslip_prepared", run.id, { employeeId: employee.id });
  return renderPdf({ title: `Payslip ${run.period}`, blocks });
}

/**
 * The rows of the employer return for `month`, for the people allowed to prepare it. Identifiers are shown in full
 * only to a role that may read them, masked otherwise; every preparation is audited with the month and a count.
 */
export async function prepareEmployerReturn(businessId: BusinessId, month: string, actor: OnboardingActor, dependencies: PayrollDependencies = {}): Promise<Array<Record<string, string>>> {
  const context = await authorize(businessId, actor, dependencies, "manage_payroll");
  const rows = await employerReturnRows(context.businessId, month, { payroll: context.payroll, maskIdentifiers: !can(context.membership.role, "read_payroll_identifiers") });
  await audit(context, "payroll_return_prepared", month, { rowCount: rows.length });
  return rows;
}
