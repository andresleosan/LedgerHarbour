import { and, asc, eq } from "drizzle-orm";

import type { Database } from "../../db/client";
import { databaseForOperation, transactionWithDatabase } from "../../db/transaction-scope";
import { employees, payLines, payRuns } from "../../db/schema";
import { formatPence, parsePounds } from "../accounting/money";
import type { BusinessId, UserId } from "../tenancy/types";
import type { PayWarningCode } from "./calculation";

export const PAYROLL_ERROR_CODES = {
  BUSINESS_ACCESS_DENIED: "BUSINESS_ACCESS_DENIED",
  INSUFFICIENT_CAPABILITY: "INSUFFICIENT_CAPABILITY",
  INVALID_PAYROLL_REQUEST: "INVALID_PAYROLL_REQUEST",
  EMPLOYEE_NOT_FOUND: "EMPLOYEE_NOT_FOUND",
  PAY_RUN_NOT_FOUND: "PAY_RUN_NOT_FOUND",
  PAY_RUN_NOT_EDITABLE: "PAY_RUN_NOT_EDITABLE",
  /** The bank already paid wages of that month: the owner has to say whether they are this run's (`detail.lines`). */
  WAGES_ALREADY_PAID: "WAGES_ALREADY_PAID",
  PAY_RUN_HAS_PAYMENTS: "PAY_RUN_HAS_PAYMENTS",
  SUMMARY_EXISTS: "SUMMARY_EXISTS",
  IDENTIFIERS_MISSING: "IDENTIFIERS_MISSING",
  IMPORT_INVALID: "IMPORT_INVALID",
  PAYROLL_REPOSITORY_CONFLICT: "PAYROLL_REPOSITORY_CONFLICT",
} as const;
export type PayrollErrorCode = (typeof PAYROLL_ERROR_CODES)[keyof typeof PAYROLL_ERROR_CODES];

/** A run of the month that one being added may be again. */
export interface SameMonthRun { id: string; runDate: string; netPence: number }

export class PayrollError extends Error {
  readonly name = "PayrollError";
  /** `detail` never holds an identifier: it names employees by id only. */
  constructor(readonly code: PayrollErrorCode, readonly detail?: { employeeIds?: string[]; row?: number; lines?: Array<{ id: string; date: string; narrative: string; amount: string }>; runs?: SameMonthRun[]; all?: boolean }) {
    super(code);
  }
}

export type PayBasis = "salary" | "hourly";
export type PaymentMethod = "bank_transfer" | "cash" | "cheque";
export type EmploymentType = "employed" | "subcontractor" | "exempt_subcontractor";
export type ContractType = "full_time" | "part_time" | "zero_hours";

export interface Employee {
  id: string;
  businessId: BusinessId;
  fullName: string;
  /** Ciphertext from `encryptIdentifier()`; never plain text. */
  tinEncrypted: string | null;
  socialSecurityNumberEncrypted: string | null;
  exemptIdEncrypted: string | null;
  payBasis: PayBasis;
  monthlySalaryPence: number | null;
  hourlyRatePence: number | null;
  paymentMethod: PaymentMethod;
  /** A fraction such as "0.2200"; null when the employee has no rate notice. */
  itisRate: string | null;
  itisNoticeDate: string | null;
  employmentType: EmploymentType;
  contractType: ContractType;
  weeklyHours: string | null;
  registrationCard: string | null;
  housingStatus: string | null;
  usesLicensedPermission: boolean;
  isDirector: boolean;
  /** Percent with two decimals, such as "50.00". */
  shareholdingPercent: string;
  startDate: string | null;
  endDate: string | null;
  isActive: boolean;
  /** The client key the employee was created with; absent when the request carried none. */
  clientKey?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface PayLine {
  id: string;
  payRunId: string;
  employeeId: string;
  hours: string | null;
  grossPence: number;
  itisPence: number;
  primaryPence: number;
  secondaryPence: number;
  netPence: number;
  /** The ITIS rate behind `itisPence` as a fraction such as "0.2200"; null on an imported line, which states none. */
  itisRate: string | null;
  socialSecurityPayPence: number;
  contributionClass: "class_1" | "class_2";
  warnings: PayWarningCode[];
}

export type PayRunStatus = "draft" | "posted" | "void";

export interface PayRun {
  id: string;
  businessId: BusinessId;
  /** "YYYY-MM". */
  period: string;
  runDate: string;
  source: "calculated" | "imported";
  /** The hash of an imported file; the same file twice is the same run. */
  importChecksum: string | null;
  status: PayRunStatus;
  grossPence: number;
  itisPence: number;
  primaryPence: number;
  secondaryPence: number;
  netPence: number;
  postedAt: string | null;
  /** The client key the run was created with; absent when the request carried none. */
  clientKey?: string | null;
  createdBy: UserId | null;
  createdAt: string;
  lines: PayLine[];
}

export interface PayRunFilter {
  period?: string;
  status?: PayRunStatus;
}

export interface PayrollRepository {
  saveEmployee(employee: Employee): Promise<Employee>;
  getEmployee(businessId: BusinessId, employeeId: string): Promise<Employee | null>;
  /** The employee a request with this client key created, or null. */
  findEmployeeByClientKey(businessId: BusinessId, clientKey: string): Promise<Employee | null>;
  listEmployees(businessId: BusinessId): Promise<Employee[]>;
  /** Inserts the run, or replaces a stored run of the same id together with its lines. */
  savePayRun(run: PayRun): Promise<PayRun>;
  getPayRun(businessId: BusinessId, payRunId: string): Promise<PayRun | null>;
  /** The run a request with this client key created, or null. */
  findPayRunByClientKey(businessId: BusinessId, clientKey: string): Promise<PayRun | null>;
  listPayRuns(businessId: BusinessId, filter?: PayRunFilter): Promise<PayRun[]>;
  findImportedRun(businessId: BusinessId, importChecksum: string): Promise<PayRun | null>;
}

// ---------------------------------------------------------------- memory

const byCreation = (left: { createdAt: string; id: string }, right: { createdAt: string; id: string }) =>
  left.createdAt === right.createdAt ? left.id.localeCompare(right.id) : left.createdAt.localeCompare(right.createdAt);

export function createMemoryPayrollRepository(): PayrollRepository {
  const employeeRows = new Map<string, Employee>();
  const runRows = new Map<string, PayRun>();
  const key = (businessId: BusinessId, id: string) => `${businessId}:${id}`;
  const copyRun = (run: PayRun): PayRun => ({ ...run, lines: run.lines.map((line) => ({ ...line, warnings: [...line.warnings] })) });
  return {
    async saveEmployee(employee) {
      if (employee.clientKey && [...employeeRows.values()].some((other) => other.businessId === employee.businessId && other.clientKey === employee.clientKey && other.id !== employee.id)) throw new PayrollError(PAYROLL_ERROR_CODES.PAYROLL_REPOSITORY_CONFLICT);
      employeeRows.set(key(employee.businessId, employee.id), { ...employee });
      return { ...employee };
    },
    async getEmployee(businessId, employeeId) {
      const found = employeeRows.get(key(businessId, employeeId));
      return found ? { ...found } : null;
    },
    async findEmployeeByClientKey(businessId, clientKey) {
      const found = [...employeeRows.values()].find((employee) => employee.businessId === businessId && employee.clientKey === clientKey);
      return found ? { ...found } : null;
    },
    async listEmployees(businessId) {
      return [...employeeRows.values()].filter((employee) => employee.businessId === businessId).sort(byCreation).map((employee) => ({ ...employee }));
    },
    async savePayRun(run) {
      if (run.importChecksum) {
        const clash = [...runRows.values()].find((other) => other.businessId === run.businessId && other.importChecksum === run.importChecksum && other.id !== run.id);
        if (clash) throw new PayrollError(PAYROLL_ERROR_CODES.PAYROLL_REPOSITORY_CONFLICT);
      }
      if (run.clientKey && [...runRows.values()].some((other) => other.businessId === run.businessId && other.clientKey === run.clientKey && other.id !== run.id)) throw new PayrollError(PAYROLL_ERROR_CODES.PAYROLL_REPOSITORY_CONFLICT);
      for (const line of run.lines) {
        if (!employeeRows.has(key(run.businessId, line.employeeId))) throw new PayrollError(PAYROLL_ERROR_CODES.EMPLOYEE_NOT_FOUND);
      }
      if (new Set(run.lines.map((line) => line.employeeId)).size !== run.lines.length) throw new PayrollError(PAYROLL_ERROR_CODES.PAYROLL_REPOSITORY_CONFLICT);
      runRows.set(key(run.businessId, run.id), copyRun(run));
      return copyRun(run);
    },
    async getPayRun(businessId, payRunId) {
      const found = runRows.get(key(businessId, payRunId));
      return found ? copyRun(found) : null;
    },
    async findPayRunByClientKey(businessId, clientKey) {
      const found = [...runRows.values()].find((run) => run.businessId === businessId && run.clientKey === clientKey);
      return found ? copyRun(found) : null;
    },
    async listPayRuns(businessId, filter = {}) {
      return [...runRows.values()]
        .filter((run) => run.businessId === businessId && (!filter.period || run.period === filter.period) && (!filter.status || run.status === filter.status))
        .sort((left, right) => left.period.localeCompare(right.period) || byCreation(left, right))
        .map(copyRun);
    },
    async findImportedRun(businessId, importChecksum) {
      const found = [...runRows.values()].find((run) => run.businessId === businessId && run.importChecksum === importChecksum);
      return found ? copyRun(found) : null;
    },
  };
}

// ---------------------------------------------------------------- postgres

const pence = (value: string | null): number | null => (value === null ? null : parsePounds(value));
const text = (value: number): string => formatPence(value);

function mapEmployee(row: typeof employees.$inferSelect): Employee {
  return {
    id: row.id,
    businessId: row.businessId as BusinessId,
    fullName: row.fullName,
    tinEncrypted: row.tinEncrypted,
    socialSecurityNumberEncrypted: row.socialSecurityNumberEncrypted,
    exemptIdEncrypted: row.exemptIdEncrypted,
    payBasis: row.payBasis as PayBasis,
    monthlySalaryPence: pence(row.monthlySalary),
    hourlyRatePence: pence(row.hourlyRate),
    paymentMethod: row.paymentMethod as PaymentMethod,
    itisRate: row.itisRate,
    itisNoticeDate: row.itisNoticeDate,
    employmentType: row.employmentType as EmploymentType,
    contractType: row.contractType as ContractType,
    weeklyHours: row.weeklyHours,
    registrationCard: row.registrationCard,
    housingStatus: row.housingStatus,
    usesLicensedPermission: row.usesLicensedPermission,
    isDirector: row.isDirector,
    shareholdingPercent: row.shareholdingPercent,
    startDate: row.startDate,
    endDate: row.endDate,
    isActive: row.isActive,
    ...(row.clientKey ? { clientKey: row.clientKey } : {}),
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

function employeeColumns(employee: Employee) {
  return {
    fullName: employee.fullName,
    tinEncrypted: employee.tinEncrypted,
    socialSecurityNumberEncrypted: employee.socialSecurityNumberEncrypted,
    exemptIdEncrypted: employee.exemptIdEncrypted,
    payBasis: employee.payBasis,
    monthlySalary: employee.monthlySalaryPence === null ? null : text(employee.monthlySalaryPence),
    hourlyRate: employee.hourlyRatePence === null ? null : text(employee.hourlyRatePence),
    paymentMethod: employee.paymentMethod,
    itisRate: employee.itisRate,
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
    updatedAt: new Date(employee.updatedAt),
  };
}

function mapLine(row: typeof payLines.$inferSelect): PayLine {
  return {
    id: row.id,
    payRunId: row.payRunId,
    employeeId: row.employeeId,
    hours: row.hours,
    grossPence: parsePounds(row.gross),
    itisPence: parsePounds(row.itis),
    primaryPence: parsePounds(row.primaryContribution),
    secondaryPence: parsePounds(row.secondaryContribution),
    netPence: parsePounds(row.net),
    itisRate: row.itisRate,
    socialSecurityPayPence: parsePounds(row.socialSecurityPay),
    contributionClass: row.contributionClass as PayLine["contributionClass"],
    warnings: (row.warnings as PayWarningCode[]) ?? [],
  };
}

function mapRun(row: typeof payRuns.$inferSelect, lines: Array<typeof payLines.$inferSelect>): PayRun {
  return {
    id: row.id,
    businessId: row.businessId as BusinessId,
    period: row.period,
    runDate: row.runDate,
    source: row.source as PayRun["source"],
    importChecksum: row.importChecksum,
    status: row.status as PayRunStatus,
    grossPence: parsePounds(row.grossTotal),
    itisPence: parsePounds(row.itisTotal),
    primaryPence: parsePounds(row.primaryTotal),
    secondaryPence: parsePounds(row.secondaryTotal),
    netPence: parsePounds(row.netTotal),
    postedAt: row.postedAt?.toISOString() ?? null,
    ...(row.clientKey ? { clientKey: row.clientKey } : {}),
    createdBy: row.createdBy as UserId | null,
    createdAt: row.createdAt.toISOString(),
    lines: lines.map(mapLine),
  };
}

function runColumns(run: PayRun) {
  return {
    period: run.period,
    runDate: run.runDate,
    source: run.source,
    importChecksum: run.importChecksum,
    status: run.status,
    grossTotal: text(run.grossPence),
    itisTotal: text(run.itisPence),
    primaryTotal: text(run.primaryPence),
    secondaryTotal: text(run.secondaryPence),
    netTotal: text(run.netPence),
    postedAt: run.postedAt === null ? null : new Date(run.postedAt),
    updatedAt: new Date(),
  };
}

function guarded<A extends unknown[], R>(database: Database, operation: (db: Database, ...args: A) => Promise<R>) {
  return async (...args: A): Promise<R> => {
    try {
      return await operation(databaseForOperation(database), ...args);
    } catch (error) {
      if (error instanceof PayrollError) throw error;
      throw new PayrollError(PAYROLL_ERROR_CODES.PAYROLL_REPOSITORY_CONFLICT);
    }
  };
}

export function createPostgresPayrollRepository(database: Database): PayrollRepository {
  async function loadRuns(db: Database, rows: Array<typeof payRuns.$inferSelect>): Promise<PayRun[]> {
    const result: PayRun[] = [];
    for (const row of rows) {
      const lines = await db.select().from(payLines).where(and(eq(payLines.businessId, row.businessId), eq(payLines.payRunId, row.id))).orderBy(asc(payLines.createdAt), asc(payLines.id));
      result.push(mapRun(row, lines));
    }
    return result;
  }
  return {
    saveEmployee: guarded(database, async (db, employee: Employee) => {
      const [row] = await db.insert(employees).values({ id: employee.id, businessId: employee.businessId, clientKey: employee.clientKey ?? null, createdAt: new Date(employee.createdAt), ...employeeColumns(employee) })
        .onConflictDoUpdate({ target: employees.id, set: employeeColumns(employee), setWhere: eq(employees.businessId, employee.businessId) }).returning();
      if (!row) throw new PayrollError(PAYROLL_ERROR_CODES.PAYROLL_REPOSITORY_CONFLICT);
      return mapEmployee(row);
    }),
    getEmployee: guarded(database, async (db, businessId: BusinessId, employeeId: string) => {
      const [row] = await db.select().from(employees).where(and(eq(employees.businessId, businessId), eq(employees.id, employeeId)));
      return row ? mapEmployee(row) : null;
    }),
    findEmployeeByClientKey: guarded(database, async (db, businessId: BusinessId, clientKey: string) => {
      const [row] = await db.select().from(employees).where(and(eq(employees.businessId, businessId), eq(employees.clientKey, clientKey)));
      return row ? mapEmployee(row) : null;
    }),
    listEmployees: guarded(database, async (db, businessId: BusinessId) =>
      (await db.select().from(employees).where(eq(employees.businessId, businessId)).orderBy(asc(employees.createdAt), asc(employees.id))).map(mapEmployee)),
    savePayRun: guarded(database, async (db, run: PayRun) => {
      const [existing] = await db.select({ businessId: payRuns.businessId }).from(payRuns).where(eq(payRuns.id, run.id));
      if (existing && existing.businessId !== run.businessId) throw new PayrollError(PAYROLL_ERROR_CODES.PAYROLL_REPOSITORY_CONFLICT);
      const write = async (tx: Database) => {
        if (existing) await tx.update(payRuns).set(runColumns(run)).where(and(eq(payRuns.businessId, run.businessId), eq(payRuns.id, run.id)));
        else await tx.insert(payRuns).values({ id: run.id, businessId: run.businessId, clientKey: run.clientKey ?? null, createdBy: run.createdBy, createdAt: new Date(run.createdAt), ...runColumns(run) });
        await tx.delete(payLines).where(and(eq(payLines.businessId, run.businessId), eq(payLines.payRunId, run.id)));
        for (const line of run.lines) {
          await tx.insert(payLines).values({
            id: line.id,
            businessId: run.businessId,
            payRunId: run.id,
            employeeId: line.employeeId,
            hours: line.hours,
            gross: text(line.grossPence),
            itis: text(line.itisPence),
            primaryContribution: text(line.primaryPence),
            secondaryContribution: text(line.secondaryPence),
            net: text(line.netPence),
            itisRate: line.itisRate,
            socialSecurityPay: text(line.socialSecurityPayPence),
            contributionClass: line.contributionClass,
            warnings: line.warnings,
          });
        }
      };
      await transactionWithDatabase(database, () => write(databaseForOperation(database)));
      const [row] = await db.select().from(payRuns).where(and(eq(payRuns.businessId, run.businessId), eq(payRuns.id, run.id)));
      return (await loadRuns(db, [row]))[0];
    }),
    getPayRun: guarded(database, async (db, businessId: BusinessId, payRunId: string) => {
      const [row] = await db.select().from(payRuns).where(and(eq(payRuns.businessId, businessId), eq(payRuns.id, payRunId)));
      return row ? (await loadRuns(db, [row]))[0] : null;
    }),
    findPayRunByClientKey: guarded(database, async (db, businessId: BusinessId, clientKey: string) => {
      const [row] = await db.select().from(payRuns).where(and(eq(payRuns.businessId, businessId), eq(payRuns.clientKey, clientKey)));
      return row ? (await loadRuns(db, [row]))[0] : null;
    }),
    listPayRuns: guarded(database, async (db, businessId: BusinessId, filter: PayRunFilter = {}) => {
      const conditions = [eq(payRuns.businessId, businessId)];
      if (filter.period) conditions.push(eq(payRuns.period, filter.period));
      if (filter.status) conditions.push(eq(payRuns.status, filter.status));
      return loadRuns(db, await db.select().from(payRuns).where(and(...conditions)).orderBy(asc(payRuns.period), asc(payRuns.createdAt), asc(payRuns.id)));
    }),
    findImportedRun: guarded(database, async (db, businessId: BusinessId, importChecksum: string) => {
      const [row] = await db.select().from(payRuns).where(and(eq(payRuns.businessId, businessId), eq(payRuns.importChecksum, importChecksum)));
      return row ? (await loadRuns(db, [row]))[0] : null;
    }),
  };
}
