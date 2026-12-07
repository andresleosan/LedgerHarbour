import { randomUUID } from "node:crypto";

import { sql } from "drizzle-orm";
import { boolean, check, date, foreignKey, index, integer, numeric, pgTable, text, timestamp, unique, uniqueIndex } from "drizzle-orm/pg-core";

import { businessesReference } from "./businesses";
import { accounts } from "./ledger";
import { memberships } from "./memberships";
import { movements } from "./money-movements";
import { contacts } from "./purchases";

const GST_TREATMENTS = sql.raw("'standard', 'zero_rated', 'exempt', 'outside_scope', 'import_goods', 'reverse_charge_services', 'ise_supply', 'unregistered_supplier'");

/** serialNumber runs in sequence per business; paidAmount is what the bank allocations have settled. */
export const salesInvoices = pgTable(
  "sales_invoices",
  {
    id: text("id").primaryKey().$defaultFn(() => randomUUID()),
    businessId: text("business_id").notNull().references(() => businessesReference.id),
    serialNumber: integer("serial_number").notNull(),
    kind: text("kind").notNull().default("invoice"),
    creditForId: text("credit_for_id"),
    contactId: text("contact_id"),
    customerName: text("customer_name").notNull().default(""),
    issueDate: date("issue_date", { mode: "string" }).notNull(),
    taxPointDate: date("tax_point_date", { mode: "string" }),
    dueDate: date("due_date", { mode: "string" }),
    reference: text("reference"),
    notes: text("notes"),
    netAmount: numeric("net_amount", { precision: 14, scale: 2 }).notNull().default("0"),
    gstAmount: numeric("gst_amount", { precision: 14, scale: 2 }).notNull().default("0"),
    grossAmount: numeric("gross_amount", { precision: 14, scale: 2 }).notNull().default("0"),
    paidAmount: numeric("paid_amount", { precision: 14, scale: 2 }).notNull().default("0"),
    paidOn: date("paid_on", { mode: "string" }),
    status: text("status").notNull().default("draft"),
    issuedAt: timestamp("issued_at", { withTimezone: true }),
    voidedAt: timestamp("voided_at", { withTimezone: true }),
    writtenOffOn: date("written_off_on", { mode: "string" }),
    badDebtNetAmount: numeric("bad_debt_net_amount", { precision: 14, scale: 2 }).notNull().default("0"),
    badDebtGstAmount: numeric("bad_debt_gst_amount", { precision: 14, scale: 2 }).notNull().default("0"),
    reliefAcceptedOn: date("relief_accepted_on", { mode: "string" }),
    clientKey: text("client_key"),
    createdBy: text("created_by"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex("sales_invoices_business_id_unique").on(table.businessId, table.id),
    uniqueIndex("sales_invoices_business_serial_unique").on(table.businessId, table.serialNumber),
    unique("sales_invoices_business_client_key_unique").on(table.businessId, table.clientKey),
    check("sales_invoices_client_key_check", sql`${table.clientKey} IS NULL OR char_length(${table.clientKey}) BETWEEN 1 AND 110`),
    index("sales_invoices_business_date_idx").on(table.businessId, table.issueDate),
    foreignKey({ columns: [table.businessId, table.creditForId], foreignColumns: [table.businessId, table.id], name: "sales_invoices_credit_for_fk" }),
    foreignKey({ columns: [table.businessId, table.contactId], foreignColumns: [contacts.businessId, contacts.id], name: "sales_invoices_contact_fk" }),
    foreignKey({ columns: [table.createdBy, table.businessId], foreignColumns: [memberships.userId, memberships.businessId], name: "sales_invoices_creator_fk" }),
    check("sales_invoices_serial_check", sql`${table.serialNumber} >= 1`),
    check("sales_invoices_kind_check", sql`${table.kind} IN ('invoice', 'credit_note')`),
    check("sales_invoices_credit_for_check", sql`${table.creditForId} IS NULL OR (${table.kind} = 'credit_note' AND ${table.creditForId} <> ${table.id})`),
    check("sales_invoices_status_check", sql`${table.status} IN ('draft', 'issued', 'void')`),
    check("sales_invoices_paid_amount_check", sql`${table.paidAmount} >= 0`),
  ],
);

export const salesInvoiceLines = pgTable(
  "sales_invoice_lines",
  {
    id: text("id").primaryKey().$defaultFn(() => randomUUID()),
    businessId: text("business_id").notNull().references(() => businessesReference.id),
    salesInvoiceId: text("sales_invoice_id").notNull(),
    lineNo: integer("line_no").notNull(),
    description: text("description").notNull().default(""),
    quantity: numeric("quantity", { precision: 14, scale: 4 }).notNull().default("1"),
    netAmount: numeric("net_amount", { precision: 14, scale: 2 }).notNull(),
    gstAmount: numeric("gst_amount", { precision: 14, scale: 2 }).notNull().default("0"),
    gstTreatment: text("gst_treatment"),
    accountKey: text("account_key"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex("sales_invoice_lines_invoice_line_unique").on(table.salesInvoiceId, table.lineNo),
    foreignKey({ columns: [table.businessId, table.salesInvoiceId], foreignColumns: [salesInvoices.businessId, salesInvoices.id], name: "sales_invoice_lines_invoice_fk" }),
    foreignKey({ columns: [table.businessId, table.accountKey], foreignColumns: [accounts.businessId, accounts.key], name: "sales_invoice_lines_account_fk" }),
    check("sales_invoice_lines_line_no_check", sql`${table.lineNo} >= 1`),
    check("sales_invoice_lines_gst_treatment_check", sql`${table.gstTreatment} IS NULL OR ${table.gstTreatment} IN (${GST_TREATMENTS})`),
  ],
);

/** One row per day and payment method. A service charge row must carry both answers. */
export const takings = pgTable(
  "takings",
  {
    id: text("id").primaryKey().$defaultFn(() => randomUUID()),
    businessId: text("business_id").notNull().references(() => businessesReference.id),
    takingDate: date("taking_date", { mode: "string" }).notNull(),
    method: text("method").notNull(),
    kind: text("kind").notNull().default("sales"),
    grossAmount: numeric("gross_amount", { precision: 14, scale: 2 }).notNull(),
    gstAmount: numeric("gst_amount", { precision: 14, scale: 2 }).notNull().default("0"),
    gstTreatment: text("gst_treatment"),
    movementId: text("movement_id"),
    clientKey: text("client_key"),
    serviceChargeCompulsory: boolean("service_charge_compulsory"),
    serviceChargePassedToStaff: text("service_charge_passed_to_staff"),
    notes: text("notes"),
    voidedAt: timestamp("voided_at", { withTimezone: true }),
    createdBy: text("created_by"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex("takings_business_id_unique").on(table.businessId, table.id),
    unique("takings_business_client_key_unique").on(table.businessId, table.clientKey),
    check("takings_client_key_check", sql`${table.clientKey} IS NULL OR char_length(${table.clientKey}) BETWEEN 1 AND 110`),
    index("takings_business_date_idx").on(table.businessId, table.takingDate),
    foreignKey({ columns: [table.businessId, table.movementId], foreignColumns: [movements.businessId, movements.id], name: "takings_movement_fk" }),
    foreignKey({ columns: [table.createdBy, table.businessId], foreignColumns: [memberships.userId, memberships.businessId], name: "takings_creator_fk" }),
    check("takings_method_check", sql`${table.method} IN ('cash', 'card', 'transfer', 'other')`),
    check("takings_kind_check", sql`${table.kind} IN ('sales', 'service_charge', 'tip', 'deposit')`),
    check("takings_gst_treatment_check", sql`${table.gstTreatment} IS NULL OR ${table.gstTreatment} IN (${GST_TREATMENTS})`),
    check("takings_gst_amount_check", sql`${table.gstAmount} >= 0`),
    check("takings_service_charge_answers_check", sql`${table.kind} <> 'service_charge' OR (${table.serviceChargeCompulsory} IS NOT NULL AND ${table.serviceChargePassedToStaff} IS NOT NULL AND char_length(${table.serviceChargePassedToStaff}) > 0)`),
  ],
);

/** A card or platform payout: payoutAmount = grossAmount - feesAmount - refundsAmount. */
export const settlements = pgTable(
  "settlements",
  {
    id: text("id").primaryKey().$defaultFn(() => randomUUID()),
    businessId: text("business_id").notNull().references(() => businessesReference.id),
    settlementDate: date("settlement_date", { mode: "string" }).notNull(),
    provider: text("provider").notNull(),
    reference: text("reference"),
    grossAmount: numeric("gross_amount", { precision: 14, scale: 2 }).notNull(),
    feesAmount: numeric("fees_amount", { precision: 14, scale: 2 }).notNull().default("0"),
    refundsAmount: numeric("refunds_amount", { precision: 14, scale: 2 }).notNull().default("0"),
    payoutAmount: numeric("payout_amount", { precision: 14, scale: 2 }).notNull(),
    voidedAt: timestamp("voided_at", { withTimezone: true }),
    createdBy: text("created_by"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex("settlements_business_id_unique").on(table.businessId, table.id),
    index("settlements_business_date_idx").on(table.businessId, table.settlementDate),
    foreignKey({ columns: [table.createdBy, table.businessId], foreignColumns: [memberships.userId, memberships.businessId], name: "settlements_creator_fk" }),
    check("settlements_provider_check", sql`char_length(${table.provider}) BETWEEN 1 AND 100`),
    check("settlements_amounts_check", sql`${table.feesAmount} >= 0 AND ${table.refundsAmount} >= 0`),
    check("settlements_payout_check", sql`${table.payoutAmount} = ${table.grossAmount} - ${table.feesAmount} - ${table.refundsAmount}`),
  ],
);

export type SalesInvoiceRow = typeof salesInvoices.$inferSelect;
export type SalesInvoiceLineRow = typeof salesInvoiceLines.$inferSelect;
export type TakingRow = typeof takings.$inferSelect;
export type SettlementRow = typeof settlements.$inferSelect;
