import { sql } from "drizzle-orm";
import { check, index, integer, jsonb, pgTable, text, timestamp, uniqueIndex } from "drizzle-orm/pg-core";

import { businessesReference } from "./businesses";

/** LH-082 (migration 0027): the local reader's job queue. Identifiers, times, pages and fixed codes only. */
export const workerJobs = pgTable(
  "worker_jobs",
  {
    id: text("id").primaryKey(),
    businessId: text("business_id").notNull().references(() => businessesReference.id),
    kind: text("kind").notNull(),
    subjectId: text("subject_id").notNull(),
    status: text("status").notNull().default("queued"),
    attempts: integer("attempts").notNull().default(0),
    payload: jsonb("payload"),
    /** Migration 0028: a line proposal's answer (option, reason, rule, source), until the waiting request reads it. */
    result: jsonb("result"),
    failure: text("failure"),
    workerId: text("worker_id"),
    leaseUntil: timestamp("lease_until", { withTimezone: true }),
    progressPage: integer("progress_page"),
    progressPages: integer("progress_pages"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  },
  (table) => [
    uniqueIndex("worker_jobs_active_unique").on(table.kind, table.subjectId).where(sql`status IN ('queued', 'claimed')`),
    index("worker_jobs_queue_idx").on(table.status, table.kind, table.createdAt),
    check("worker_jobs_kind_check", sql`${table.kind} IN ('line_proposal', 'invoice_read', 'statement_read')`),
    check("worker_jobs_status_check", sql`${table.status} IN ('queued', 'claimed', 'done', 'failed')`),
    check("worker_jobs_attempts_check", sql`${table.attempts} BETWEEN 0 AND 3`),
    check("worker_jobs_payload_check", sql`${table.payload} IS NULL OR ${table.status} IN ('queued', 'claimed')`),
    check("worker_jobs_result_check", sql`${table.result} IS NULL OR (${table.kind} = 'line_proposal' AND ${table.status} = 'done')`),
  ],
);

/** LH-082 (migration 0028): when each reader last spoke to the app, so every app process sees it on or off. */
export const workerReaders = pgTable("worker_readers", {
  workerId: text("worker_id").primaryKey(),
  lastSeenAt: timestamp("last_seen_at", { withTimezone: true }).notNull(),
});
