import { randomUUID } from "node:crypto";

import { sql } from "drizzle-orm";
import { check, customType, date, foreignKey, index, integer, jsonb, numeric, pgTable, text, timestamp, uniqueIndex } from "drizzle-orm/pg-core";

import { businessesReference } from "./businesses";
import { documents } from "./documents";
import { memberships } from "./memberships";
import { financialYears } from "./money-movements";
import { obligationPeriods } from "./rules-profile";

const bytea = customType<{ data: Uint8Array; driverData: Uint8Array }>({
  dataType() {
    return "bytea";
  },
});

export const FilingPackKind = [
  "gst_return", "self_employment", "sole_trader_payments", "company_accounts", "corporate_return", "employer_return",
  "benefits_in_kind", "manpower_return", "annual_confirmation", "distributions", "partnership",
] as const;
export type FilingPackKind = (typeof FilingPackKind)[number];

/** A frozen output of a filing: figures, PDF, CSV and hash never change; a new build is a new version. */
export const filingPacks = pgTable(
  "filing_packs",
  {
    id: text("id").primaryKey().$defaultFn(() => randomUUID()),
    businessId: text("business_id").notNull().references(() => businessesReference.id),
    packKind: text("pack_kind").notNull(),
    periodKey: text("period_key").notNull(),
    version: integer("version").notNull().default(1),
    previousPackId: text("previous_pack_id"),
    obligationPeriodId: text("obligation_period_id"),
    financialYearId: text("financial_year_id"),
    status: text("status").notNull().default("draft"),
    figures: jsonb("figures").notNull().default({}),
    pdf: bytea("pdf"),
    csv: text("csv"),
    sha256: text("sha256").notNull(),
    ruleRows: jsonb("rule_rows").notNull().default([]),
    evidenceIds: jsonb("evidence_ids").notNull().default([]),
    officialUrl: text("official_url"),
    payByDate: date("pay_by_date", { mode: "string" }),
    payAmount: numeric("pay_amount", { precision: 14, scale: 2 }),
    builtBy: text("built_by"),
    approvedBy: text("approved_by"),
    approvedAt: timestamp("approved_at", { withTimezone: true }),
    invalidatedAt: timestamp("invalidated_at", { withTimezone: true }),
    invalidReason: text("invalid_reason"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex("filing_packs_business_id_unique").on(table.businessId, table.id),
    uniqueIndex("filing_packs_kind_period_version_unique").on(table.businessId, table.packKind, table.periodKey, table.version),
    index("filing_packs_obligation_period_idx").on(table.businessId, table.obligationPeriodId).where(sql`obligation_period_id IS NOT NULL`),
    foreignKey({ columns: [table.businessId, table.previousPackId], foreignColumns: [table.businessId, table.id], name: "filing_packs_previous_fk" }),
    foreignKey({ columns: [table.businessId, table.obligationPeriodId], foreignColumns: [obligationPeriods.businessId, obligationPeriods.id], name: "filing_packs_obligation_period_fk" }),
    foreignKey({ columns: [table.businessId, table.financialYearId], foreignColumns: [financialYears.businessId, financialYears.id], name: "filing_packs_year_fk" }),
    foreignKey({ columns: [table.builtBy, table.businessId], foreignColumns: [memberships.userId, memberships.businessId], name: "filing_packs_builder_fk" }),
    foreignKey({ columns: [table.approvedBy, table.businessId], foreignColumns: [memberships.userId, memberships.businessId], name: "filing_packs_approver_fk" }),
    check("filing_packs_kind_check", sql`${table.packKind} IN ('gst_return', 'self_employment', 'sole_trader_payments', 'company_accounts', 'corporate_return', 'employer_return', 'benefits_in_kind', 'manpower_return', 'annual_confirmation', 'distributions', 'partnership')`),
    check("filing_packs_period_key_check", sql`char_length(${table.periodKey}) BETWEEN 1 AND 50`),
    check("filing_packs_version_check", sql`${table.version} >= 1`),
    check("filing_packs_previous_self_check", sql`${table.previousPackId} IS NULL OR ${table.previousPackId} <> ${table.id}`),
    check("filing_packs_status_check", sql`${table.status} IN ('draft', 'approved', 'invalid')`),
    check("filing_packs_sha256_check", sql`${table.sha256} ~ '^[0-9a-f]{64}$'`),
    check("filing_packs_approval_check", sql`((${table.status} = 'approved') = (${table.approvedAt} IS NOT NULL AND ${table.approvedBy} IS NOT NULL)) OR ${table.status} = 'invalid'`),
    check("filing_packs_invalid_check", sql`(${table.status} = 'invalid') = (${table.invalidatedAt} IS NOT NULL)`),
  ],
);

/** A company's distribution to a shareholder: recorded, never computed (decision D11). */
export const distributions = pgTable(
  "distributions",
  {
    id: text("id").primaryKey().$defaultFn(() => randomUUID()),
    businessId: text("business_id").notNull().references(() => businessesReference.id),
    distributionDate: date("distribution_date", { mode: "string" }).notNull(),
    shareholderName: text("shareholder_name").notNull(),
    amount: numeric("amount", { precision: 14, scale: 2 }).notNull(),
    voucherDocumentId: text("voucher_document_id"),
    notes: text("notes"),
    createdBy: text("created_by"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex("distributions_business_id_unique").on(table.businessId, table.id),
    index("distributions_business_date_idx").on(table.businessId, table.distributionDate),
    foreignKey({ columns: [table.businessId, table.voucherDocumentId], foreignColumns: [documents.businessId, documents.id], name: "distributions_voucher_fk" }),
    foreignKey({ columns: [table.createdBy, table.businessId], foreignColumns: [memberships.userId, memberships.businessId], name: "distributions_creator_fk" }),
    check("distributions_shareholder_check", sql`char_length(${table.shareholderName}) BETWEEN 1 AND 200`),
    check("distributions_amount_check", sql`${table.amount} > 0`),
  ],
);

export type FilingPackRow = typeof filingPacks.$inferSelect;
export type DistributionRow = typeof distributions.$inferSelect;
