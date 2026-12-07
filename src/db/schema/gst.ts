import { randomUUID } from "node:crypto";

import { sql } from "drizzle-orm";
import { check, date, foreignKey, index, integer, jsonb, numeric, pgTable, text, timestamp, unique, uniqueIndex } from "drizzle-orm/pg-core";

import { businessesReference } from "./businesses";
import { journalEntries } from "./ledger";
import { memberships } from "./memberships";

/** A correction to a filed return: carried to the current return (route current_return) or reported to Revenue Jersey. */
export const gstAdjustments = pgTable(
  "gst_adjustments",
  {
    id: text("id").primaryKey().$defaultFn(() => randomUUID()),
    businessId: text("business_id").notNull().references(() => businessesReference.id),
    originalPeriodFrom: date("original_period_from", { mode: "string" }).notNull(),
    originalPeriodTo: date("original_period_to", { mode: "string" }).notNull(),
    description: text("description").notNull(),
    gstEffect: numeric("gst_effect", { precision: 14, scale: 2 }).notNull(),
    box: integer("box"),
    route: text("route").notNull(),
    carriedPeriodFrom: date("carried_period_from", { mode: "string" }),
    carriedPeriodTo: date("carried_period_to", { mode: "string" }),
    disclosure: jsonb("disclosure").notNull().default({}),
    reportedOn: date("reported_on", { mode: "string" }),
    journalEntryId: text("journal_entry_id"),
    clientKey: text("client_key"),
    createdBy: text("created_by"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex("gst_adjustments_business_id_unique").on(table.businessId, table.id),
    unique("gst_adjustments_business_client_key_unique").on(table.businessId, table.clientKey),
    check("gst_adjustments_client_key_check", sql`${table.clientKey} IS NULL OR char_length(${table.clientKey}) BETWEEN 1 AND 110`),
    index("gst_adjustments_business_carried_idx").on(table.businessId, table.carriedPeriodFrom),
    foreignKey({ columns: [table.businessId, table.journalEntryId], foreignColumns: [journalEntries.businessId, journalEntries.id], name: "gst_adjustments_entry_fk" }),
    foreignKey({ columns: [table.createdBy, table.businessId], foreignColumns: [memberships.userId, memberships.businessId], name: "gst_adjustments_creator_fk" }),
    check("gst_adjustments_original_dates_check", sql`${table.originalPeriodTo} >= ${table.originalPeriodFrom}`),
    check("gst_adjustments_description_check", sql`char_length(${table.description}) BETWEEN 1 AND 500`),
    check("gst_adjustments_effect_check", sql`${table.gstEffect} <> 0`),
    check("gst_adjustments_box_check", sql`${table.box} IS NULL OR ${table.box} BETWEEN 1 AND 8`),
    check("gst_adjustments_route_check", sql`${table.route} IN ('current_return', 'revenue_jersey')`),
    check("gst_adjustments_carried_dates_check", sql`${table.carriedPeriodFrom} IS NULL OR ${table.carriedPeriodTo} IS NULL OR ${table.carriedPeriodTo} >= ${table.carriedPeriodFrom}`),
    check("gst_adjustments_carried_route_check", sql`${table.route} <> 'current_return' OR (${table.carriedPeriodFrom} IS NOT NULL AND ${table.carriedPeriodTo} IS NOT NULL)`),
  ],
);

export type GstAdjustmentRow = typeof gstAdjustments.$inferSelect;
