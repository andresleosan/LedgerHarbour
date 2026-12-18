import { randomUUID } from "node:crypto";

import { sql } from "drizzle-orm";
import { boolean, check, date, foreignKey, index, integer, jsonb, numeric, pgTable, text, timestamp, uniqueIndex } from "drizzle-orm/pg-core";

import { accountHeadings } from "./account-headings";
import { businessesReference } from "./businesses";
import { documents } from "./documents";
import { accounts } from "./ledger";
import { memberships } from "./memberships";
import { moneyAccounts, movements } from "./money-movements";
import { contacts } from "./purchases";

const GST_TREATMENTS = sql.raw("'standard', 'zero_rated', 'exempt', 'outside_scope', 'import_goods', 'reverse_charge_services', 'ise_supply', 'unregistered_supplier'");

/**
 * Coverage and balances of one imported statement. Overlapping periods are allowed (a later import may repeat lines).
 * Migration 0016 also adds movements.kind, statement_period_id and coded_by_rule_id and movements_business_id_unique;
 * those are declared on the movements table in money-movements.ts.
 */
export const statementPeriods = pgTable(
  "statement_periods",
  {
    id: text("id").primaryKey().$defaultFn(() => randomUUID()),
    businessId: text("business_id").notNull().references(() => businessesReference.id),
    moneyAccountId: text("money_account_id").notNull(),
    periodStart: date("period_start", { mode: "string" }).notNull(),
    periodEnd: date("period_end", { mode: "string" }).notNull(),
    openingBalance: numeric("opening_balance", { precision: 14, scale: 2 }),
    closingBalance: numeric("closing_balance", { precision: 14, scale: 2 }),
    noActivity: boolean("no_activity").notNull().default(false),
    status: text("status").notNull().default("open"),
    reconciledAt: timestamp("reconciled_at", { withTimezone: true }),
    reconciledBy: text("reconciled_by"),
    documentId: text("document_id"),
    sourceFileName: text("source_file_name"),
    createdBy: text("created_by"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex("statement_periods_business_id_unique").on(table.businessId, table.id),
    uniqueIndex("statement_periods_account_range_unique").on(table.businessId, table.moneyAccountId, table.periodStart, table.periodEnd),
    index("statement_periods_account_idx").on(table.businessId, table.moneyAccountId, table.periodStart),
    foreignKey({ columns: [table.businessId, table.moneyAccountId], foreignColumns: [moneyAccounts.businessId, moneyAccounts.id], name: "statement_periods_account_fk" }),
    foreignKey({ columns: [table.businessId, table.documentId], foreignColumns: [documents.businessId, documents.id], name: "statement_periods_document_fk" }),
    foreignKey({ columns: [table.reconciledBy, table.businessId], foreignColumns: [memberships.userId, memberships.businessId], name: "statement_periods_reconciler_fk" }),
    foreignKey({ columns: [table.createdBy, table.businessId], foreignColumns: [memberships.userId, memberships.businessId], name: "statement_periods_creator_fk" }),
    check("statement_periods_dates_check", sql`${table.periodEnd} >= ${table.periodStart}`),
    check("statement_periods_status_check", sql`${table.status} IN ('open', 'reconciled')`),
    check("statement_periods_reconciled_check", sql`(${table.status} = 'reconciled') = (${table.reconciledAt} IS NOT NULL)`),
  ],
);

/** A saved rule: description contains text, direction, optional account/contact, then a heading or chart account. */
export const codingRules = pgTable(
  "coding_rules",
  {
    id: text("id").primaryKey().$defaultFn(() => randomUUID()),
    businessId: text("business_id").notNull().references(() => businessesReference.id),
    descriptionContains: text("description_contains").notNull(),
    direction: text("direction").notNull().default("any"),
    moneyAccountId: text("money_account_id"),
    contactId: text("contact_id"),
    headingId: text("heading_id"),
    accountId: text("account_id"),
    gstTreatment: text("gst_treatment"),
    priority: integer("priority").notNull().default(0),
    isActive: boolean("is_active").notNull().default(true),
    deactivatedAt: timestamp("deactivated_at", { withTimezone: true }),
    createdBy: text("created_by"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex("coding_rules_business_id_unique").on(table.businessId, table.id),
    index("coding_rules_business_active_idx").on(table.businessId, table.isActive, table.priority),
    foreignKey({ columns: [table.businessId, table.moneyAccountId], foreignColumns: [moneyAccounts.businessId, moneyAccounts.id], name: "coding_rules_account_fk" }),
    foreignKey({ columns: [table.businessId, table.contactId], foreignColumns: [contacts.businessId, contacts.id], name: "coding_rules_contact_fk" }),
    foreignKey({ columns: [table.businessId, table.headingId], foreignColumns: [accountHeadings.businessId, accountHeadings.id], name: "coding_rules_heading_fk" }),
    foreignKey({ columns: [table.businessId, table.accountId], foreignColumns: [accounts.businessId, accounts.id], name: "coding_rules_chart_account_fk" }),
    foreignKey({ columns: [table.createdBy, table.businessId], foreignColumns: [memberships.userId, memberships.businessId], name: "coding_rules_creator_fk" }),
    check("coding_rules_description_check", sql`char_length(${table.descriptionContains}) BETWEEN 1 AND 200`),
    check("coding_rules_direction_check", sql`${table.direction} IN ('in', 'out', 'any')`),
    check("coding_rules_target_check", sql`${table.headingId} IS NOT NULL OR ${table.accountId} IS NOT NULL`),
    check("coding_rules_gst_treatment_check", sql`${table.gstTreatment} IS NULL OR ${table.gstTreatment} IN (${GST_TREATMENTS})`),
    check("coding_rules_deactivated_check", sql`${table.isActive} OR ${table.deactivatedAt} IS NOT NULL`),
  ],
);

/** Part of a movement that settles an open item (invoice, takings, payroll, loan...). accountKey is an AccountKey, unconstrained. */
export const allocations = pgTable(
  "allocations",
  {
    id: text("id").primaryKey().$defaultFn(() => randomUUID()),
    businessId: text("business_id").notNull().references(() => businessesReference.id),
    movementId: text("movement_id").notNull(),
    source: text("source").notNull(),
    itemId: text("item_id").notNull(),
    accountKey: text("account_key").notNull(),
    contactId: text("contact_id"),
    amount: numeric("amount", { precision: 14, scale: 2 }).notNull(),
    allocationDate: date("allocation_date", { mode: "string" }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex("allocations_business_id_unique").on(table.businessId, table.id),
    uniqueIndex("allocations_movement_item_unique").on(table.businessId, table.movementId, table.source, table.itemId, table.accountKey),
    index("allocations_item_idx").on(table.businessId, table.source, table.itemId),
    index("allocations_movement_idx").on(table.businessId, table.movementId),
    foreignKey({ columns: [table.businessId, table.movementId], foreignColumns: [movements.businessId, movements.id], name: "allocations_movement_fk" }),
    check("allocations_source_check", sql`char_length(${table.source}) BETWEEN 1 AND 100`),
    check("allocations_item_id_check", sql`char_length(${table.itemId}) BETWEEN 1 AND 200`),
    check("allocations_amount_check", sql`${table.amount} <> 0`),
  ],
);

export const loans = pgTable(
  "loans",
  {
    id: text("id").primaryKey().$defaultFn(() => randomUUID()),
    businessId: text("business_id").notNull().references(() => businessesReference.id),
    lender: text("lender").notNull(),
    contactId: text("contact_id"),
    principal: numeric("principal", { precision: 14, scale: 2 }).notNull(),
    drawnOn: date("drawn_on", { mode: "string" }).notNull(),
    interestRate: numeric("interest_rate", { precision: 7, scale: 4 }),
    documentId: text("document_id"),
    isActive: boolean("is_active").notNull().default(true),
    closedOn: date("closed_on", { mode: "string" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex("loans_business_id_unique").on(table.businessId, table.id),
    foreignKey({ columns: [table.businessId, table.contactId], foreignColumns: [contacts.businessId, contacts.id], name: "loans_contact_fk" }),
    foreignKey({ columns: [table.businessId, table.documentId], foreignColumns: [documents.businessId, documents.id], name: "loans_document_fk" }),
    check("loans_lender_check", sql`char_length(${table.lender}) BETWEEN 1 AND 200`),
    check("loans_principal_check", sql`${table.principal} > 0`),
    check("loans_interest_rate_check", sql`${table.interestRate} IS NULL OR ${table.interestRate} >= 0`),
    check("loans_closed_check", sql`${table.closedOn} IS NULL OR ${table.closedOn} >= ${table.drawnOn}`),
  ],
);

export type StatementPeriodRow = typeof statementPeriods.$inferSelect;
export type CodingRuleRow = typeof codingRules.$inferSelect;
export type AllocationRow = typeof allocations.$inferSelect;
export type LoanRow = typeof loans.$inferSelect;

/** LH-080 (0026): a statement PDF read by the switchable reader, waiting as a proposal until the owner confirms or discards it. */
export const statementReadings = pgTable(
  "statement_readings",
  {
    id: text("id").primaryKey().$defaultFn(() => randomUUID()),
    businessId: text("business_id").notNull().references(() => businessesReference.id),
    documentId: text("document_id").notNull(),
    sha256: text("sha256").notNull(),
    status: text("status").notNull().default("reading"),
    attempts: integer("attempts").notNull().default(0),
    reading: jsonb("reading"),
    accountNumberEncrypted: text("account_number_encrypted"),
    corrections: jsonb("corrections").notNull().default([]),
    failure: text("failure"),
    moneyAccountId: text("money_account_id"),
    statementPeriodId: text("statement_period_id"),
    createdBy: text("created_by").notNull(),
    startedAt: timestamp("started_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex("statement_readings_business_id_unique").on(table.businessId, table.id),
    index("statement_readings_business_created_idx").on(table.businessId, table.createdAt),
    uniqueIndex("statement_readings_live_file_unique").on(table.businessId, table.sha256).where(sql`status IN ('reading', 'ready', 'confirming', 'confirmed')`),
    foreignKey({ columns: [table.businessId, table.documentId], foreignColumns: [documents.businessId, documents.id], name: "statement_readings_document_fk" }),
    foreignKey({ columns: [table.businessId, table.moneyAccountId], foreignColumns: [moneyAccounts.businessId, moneyAccounts.id], name: "statement_readings_account_fk" }),
    foreignKey({ columns: [table.businessId, table.statementPeriodId], foreignColumns: [statementPeriods.businessId, statementPeriods.id], name: "statement_readings_period_fk" }),
    foreignKey({ columns: [table.createdBy, table.businessId], foreignColumns: [memberships.userId, memberships.businessId], name: "statement_readings_creator_fk" }),
    check("statement_readings_status_check", sql`${table.status} IN ('reading', 'ready', 'failed', 'confirming', 'confirmed', 'discarded')`),
    check("statement_readings_attempts_check", sql`${table.attempts} BETWEEN 0 AND 3`),
    check("statement_readings_sha256_check", sql`${table.sha256} ~ '^[0-9a-f]{64}$'`),
    check("statement_readings_confirmed_check", sql`(${table.status} = 'confirmed') = (${table.statementPeriodId} IS NOT NULL)`),
  ],
);
