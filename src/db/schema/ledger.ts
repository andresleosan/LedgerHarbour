import { randomUUID } from "node:crypto";

import { sql } from "drizzle-orm";
import { boolean, check, date, foreignKey, index, integer, numeric, pgTable, text, timestamp, uniqueIndex } from "drizzle-orm/pg-core";

import { accountHeadings } from "./account-headings";
import { businessesReference } from "./businesses";
import { documents } from "./documents";
import { memberships } from "./memberships";

const GST_TREATMENTS = sql.raw("'standard', 'zero_rated', 'exempt', 'outside_scope', 'import_goods', 'reverse_charge_services', 'ise_supply', 'unregistered_supplier'");
const SOURCE_KINDS = sql.raw("'purchase_invoice', 'movement', 'transfer', 'sales_invoice', 'sales_credit_note', 'takings', 'settlement', 'bad_debt', 'bad_debt_relief', 'input_gst_reversal', 'gst_correction', 'pay_run', 'adjustment', 'opening_position', 'accrual', 'prepayment', 'stock', 'depreciation', 'private_use'");

/** A business's chart of accounts. `key` is the AccountKey the ledger posts against ("bank:<id>", "expense.motor"). */
export const accounts = pgTable(
  "accounts",
  {
    id: text("id").primaryKey().$defaultFn(() => randomUUID()),
    businessId: text("business_id").notNull().references(() => businessesReference.id),
    key: text("key").notNull(),
    name: text("name").notNull(),
    type: text("type").notNull(),
    reportLine: text("report_line").notNull(),
    selfEmploymentField: integer("self_employment_field"),
    defaultGstTreatment: text("default_gst_treatment").notNull().default("outside_scope"),
    taxTreatment: text("tax_treatment").notNull().default("allowable"),
    parentKey: text("parent_key"),
    isSystem: boolean("is_system").notNull().default(false),
    isActive: boolean("is_active").notNull().default(true),
    sortOrder: integer("sort_order").notNull().default(0),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex("accounts_business_id_unique").on(table.businessId, table.id),
    uniqueIndex("accounts_business_key_unique").on(table.businessId, table.key),
    foreignKey({ columns: [table.businessId, table.parentKey], foreignColumns: [table.businessId, table.key], name: "accounts_parent_fk" }),
    check("accounts_key_check", sql`char_length(${table.key}) BETWEEN 1 AND 100`),
    check("accounts_name_check", sql`char_length(${table.name}) BETWEEN 1 AND 100`),
    check("accounts_type_check", sql`${table.type} IN ('income', 'cost_of_sales', 'expense', 'asset', 'liability', 'equity')`),
    check("accounts_self_employment_field_check", sql`${table.selfEmploymentField} IS NULL OR ${table.selfEmploymentField} > 0`),
    check("accounts_default_gst_treatment_check", sql`${table.defaultGstTreatment} IN (${GST_TREATMENTS})`),
    check("accounts_tax_treatment_check", sql`${table.taxTreatment} IN ('allowable', 'not_allowable', 'part_private', 'capital')`),
  ],
);

export const headingAccountMap = pgTable(
  "heading_account_map",
  {
    id: text("id").primaryKey().$defaultFn(() => randomUUID()),
    businessId: text("business_id").notNull().references(() => businessesReference.id),
    headingId: text("heading_id").notNull(),
    accountId: text("account_id").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex("heading_account_map_heading_unique").on(table.businessId, table.headingId),
    foreignKey({ columns: [table.businessId, table.headingId], foreignColumns: [accountHeadings.businessId, accountHeadings.id], name: "heading_account_map_heading_fk" }),
    foreignKey({ columns: [table.businessId, table.accountId], foreignColumns: [accounts.businessId, accounts.id], name: "heading_account_map_account_fk" }),
  ],
);

/** Append-only. `postingKey` is `${sourceKind}:${sourceId}:${version}` and unique per business; a reversal sets reversesEntryId. */
export const journalEntries = pgTable(
  "journal_entries",
  {
    id: text("id").primaryKey().$defaultFn(() => randomUUID()),
    businessId: text("business_id").notNull().references(() => businessesReference.id),
    sourceKind: text("source_kind").notNull(),
    sourceId: text("source_id").notNull(),
    version: integer("version").notNull().default(1),
    postingKey: text("posting_key").notNull(),
    reversesEntryId: text("reverses_entry_id"),
    entryDate: date("entry_date", { mode: "string" }).notNull(),
    narrative: text("narrative").notNull(),
    documentId: text("document_id"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex("journal_entries_business_id_unique").on(table.businessId, table.id),
    uniqueIndex("journal_entries_posting_key_unique").on(table.businessId, table.postingKey),
    uniqueIndex("journal_entries_one_reversal_unique").on(table.businessId, table.reversesEntryId).where(sql`reverses_entry_id IS NOT NULL`),
    index("journal_entries_source_idx").on(table.businessId, table.sourceKind, table.sourceId),
    index("journal_entries_date_idx").on(table.businessId, table.entryDate),
    foreignKey({ columns: [table.businessId, table.reversesEntryId], foreignColumns: [table.businessId, table.id], name: "journal_entries_reverses_fk" }),
    foreignKey({ columns: [table.businessId, table.documentId], foreignColumns: [documents.businessId, documents.id], name: "journal_entries_document_fk" }),
    check("journal_entries_source_kind_check", sql`${table.sourceKind} IN (${SOURCE_KINDS})`),
    check("journal_entries_source_id_check", sql`char_length(${table.sourceId}) BETWEEN 1 AND 200`),
    check("journal_entries_version_check", sql`${table.version} >= 1`),
    check("journal_entries_posting_key_check", sql`char_length(${table.postingKey}) BETWEEN 1 AND 500`),
    check("journal_entries_reverses_self_check", sql`${table.reversesEntryId} IS NULL OR ${table.reversesEntryId} <> ${table.id}`),
    check("journal_entries_narrative_check", sql`char_length(${table.narrative}) BETWEEN 1 AND 500`),
  ],
);

/** Exactly one of debit and credit is non-zero. The contact foreign key is added by migration 0015. */
export const journalLines = pgTable(
  "journal_lines",
  {
    id: text("id").primaryKey().$defaultFn(() => randomUUID()),
    businessId: text("business_id").notNull().references(() => businessesReference.id),
    entryId: text("entry_id").notNull(),
    lineNo: integer("line_no").notNull(),
    accountKey: text("account_key").notNull(),
    debit: numeric("debit", { precision: 14, scale: 2 }).notNull().default("0"),
    credit: numeric("credit", { precision: 14, scale: 2 }).notNull().default("0"),
    contactId: text("contact_id"),
    gstTreatment: text("gst_treatment"),
    gstSide: text("gst_side"),
    memo: text("memo"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex("journal_lines_entry_line_unique").on(table.entryId, table.lineNo),
    index("journal_lines_account_idx").on(table.businessId, table.accountKey),
    index("journal_lines_entry_idx").on(table.businessId, table.entryId),
    foreignKey({ columns: [table.businessId, table.entryId], foreignColumns: [journalEntries.businessId, journalEntries.id], name: "journal_lines_entry_fk" }),
    foreignKey({ columns: [table.businessId, table.accountKey], foreignColumns: [accounts.businessId, accounts.key], name: "journal_lines_account_fk" }),
    check("journal_lines_line_no_check", sql`${table.lineNo} >= 1`),
    check("journal_lines_one_side_check", sql`(${table.debit} > 0 AND ${table.credit} = 0) OR (${table.credit} > 0 AND ${table.debit} = 0)`),
    check("journal_lines_gst_treatment_check", sql`${table.gstTreatment} IS NULL OR ${table.gstTreatment} IN (${GST_TREATMENTS})`),
    check("journal_lines_gst_side_check", sql`${table.gstSide} IS NULL OR ${table.gstSide} IN ('sale', 'purchase')`),
  ],
);

/** A lock is never deleted: unlocking stamps unlockedAt, unlockReason and unlockedBy. */
export const periodLocks = pgTable(
  "period_locks",
  {
    id: text("id").primaryKey().$defaultFn(() => randomUUID()),
    businessId: text("business_id").notNull().references(() => businessesReference.id),
    fromDate: date("from_date", { mode: "string" }).notNull(),
    toDate: date("to_date", { mode: "string" }).notNull(),
    kind: text("kind").notNull(),
    reason: text("reason").notNull(),
    lockedBy: text("locked_by").notNull(),
    lockedAt: timestamp("locked_at", { withTimezone: true }).notNull().defaultNow(),
    unlockedAt: timestamp("unlocked_at", { withTimezone: true }),
    unlockReason: text("unlock_reason"),
    unlockedBy: text("unlocked_by"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex("period_locks_business_id_unique").on(table.businessId, table.id),
    index("period_locks_active_idx").on(table.businessId, table.fromDate, table.toDate).where(sql`unlocked_at IS NULL`),
    foreignKey({ columns: [table.lockedBy, table.businessId], foreignColumns: [memberships.userId, memberships.businessId], name: "period_locks_locker_fk" }),
    foreignKey({ columns: [table.unlockedBy, table.businessId], foreignColumns: [memberships.userId, memberships.businessId], name: "period_locks_unlocker_fk" }),
    check("period_locks_dates_check", sql`${table.toDate} >= ${table.fromDate}`),
    check("period_locks_kind_check", sql`${table.kind} IN ('month', 'gst_period', 'year')`),
    check("period_locks_reason_check", sql`char_length(${table.reason}) BETWEEN 1 AND 500`),
    check("period_locks_unlock_consistency_check", sql`(${table.unlockedAt} IS NULL AND ${table.unlockReason} IS NULL AND ${table.unlockedBy} IS NULL) OR (${table.unlockedAt} IS NOT NULL AND ${table.unlockReason} IS NOT NULL AND ${table.unlockedBy} IS NOT NULL)`),
  ],
);

export type AccountRow = typeof accounts.$inferSelect;
export type HeadingAccountMapRow = typeof headingAccountMap.$inferSelect;
export type JournalEntryRow = typeof journalEntries.$inferSelect;
export type JournalLineRow = typeof journalLines.$inferSelect;
export type PeriodLockRow = typeof periodLocks.$inferSelect;
