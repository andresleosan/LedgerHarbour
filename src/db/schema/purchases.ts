import { randomUUID } from "node:crypto";

import { sql } from "drizzle-orm";
import { boolean, check, foreignKey, index, integer, numeric, pgTable, text, timestamp, uniqueIndex } from "drizzle-orm/pg-core";

import { accountHeadings } from "./account-headings";
import { businessesReference } from "./businesses";
import { invoices } from "./invoices";
import { moneyAccounts } from "./money-movements";

const GST_TREATMENTS = sql.raw("'standard', 'zero_rated', 'exempt', 'outside_scope', 'import_goods', 'reverse_charge_services', 'ise_supply', 'unregistered_supplier'");

/**
 * Suppliers and customers. A merged contact keeps its row and points at the survivor through mergedIntoId.
 * The counterparty's GST number is printed on documents, so it is plain text (the business's own is encrypted).
 * Migration 0015 also adds invoices.contact_id and invoices.supplier_gst_number, invoice_codings.gst_treatment,
 * gst_amount and is_asset, and journal_lines.contact_id's foreign key; those columns are declared on their own tables.
 */
export const contacts = pgTable(
  "contacts",
  {
    id: text("id").primaryKey().$defaultFn(() => randomUUID()),
    businessId: text("business_id").notNull().references(() => businessesReference.id),
    name: text("name").notNull(),
    normalizedName: text("normalized_name").notNull(),
    kind: text("kind").notNull().default("supplier"),
    email: text("email"),
    gstNumber: text("gst_number"),
    defaultHeadingId: text("default_heading_id"),
    defaultGstTreatment: text("default_gst_treatment"),
    defaultMoneyAccountId: text("default_money_account_id"),
    mergedIntoId: text("merged_into_id"),
    isActive: boolean("is_active").notNull().default(true),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex("contacts_business_id_unique").on(table.businessId, table.id),
    uniqueIndex("contacts_business_name_unique").on(table.businessId, table.normalizedName).where(sql`merged_into_id IS NULL`),
    foreignKey({ columns: [table.businessId, table.defaultHeadingId], foreignColumns: [accountHeadings.businessId, accountHeadings.id], name: "contacts_heading_fk" }),
    foreignKey({ columns: [table.businessId, table.defaultMoneyAccountId], foreignColumns: [moneyAccounts.businessId, moneyAccounts.id], name: "contacts_money_account_fk" }),
    foreignKey({ columns: [table.businessId, table.mergedIntoId], foreignColumns: [table.businessId, table.id], name: "contacts_merged_into_fk" }),
    check("contacts_name_check", sql`char_length(${table.name}) BETWEEN 1 AND 200`),
    check("contacts_normalized_name_check", sql`char_length(${table.normalizedName}) BETWEEN 1 AND 200`),
    check("contacts_kind_check", sql`${table.kind} IN ('supplier', 'customer', 'both')`),
    check("contacts_default_gst_treatment_check", sql`${table.defaultGstTreatment} IS NULL OR ${table.defaultGstTreatment} IN (${GST_TREATMENTS})`),
    check("contacts_merged_self_check", sql`${table.mergedIntoId} IS NULL OR ${table.mergedIntoId} <> ${table.id}`),
  ],
);

export const invoiceLines = pgTable(
  "invoice_lines",
  {
    id: text("id").primaryKey().$defaultFn(() => randomUUID()),
    businessId: text("business_id").notNull().references(() => businessesReference.id),
    invoiceId: text("invoice_id").notNull(),
    lineNo: integer("line_no").notNull(),
    description: text("description").notNull().default(""),
    quantity: numeric("quantity", { precision: 14, scale: 4 }).notNull().default("1"),
    netAmount: numeric("net_amount", { precision: 14, scale: 2 }).notNull(),
    gstAmount: numeric("gst_amount", { precision: 14, scale: 2 }).notNull().default("0"),
    gstTreatment: text("gst_treatment"),
    headingId: text("heading_id"),
    confidence: numeric("confidence", { precision: 5, scale: 4 }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex("invoice_lines_invoice_line_unique").on(table.invoiceId, table.lineNo),
    index("invoice_lines_business_invoice_idx").on(table.businessId, table.invoiceId),
    foreignKey({ columns: [table.businessId, table.invoiceId], foreignColumns: [invoices.businessId, invoices.id], name: "invoice_lines_invoice_fk" }),
    foreignKey({ columns: [table.businessId, table.headingId], foreignColumns: [accountHeadings.businessId, accountHeadings.id], name: "invoice_lines_heading_fk" }),
    check("invoice_lines_line_no_check", sql`${table.lineNo} >= 1`),
    check("invoice_lines_gst_treatment_check", sql`${table.gstTreatment} IS NULL OR ${table.gstTreatment} IN (${GST_TREATMENTS})`),
    check("invoice_lines_confidence_check", sql`${table.confidence} IS NULL OR (${table.confidence} >= 0 AND ${table.confidence} <= 1)`),
  ],
);

export type ContactRow = typeof contacts.$inferSelect;
export type InvoiceLineRow = typeof invoiceLines.$inferSelect;
