import { and, asc, count, desc, eq, gt, inArray, isNotNull, isNull, lt, lte, max, or, sql, type SQL } from "drizzle-orm";

import type { Database } from "../../db/client";
import { workerJobs, workerReaders } from "../../db/schema";
import { databaseForOperation } from "../../db/transaction-scope";
import { AUTO_PROPOSAL_PREFIX } from "./auto-proposal";
import type { WorkerJobKind } from "./contract";
import { WorkerJobConflictError, type WorkerJob, type WorkerJobStatus, type WorkerJobStore } from "./queue";
import { inClaimOrder, SERVED_WINDOW_MS, type QueuedTurn } from "./turns";

type Row = typeof workerJobs.$inferSelect;

const ACTIVE: WorkerJobStatus[] = ["queued", "claimed"];
const iso = (value: Date | null) => (value === null ? null : value.toISOString());
const date = (value: string | null) => (value === null ? null : new Date(value));

function fromRow(row: Row): WorkerJob {
  return {
    id: row.id,
    businessId: row.businessId,
    kind: row.kind as WorkerJobKind,
    subjectId: row.subjectId,
    status: row.status as WorkerJobStatus,
    attempts: row.attempts,
    payload: row.payload ?? null,
    failure: row.failure,
    workerId: row.workerId,
    leaseUntil: iso(row.leaseUntil),
    progressPage: row.progressPage,
    progressPages: row.progressPages,
    result: row.result ?? null,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
    expiresAt: row.expiresAt.toISOString(),
  };
}

function columns(job: WorkerJob) {
  return {
    status: job.status,
    attempts: job.attempts,
    payload: job.payload ?? null,
    failure: job.failure,
    workerId: job.workerId,
    leaseUntil: date(job.leaseUntil),
    progressPage: job.progressPage,
    progressPages: job.progressPages,
    result: job.result ?? null,
    updatedAt: new Date(job.updatedAt),
    expiresAt: new Date(job.expiresAt),
  };
}

function isUniqueViolation(error: unknown): boolean {
  for (let current = error; typeof current === "object" && current !== null; current = (current as { cause?: unknown }).cause) {
    if ((current as { code?: unknown }).code === "23505") return true;
  }
  return false;
}

/**
 * The queue in PostgreSQL (migrations 0027 and 0028): the same contract as the memory store. Several app processes may
 * share it: a claim, like every change, is a conditional write, the reader's last signal is in
 * `worker_readers` and a proposal's answer waits in `result` for the request that waits for it, whichever process that is.
 */
export function createPostgresWorkerJobStore(database: Database): WorkerJobStore {
  const db = () => databaseForOperation(database);
  const automatic = sql`(${workerJobs.kind} = 'line_proposal' AND left(${workerJobs.subjectId}, ${sql.raw(String(AUTO_PROPOSAL_PREFIX.length))}) = ${AUTO_PROPOSAL_PREFIX})`;
  /** The queued jobs that match, in claim order. Few and without payloads: what waits, never what was done. */
  const inOrder = async (matching: SQL | undefined, now: Date): Promise<QueuedTurn[]> => {
    const rows = await db().select({ id: workerJobs.id, businessId: workerJobs.businessId, kind: workerJobs.kind, subjectId: workerJobs.subjectId, createdAt: workerJobs.createdAt })
      .from(workerJobs).where(and(eq(workerJobs.status, "queued"), gt(workerJobs.expiresAt, now), matching));
    // With one business waiting there are no turns to take.
    const several = rows.some((row) => row.businessId !== rows[0].businessId);
    const served = several ? await db().select({ businessId: workerJobs.businessId, at: max(workerJobs.updatedAt) }).from(workerJobs)
      .where(and(isNotNull(workerJobs.workerId), gt(workerJobs.updatedAt, new Date(now.getTime() - SERVED_WINDOW_MS)))).groupBy(workerJobs.businessId) : [];
    return inClaimOrder(rows.map((row) => ({ ...row, kind: row.kind as WorkerJobKind, createdAt: row.createdAt.toISOString() })),
      new Map(served.map((row) => [row.businessId, row.at ? new Date(row.at).getTime() : 0])), now);
  };
  const mayBeTaken = (now: Date) => or(isNull(workerJobs.leaseUntil), lte(workerJobs.leaseUntil, now));
  return {
    async insert(job) {
      try {
        const [row] = await db().insert(workerJobs).values({
          id: job.id, businessId: job.businessId, kind: job.kind, subjectId: job.subjectId, createdAt: new Date(job.createdAt), ...columns(job),
        }).returning();
        return fromRow(row);
      } catch (error) {
        if (isUniqueViolation(error)) throw new WorkerJobConflictError("An active worker job already exists for this subject.");
        throw error;
      }
    },
    async claimNext(kinds, workerId, now, leaseMs) {
      if (kinds.length === 0) return null;
      // The order is worked out here and the row taken with a conditional write: a claim that lost it to another goes on to the next.
      for (const { id } of await inOrder(and(inArray(workerJobs.kind, [...kinds]), mayBeTaken(now)), now)) {
        const [row] = await db().update(workerJobs).set({
          status: "claimed",
          attempts: sql`${workerJobs.attempts} + 1`,
          workerId,
          leaseUntil: new Date(now.getTime() + leaseMs),
          progressPage: null,
          progressPages: null,
          updatedAt: now,
        }).where(and(eq(workerJobs.id, id), eq(workerJobs.status, "queued"), mayBeTaken(now))).returning();
        if (row) return fromRow(row);
      }
      return null;
    },
    async update(next, expected) {
      const [row] = await db().update(workerJobs).set(columns(next)).where(and(
        eq(workerJobs.id, next.id),
        eq(workerJobs.status, expected.status),
        eq(workerJobs.attempts, expected.attempts),
        eq(workerJobs.updatedAt, new Date(expected.updatedAt)),
        expected.workerId === null ? isNull(workerJobs.workerId) : eq(workerJobs.workerId, expected.workerId),
      )).returning();
      return row ? fromRow(row) : null;
    },
    async find(id) {
      const [row] = await db().select().from(workerJobs).where(eq(workerJobs.id, id)).limit(1);
      return row ? fromRow(row) : null;
    },
    async findActive(kind, subjectId) {
      const [row] = await db().select().from(workerJobs)
        .where(and(eq(workerJobs.kind, kind), eq(workerJobs.subjectId, subjectId), inArray(workerJobs.status, ACTIVE)))
        .limit(1);
      return row ? fromRow(row) : null;
    },
    async activeSubjects(kind, businessId, now) {
      const rows = await db().select({ subjectId: workerJobs.subjectId }).from(workerJobs)
        .where(and(eq(workerJobs.kind, kind), eq(workerJobs.businessId, businessId), inArray(workerJobs.status, ACTIVE), gt(workerJobs.expiresAt, now)));
      return rows.map((row) => row.subjectId);
    },
    async activeJobs(kind, businessId) {
      const rows = await db().select().from(workerJobs)
        .where(and(eq(workerJobs.kind, kind), eq(workerJobs.businessId, businessId), inArray(workerJobs.status, ACTIVE)));
      return rows.map(fromRow);
    },
    async listStale(now) {
      const rows = await db().select().from(workerJobs).where(or(
        and(eq(workerJobs.status, "claimed"), isNotNull(workerJobs.leaseUntil), lte(workerJobs.leaseUntil, now)),
        and(inArray(workerJobs.status, ACTIVE), lte(workerJobs.expiresAt, now)),
      )).orderBy(asc(workerJobs.createdAt), asc(workerJobs.id));
      return rows.map(fromRow);
    },
    async countAhead(now) {
      const [taken] = await db().select({ value: count() }).from(workerJobs)
        .where(and(eq(workerJobs.status, "claimed"), gt(workerJobs.leaseUntil, now), gt(workerJobs.expiresAt, now)));
      return new Map((await inOrder(undefined, now)).map((job, index) => [job.id, Number(taken?.value ?? 0) + index]));
    },
    async markSeen(workerId, at) {
      await db().insert(workerReaders).values({ workerId, lastSeenAt: at }).onConflictDoUpdate({
        target: workerReaders.workerId,
        set: { lastSeenAt: sql`GREATEST(${workerReaders.lastSeenAt}, excluded.last_seen_at)` },
      });
    },
    async lastSeen() {
      const [row] = await db().select({ value: max(workerReaders.lastSeenAt) }).from(workerReaders);
      return row?.value ? new Date(row.value) : null;
    },
    async dropResults(before, autoBefore) {
      await db().update(workerJobs).set({ result: null }).where(and(
        isNotNull(workerJobs.result),
        or(and(sql`NOT ${automatic}`, lt(workerJobs.updatedAt, before)), and(automatic, lt(workerJobs.updatedAt, autoBefore))),
      ));
    },
    async autoProposals(businessId) {
      const rows = await db().select({
        subjectId: workerJobs.subjectId, status: workerJobs.status, attempts: workerJobs.attempts, result: workerJobs.result, updatedAt: workerJobs.updatedAt,
      }).from(workerJobs).where(and(eq(workerJobs.businessId, businessId), automatic)).orderBy(desc(workerJobs.updatedAt));
      return rows.map((row) => ({ ...row, status: row.status as WorkerJobStatus, result: row.result ?? null, updatedAt: row.updatedAt.toISOString() }));
    },
    async forgetAutoProposals(businessId, subjectIds) {
      if (subjectIds.length === 0) return;
      await db().update(workerJobs).set({ result: null })
        .where(and(eq(workerJobs.businessId, businessId), automatic, isNotNull(workerJobs.result), inArray(workerJobs.subjectId, [...subjectIds])));
    },
  };
}
