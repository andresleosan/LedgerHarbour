import { randomUUID } from "node:crypto";

import { sql } from "drizzle-orm";
import { boolean, check, date, foreignKey, index, integer, pgTable, primaryKey, text, timestamp, uniqueIndex } from "drizzle-orm/pg-core";

import { businessesReference } from "./businesses";
import { documents } from "./documents";
import { memberships } from "./memberships";

/** The rule register: global (no business_id), one row per rule name and start date; a change is a new row. */
export const rules = pgTable(
  "rules",
  {
    name: text("name").notNull(),
    value: text("value").notNull(),
    validFrom: date("valid_from", { mode: "string" }).notNull(),
    startVerified: boolean("start_verified").notNull().default(true),
    sourceUrl: text("source_url").notNull(),
    readOn: date("read_on", { mode: "string" }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    primaryKey({ name: "rules_pkey", columns: [table.name, table.validFrom] }),
    check("rules_name_check", sql`char_length(${table.name}) BETWEEN 3 AND 100`),
    check("rules_value_check", sql`char_length(${table.value}) BETWEEN 1 AND 200`),
    check("rules_source_url_check", sql`char_length(${table.sourceUrl}) BETWEEN 1 AND 500`),
  ],
);

/** Identifier columns hold ciphertext from encryptIdentifier(); never plain text. */
export const businessProfiles = pgTable(
  "business_profiles",
  {
    id: text("id").primaryKey().$defaultFn(() => randomUUID()),
    businessId: text("business_id").notNull().references(() => businessesReference.id),
    legalForm: text("legal_form").notNull().default("sole_trader"),
    yearEndMonth: integer("year_end_month").notNull().default(12),
    yearEndDay: integer("year_end_day").notNull().default(31),
    tinEncrypted: text("tin_encrypted"),
    gstNumberEncrypted: text("gst_number_encrypted"),
    socialSecurityNumberEncrypted: text("social_security_number_encrypted"),
    employerReferenceEncrypted: text("employer_reference_encrypted"),
    businessLicenceReferenceEncrypted: text("business_licence_reference_encrypted"),
    jfscRegistrationNumberEncrypted: text("jfsc_registration_number_encrypted"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex("business_profiles_business_id_unique").on(table.businessId, table.id),
    uniqueIndex("business_profiles_business_unique").on(table.businessId),
    check("business_profiles_legal_form_check", sql`${table.legalForm} IN ('sole_trader', 'company', 'partnership')`),
    check("business_profiles_year_end_month_check", sql`${table.yearEndMonth} BETWEEN 1 AND 12`),
    check("business_profiles_year_end_day_check", sql`${table.yearEndDay} BETWEEN 1 AND 31`),
  ],
);

/** Dated answers: the answer in force at a date is the latest row of its key with effective_from <= date. */
export const profileFacts = pgTable(
  "profile_facts",
  {
    id: text("id").primaryKey().$defaultFn(() => randomUUID()),
    businessId: text("business_id").notNull().references(() => businessesReference.id),
    key: text("key").notNull(),
    value: text("value").notNull(),
    effectiveFrom: date("effective_from", { mode: "string" }).notNull(),
    answeredBy: text("answered_by"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex("profile_facts_business_id_unique").on(table.businessId, table.id),
    uniqueIndex("profile_facts_key_effective_unique").on(table.businessId, table.key, table.effectiveFrom),
    foreignKey({ columns: [table.answeredBy, table.businessId], foreignColumns: [memberships.userId, memberships.businessId], name: "profile_facts_answerer_business_fk" }),
    check("profile_facts_key_check", sql`char_length(${table.key}) BETWEEN 1 AND 100`),
    check("profile_facts_value_check", sql`char_length(${table.value}) <= 2000`),
  ],
);

export const ObligationPeriodStatus = ["not_started", "books_incomplete", "ready_to_review", "approved", "filed", "paid"] as const;
export type ObligationPeriodStatus = (typeof ObligationPeriodStatus)[number];

export const obligations = pgTable(
  "obligations",
  {
    id: text("id").primaryKey().$defaultFn(() => randomUUID()),
    businessId: text("business_id").notNull().references(() => businessesReference.id),
    kind: text("kind").notNull(),
    frequency: text("frequency").notNull().default("annual"),
    isActive: boolean("is_active").notNull().default(true),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex("obligations_business_id_unique").on(table.businessId, table.id),
    uniqueIndex("obligations_business_kind_unique").on(table.businessId, table.kind),
    check("obligations_kind_check", sql`char_length(${table.kind}) BETWEEN 1 AND 100`),
    check("obligations_frequency_check", sql`${table.frequency} IN ('annual', 'quarterly', 'monthly', 'one_off')`),
  ],
);

/** Filing and payment are separate: filed_on/filed_reference and paid_on/paid_reference. */
export const obligationPeriods = pgTable(
  "obligation_periods",
  {
    id: text("id").primaryKey().$defaultFn(() => randomUUID()),
    businessId: text("business_id").notNull().references(() => businessesReference.id),
    obligationId: text("obligation_id").notNull(),
    periodKey: text("period_key").notNull(),
    periodStart: date("period_start", { mode: "string" }),
    periodEnd: date("period_end", { mode: "string" }),
    dueDate: date("due_date", { mode: "string" }).notNull(),
    status: text("status").notNull().default("not_started"),
    approvedAt: timestamp("approved_at", { withTimezone: true }),
    filedOn: date("filed_on", { mode: "string" }),
    filedReference: text("filed_reference"),
    filedDocumentId: text("filed_document_id"),
    paidOn: date("paid_on", { mode: "string" }),
    paidReference: text("paid_reference"),
    paidDocumentId: text("paid_document_id"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex("obligation_periods_business_id_unique").on(table.businessId, table.id),
    uniqueIndex("obligation_periods_obligation_period_unique").on(table.obligationId, table.periodKey),
    index("obligation_periods_business_due_idx").on(table.businessId, table.dueDate),
    foreignKey({ columns: [table.businessId, table.obligationId], foreignColumns: [obligations.businessId, obligations.id], name: "obligation_periods_obligation_fk" }),
    foreignKey({ columns: [table.businessId, table.filedDocumentId], foreignColumns: [documents.businessId, documents.id], name: "obligation_periods_filed_document_fk" }),
    foreignKey({ columns: [table.businessId, table.paidDocumentId], foreignColumns: [documents.businessId, documents.id], name: "obligation_periods_paid_document_fk" }),
    check("obligation_periods_period_key_check", sql`char_length(${table.periodKey}) BETWEEN 1 AND 50`),
    check("obligation_periods_dates_check", sql`${table.periodStart} IS NULL OR ${table.periodEnd} IS NULL OR ${table.periodEnd} >= ${table.periodStart}`),
    check("obligation_periods_status_check", sql`${table.status} IN ('not_started', 'books_incomplete', 'ready_to_review', 'approved', 'filed', 'paid')`),
  ],
);

export const remindersSent = pgTable(
  "reminders_sent",
  {
    id: text("id").primaryKey().$defaultFn(() => randomUUID()),
    businessId: text("business_id").notNull().references(() => businessesReference.id),
    obligationPeriodId: text("obligation_period_id").notNull(),
    leadDays: integer("lead_days").notNull(),
    channel: text("channel").notNull().default("email"),
    sentAt: timestamp("sent_at", { withTimezone: true }).notNull().defaultNow(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex("reminders_sent_period_lead_unique").on(table.obligationPeriodId, table.leadDays),
    foreignKey({ columns: [table.businessId, table.obligationPeriodId], foreignColumns: [obligationPeriods.businessId, obligationPeriods.id], name: "reminders_sent_period_fk" }),
    check("reminders_sent_lead_days_check", sql`${table.leadDays} >= 0`),
    check("reminders_sent_channel_check", sql`${table.channel} IN ('email', 'inbox')`),
  ],
);

export type RuleRow = typeof rules.$inferSelect;
export type BusinessProfileRow = typeof businessProfiles.$inferSelect;
export type ProfileFactRow = typeof profileFacts.$inferSelect;
export type ObligationRow = typeof obligations.$inferSelect;
export type ObligationPeriodRow = typeof obligationPeriods.$inferSelect;
export type ReminderSentRow = typeof remindersSent.$inferSelect;
