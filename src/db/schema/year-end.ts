import { randomUUID } from "node:crypto";

import { sql } from "drizzle-orm";
import { boolean, check, date, foreignKey, index, jsonb, numeric, pgTable, text, timestamp, uniqueIndex } from "drizzle-orm/pg-core";

import { businessesReference } from "./businesses";
import { invoices } from "./invoices";
import { journalEntries } from "./ledger";
import { memberships } from "./memberships";
import { financialYears } from "./money-movements";

/** One row per capital allowance pool and financial year. */
export const allowancePools = pgTable(
  "allowance_pools",
  {
    id: text("id").primaryKey().$defaultFn(() => randomUUID()),
    businessId: text("business_id").notNull().references(() => businessesReference.id),
    financialYearId: text("financial_year_id").notNull(),
    poolKey: text("pool_key").notNull(),
    label: text("label").notNull(),
    broughtForward: numeric("brought_forward", { precision: 14, scale: 2 }).notNull().default("0"),
    additions: numeric("additions", { precision: 14, scale: 2 }).notNull().default("0"),
    disposalProceeds: numeric("disposal_proceeds", { precision: 14, scale: 2 }).notNull().default("0"),
    allowanceClaimed: numeric("allowance_claimed", { precision: 14, scale: 2 }).notNull().default("0"),
    balancingCharge: numeric("balancing_charge", { precision: 14, scale: 2 }).notNull().default("0"),
    carriedForward: numeric("carried_forward", { precision: 14, scale: 2 }).notNull().default("0"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex("allowance_pools_business_id_unique").on(table.businessId, table.id),
    uniqueIndex("allowance_pools_year_pool_unique").on(table.businessId, table.financialYearId, table.poolKey),
    foreignKey({ columns: [table.businessId, table.financialYearId], foreignColumns: [financialYears.businessId, financialYears.id], name: "allowance_pools_year_fk" }),
    check("allowance_pools_pool_key_check", sql`char_length(${table.poolKey}) BETWEEN 1 AND 100`),
    check("allowance_pools_label_check", sql`char_length(${table.label}) BETWEEN 1 AND 100`),
  ],
);

export const assets = pgTable(
  "assets",
  {
    id: text("id").primaryKey().$defaultFn(() => randomUUID()),
    businessId: text("business_id").notNull().references(() => businessesReference.id),
    description: text("description").notNull(),
    acquiredOn: date("acquired_on", { mode: "string" }).notNull(),
    cost: numeric("cost", { precision: 14, scale: 2 }).notNull(),
    poolKey: text("pool_key").notNull().default("general"),
    isCar: boolean("is_car").notNull().default(false),
    privateUsePercent: numeric("private_use_percent", { precision: 5, scale: 2 }).notNull().default("0"),
    depreciationRate: numeric("depreciation_rate", { precision: 7, scale: 4 }),
    sourceInvoiceId: text("source_invoice_id"),
    disposedOn: date("disposed_on", { mode: "string" }),
    disposalProceeds: numeric("disposal_proceeds", { precision: 14, scale: 2 }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex("assets_business_id_unique").on(table.businessId, table.id),
    index("assets_business_acquired_idx").on(table.businessId, table.acquiredOn),
    foreignKey({ columns: [table.businessId, table.sourceInvoiceId], foreignColumns: [invoices.businessId, invoices.id], name: "assets_source_invoice_fk" }),
    check("assets_description_check", sql`char_length(${table.description}) BETWEEN 1 AND 200`),
    check("assets_cost_check", sql`${table.cost} > 0`),
    check("assets_pool_key_check", sql`char_length(${table.poolKey}) BETWEEN 1 AND 100`),
    check("assets_private_use_check", sql`${table.privateUsePercent} BETWEEN 0 AND 100`),
    check("assets_depreciation_rate_check", sql`${table.depreciationRate} IS NULL OR ${table.depreciationRate} >= 0`),
    check("assets_disposal_check", sql`(${table.disposedOn} IS NULL) = (${table.disposalProceeds} IS NULL)`),
    check("assets_disposal_date_check", sql`${table.disposedOn} IS NULL OR ${table.disposedOn} >= ${table.acquiredOn}`),
  ],
);

export const assetEvents = pgTable(
  "asset_events",
  {
    id: text("id").primaryKey().$defaultFn(() => randomUUID()),
    businessId: text("business_id").notNull().references(() => businessesReference.id),
    assetId: text("asset_id").notNull(),
    eventType: text("event_type").notNull(),
    eventDate: date("event_date", { mode: "string" }).notNull(),
    amount: numeric("amount", { precision: 14, scale: 2 }).notNull().default("0"),
    journalEntryId: text("journal_entry_id"),
    note: text("note"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index("asset_events_asset_idx").on(table.businessId, table.assetId, table.eventDate),
    foreignKey({ columns: [table.businessId, table.assetId], foreignColumns: [assets.businessId, assets.id], name: "asset_events_asset_fk" }),
    foreignKey({ columns: [table.businessId, table.journalEntryId], foreignColumns: [journalEntries.businessId, journalEntries.id], name: "asset_events_entry_fk" }),
    check("asset_events_type_check", sql`${table.eventType} IN ('acquired', 'depreciation', 'disposal', 'adjustment')`),
  ],
);

/**
 * The close questions of a financial year and their answers. The approved year's snapshot is a row here
 * (question_key 'year_snapshot') with its hash; reopening the year stamps invalidatedAt.
 */
export const yearEndAnswers = pgTable(
  "year_end_answers",
  {
    id: text("id").primaryKey().$defaultFn(() => randomUUID()),
    businessId: text("business_id").notNull().references(() => businessesReference.id),
    financialYearId: text("financial_year_id").notNull(),
    questionKey: text("question_key").notNull(),
    answer: jsonb("answer"),
    note: text("note"),
    sha256: text("sha256"),
    answeredBy: text("answered_by"),
    answeredAt: timestamp("answered_at", { withTimezone: true }).notNull().defaultNow(),
    invalidatedAt: timestamp("invalidated_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex("year_end_answers_business_id_unique").on(table.businessId, table.id),
    uniqueIndex("year_end_answers_year_question_unique").on(table.businessId, table.financialYearId, table.questionKey),
    foreignKey({ columns: [table.businessId, table.financialYearId], foreignColumns: [financialYears.businessId, financialYears.id], name: "year_end_answers_year_fk" }),
    foreignKey({ columns: [table.answeredBy, table.businessId], foreignColumns: [memberships.userId, memberships.businessId], name: "year_end_answers_answerer_fk" }),
    check("year_end_answers_question_check", sql`char_length(${table.questionKey}) BETWEEN 1 AND 100`),
    check("year_end_answers_sha256_check", sql`${table.sha256} IS NULL OR ${table.sha256} ~ '^[0-9a-f]{64}$'`),
  ],
);

export type AllowancePoolRow = typeof allowancePools.$inferSelect;
export type AssetRow = typeof assets.$inferSelect;
export type AssetEventRow = typeof assetEvents.$inferSelect;
export type YearEndAnswerRow = typeof yearEndAnswers.$inferSelect;
