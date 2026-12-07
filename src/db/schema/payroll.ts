import { randomUUID } from "node:crypto";

import { sql } from "drizzle-orm";
import { boolean, check, date, foreignKey, index, integer, jsonb, numeric, pgTable, text, timestamp, unique, uniqueIndex } from "drizzle-orm/pg-core";

import { businessesReference } from "./businesses";
import { memberships } from "./memberships";

/** tinEncrypted and socialSecurityNumberEncrypted hold ciphertext from encryptIdentifier(); never plain text. */
export const employees = pgTable(
  "employees",
  {
    id: text("id").primaryKey().$defaultFn(() => randomUUID()),
    businessId: text("business_id").notNull().references(() => businessesReference.id),
    fullName: text("full_name").notNull(),
    tinEncrypted: text("tin_encrypted"),
    socialSecurityNumberEncrypted: text("social_security_number_encrypted"),
    payBasis: text("pay_basis").notNull().default("salary"),
    monthlySalary: numeric("monthly_salary", { precision: 14, scale: 2 }),
    hourlyRate: numeric("hourly_rate", { precision: 14, scale: 2 }),
    paymentMethod: text("payment_method").notNull().default("bank_transfer"),
    itisRate: numeric("itis_rate", { precision: 7, scale: 4 }),
    itisNoticeDate: date("itis_notice_date", { mode: "string" }),
    employmentType: text("employment_type").notNull().default("employed"),
    exemptIdEncrypted: text("exempt_id_encrypted"),
    contractType: text("contract_type").notNull().default("full_time"),
    weeklyHours: numeric("weekly_hours", { precision: 5, scale: 2 }),
    registrationCard: text("registration_card"),
    housingStatus: text("housing_status"),
    usesLicensedPermission: boolean("uses_licensed_permission").notNull().default(false),
    isDirector: boolean("is_director").notNull().default(false),
    shareholdingPercent: numeric("shareholding_percent", { precision: 5, scale: 2 }).notNull().default("0"),
    startDate: date("start_date", { mode: "string" }),
    endDate: date("end_date", { mode: "string" }),
    isActive: boolean("is_active").notNull().default(true),
    clientKey: text("client_key"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex("employees_business_id_unique").on(table.businessId, table.id),
    unique("employees_business_client_key_unique").on(table.businessId, table.clientKey),
    check("employees_client_key_check", sql`${table.clientKey} IS NULL OR char_length(${table.clientKey}) BETWEEN 1 AND 110`),
    check("employees_name_check", sql`char_length(${table.fullName}) BETWEEN 1 AND 200`),
    check("employees_pay_basis_check", sql`${table.payBasis} IN ('salary', 'hourly')`),
    check("employees_payment_method_check", sql`${table.paymentMethod} IN ('bank_transfer', 'cash', 'cheque')`),
    check("employees_employment_type_check", sql`${table.employmentType} IN ('employed', 'subcontractor', 'exempt_subcontractor')`),
    check("employees_contract_type_check", sql`${table.contractType} IN ('full_time', 'part_time', 'zero_hours')`),
    check("employees_itis_rate_check", sql`${table.itisRate} IS NULL OR (${table.itisRate} >= 0 AND ${table.itisRate} <= 1)`),
    check("employees_shareholding_check", sql`${table.shareholdingPercent} BETWEEN 0 AND 100`),
    check("employees_dates_check", sql`${table.endDate} IS NULL OR ${table.startDate} IS NULL OR ${table.endDate} >= ${table.startDate}`),
  ],
);

/** period is "YYYY-MM". */
export const payRuns = pgTable(
  "pay_runs",
  {
    id: text("id").primaryKey().$defaultFn(() => randomUUID()),
    businessId: text("business_id").notNull().references(() => businessesReference.id),
    period: text("period").notNull(),
    runDate: date("run_date", { mode: "string" }).notNull(),
    source: text("source").notNull().default("calculated"),
    importChecksum: text("import_checksum"),
    status: text("status").notNull().default("draft"),
    grossTotal: numeric("gross_total", { precision: 14, scale: 2 }).notNull().default("0"),
    itisTotal: numeric("itis_total", { precision: 14, scale: 2 }).notNull().default("0"),
    primaryTotal: numeric("primary_total", { precision: 14, scale: 2 }).notNull().default("0"),
    secondaryTotal: numeric("secondary_total", { precision: 14, scale: 2 }).notNull().default("0"),
    netTotal: numeric("net_total", { precision: 14, scale: 2 }).notNull().default("0"),
    postedAt: timestamp("posted_at", { withTimezone: true }),
    clientKey: text("client_key"),
    createdBy: text("created_by"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex("pay_runs_business_id_unique").on(table.businessId, table.id),
    unique("pay_runs_business_client_key_unique").on(table.businessId, table.clientKey),
    check("pay_runs_client_key_check", sql`${table.clientKey} IS NULL OR char_length(${table.clientKey}) BETWEEN 1 AND 110`),
    index("pay_runs_business_period_idx").on(table.businessId, table.period),
    uniqueIndex("pay_runs_business_import_checksum_unique").on(table.businessId, table.importChecksum).where(sql`${table.importChecksum} IS NOT NULL`),
    foreignKey({ columns: [table.createdBy, table.businessId], foreignColumns: [memberships.userId, memberships.businessId], name: "pay_runs_creator_fk" }),
    check("pay_runs_period_check", sql`${table.period} ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'`),
    check("pay_runs_source_check", sql`${table.source} IN ('calculated', 'imported')`),
    check("pay_runs_status_check", sql`${table.status} IN ('draft', 'posted', 'void')`),
  ],
);

export const payLines = pgTable(
  "pay_lines",
  {
    id: text("id").primaryKey().$defaultFn(() => randomUUID()),
    businessId: text("business_id").notNull().references(() => businessesReference.id),
    payRunId: text("pay_run_id").notNull(),
    employeeId: text("employee_id").notNull(),
    hours: numeric("hours", { precision: 8, scale: 2 }),
    gross: numeric("gross", { precision: 14, scale: 2 }).notNull(),
    itis: numeric("itis", { precision: 14, scale: 2 }).notNull().default("0"),
    primaryContribution: numeric("primary_contribution", { precision: 14, scale: 2 }).notNull().default("0"),
    secondaryContribution: numeric("secondary_contribution", { precision: 14, scale: 2 }).notNull().default("0"),
    net: numeric("net", { precision: 14, scale: 2 }).notNull(),
    itisRate: numeric("itis_rate", { precision: 7, scale: 4 }),
    socialSecurityPay: numeric("social_security_pay", { precision: 14, scale: 2 }).notNull().default("0"),
    contributionClass: text("contribution_class").notNull().default("class_1"),
    warnings: jsonb("warnings").notNull().default([]),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex("pay_lines_run_employee_unique").on(table.payRunId, table.employeeId),
    foreignKey({ columns: [table.businessId, table.payRunId], foreignColumns: [payRuns.businessId, payRuns.id], name: "pay_lines_run_fk" }),
    foreignKey({ columns: [table.businessId, table.employeeId], foreignColumns: [employees.businessId, employees.id], name: "pay_lines_employee_fk" }),
    check("pay_lines_contribution_class_check", sql`${table.contributionClass} IN ('class_1', 'class_2')`),
    check("pay_lines_amounts_check", sql`${table.gross} >= 0 AND ${table.itis} >= 0 AND ${table.primaryContribution} >= 0 AND ${table.secondaryContribution} >= 0`),
  ],
);

export const benefitsInKind = pgTable(
  "benefits_in_kind",
  {
    id: text("id").primaryKey().$defaultFn(() => randomUUID()),
    businessId: text("business_id").notNull().references(() => businessesReference.id),
    employeeId: text("employee_id").notNull(),
    benefitYear: integer("benefit_year").notNull(),
    kind: text("kind").notNull(),
    description: text("description"),
    amount: numeric("amount", { precision: 14, scale: 2 }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index("benefits_in_kind_business_year_idx").on(table.businessId, table.benefitYear),
    foreignKey({ columns: [table.businessId, table.employeeId], foreignColumns: [employees.businessId, employees.id], name: "benefits_in_kind_employee_fk" }),
    check("benefits_in_kind_year_check", sql`${table.benefitYear} BETWEEN 2000 AND 2200`),
    check("benefits_in_kind_kind_check", sql`char_length(${table.kind}) BETWEEN 1 AND 100`),
    check("benefits_in_kind_amount_check", sql`${table.amount} >= 0`),
  ],
);

export type EmployeeRow = typeof employees.$inferSelect;
export type PayRunRow = typeof payRuns.$inferSelect;
export type PayLineRow = typeof payLines.$inferSelect;
export type BenefitInKindRow = typeof benefitsInKind.$inferSelect;
