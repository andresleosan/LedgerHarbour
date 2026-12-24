import { and, desc, eq, inArray } from "drizzle-orm";

import type { Database } from "../../db/client";
import { statementReadings } from "../../db/schema";
import { databaseForOperation } from "../../db/transaction-scope";
import type { StatementReading } from "../ai/statement-ai-contract";
import type { BusinessId, UserId } from "../tenancy/types";

/** "confirming" is held while one confirmation imports the lines, so a second one cannot run at the same time. */
export const READING_STATUSES = ["reading", "ready", "failed", "confirming", "confirmed", "discarded"] as const;
export type ReadingStatus = (typeof READING_STATUSES)[number];
/** Statuses that hold the file: the same PDF is not read again while one of these exists. */
const LIVE: readonly ReadingStatus[] = ["reading", "ready", "confirming", "confirmed"];

/** One change the owner made to a line the reader copied; kept so the proposal says what was changed and by whom. */
export interface ReadingCorrection {
  page: number;
  line: number;
  field: "date" | "description" | "amount";
  from: string;
  to: string;
  by: UserId;
  at: string;
}

/** LH-080: a statement PDF read by the switchable reader, waiting as a proposal until the owner confirms or discards it. */
export interface StatementReadingRecord {
  id: string;
  businessId: BusinessId;
  documentId: string;
  /** SHA-256 of the PDF, lowercase hex. */
  sha256: string;
  status: ReadingStatus;
  /** Reads of this file so far, at most 3. */
  attempts: number;
  /** What the reader copied, with the owner's corrections applied and the account number left out; null until a read succeeds. */
  reading: StatementReading | null;
  /** The account number or IBAN the reader copied, encrypted with identifier-crypto. */
  accountNumberEncrypted: string | null;
  corrections: ReadingCorrection[];
  /** Why the last read gave nothing, never the statement's content. */
  failure: string | null;
  moneyAccountId: string | null;
  statementPeriodId: string | null;
  createdBy: UserId;
  startedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface StatementReadingRepository {
  /** Fails when the business already has a live reading of the same file. */
  create(reading: StatementReadingRecord): Promise<StatementReadingRecord>;
  /**
   * Saves `next` only while the stored reading is still the one the caller read (status, attempts and updated_at, which every
   * write moves forward); null when it moved on.
   */
  update(next: StatementReadingRecord, expected: Pick<StatementReadingRecord, "status" | "attempts" | "updatedAt">): Promise<StatementReadingRecord | null>;
  find(businessId: BusinessId, id: string): Promise<StatementReadingRecord | null>;
  /** The reading of this file that is being read, ready, being confirmed or confirmed, if any. */
  findLiveByHash(businessId: BusinessId, sha256: string): Promise<StatementReadingRecord | null>;
  /** The readings that only wait for the owner to confirm them, newest first. */
  listReady(businessId: BusinessId): Promise<StatementReadingRecord[]>;
  /** The latest reading of this file whatever its status, so what was already read is not paid for twice. */
  findLatestByHash(businessId: BusinessId, sha256: string): Promise<StatementReadingRecord | null>;
}

const copy = (reading: StatementReadingRecord): StatementReadingRecord => structuredClone(reading);

class MemoryStatementReadingRepository implements StatementReadingRepository {
  private readings = new Map<string, StatementReadingRecord>();

  async create(reading: StatementReadingRecord): Promise<StatementReadingRecord> {
    if (LIVE.includes(reading.status) && (await this.findLiveByHash(reading.businessId, reading.sha256))) throw new Error("statement reading of this file exists");
    this.readings.set(reading.id, copy(reading));
    return copy(reading);
  }

  async update(next: StatementReadingRecord, expected: Pick<StatementReadingRecord, "status" | "attempts" | "updatedAt">): Promise<StatementReadingRecord | null> {
    const stored = this.readings.get(next.id);
    if (stored?.businessId !== next.businessId || stored.status !== expected.status || stored.attempts !== expected.attempts || stored.updatedAt !== expected.updatedAt) return null;
    this.readings.set(next.id, copy(next));
    return copy(next);
  }

  async find(businessId: BusinessId, id: string): Promise<StatementReadingRecord | null> {
    const reading = this.readings.get(id);
    return reading?.businessId === businessId ? copy(reading) : null;
  }

  async findLiveByHash(businessId: BusinessId, sha256: string): Promise<StatementReadingRecord | null> {
    const found = [...this.readings.values()].find((reading) => reading.businessId === businessId && reading.sha256 === sha256 && LIVE.includes(reading.status));
    return found ? copy(found) : null;
  }

  async listReady(businessId: BusinessId): Promise<StatementReadingRecord[]> {
    return [...this.readings.values()].filter((reading) => reading.businessId === businessId && reading.status === "ready").sort((left, right) => right.createdAt.localeCompare(left.createdAt)).map(copy);
  }

  async findLatestByHash(businessId: BusinessId, sha256: string): Promise<StatementReadingRecord | null> {
    const found = [...this.readings.values()].filter((reading) => reading.businessId === businessId && reading.sha256 === sha256).sort((left, right) => right.createdAt.localeCompare(left.createdAt))[0];
    return found ? copy(found) : null;
  }
}

export function createMemoryStatementReadingRepository(): StatementReadingRepository {
  return new MemoryStatementReadingRepository();
}

type Row = typeof statementReadings.$inferSelect;
const iso = (value: Date | null) => (value === null ? null : value.toISOString());

function fromRow(row: Row): StatementReadingRecord {
  return {
    id: row.id,
    businessId: row.businessId as BusinessId,
    documentId: row.documentId,
    sha256: row.sha256,
    status: row.status as ReadingStatus,
    attempts: row.attempts,
    reading: (row.reading as StatementReading | null) ?? null,
    accountNumberEncrypted: row.accountNumberEncrypted,
    corrections: (row.corrections as ReadingCorrection[] | null) ?? [],
    failure: row.failure,
    moneyAccountId: row.moneyAccountId,
    statementPeriodId: row.statementPeriodId,
    createdBy: row.createdBy as UserId,
    startedAt: iso(row.startedAt),
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

function columns(reading: StatementReadingRecord) {
  return {
    status: reading.status,
    attempts: reading.attempts,
    reading: reading.reading,
    accountNumberEncrypted: reading.accountNumberEncrypted,
    corrections: reading.corrections,
    failure: reading.failure,
    moneyAccountId: reading.moneyAccountId,
    statementPeriodId: reading.statementPeriodId,
    startedAt: reading.startedAt === null ? null : new Date(reading.startedAt),
    updatedAt: new Date(reading.updatedAt),
  };
}

export function createPostgresStatementReadingRepository(database: Database): StatementReadingRepository {
  const db = () => databaseForOperation(database);
  return {
    async create(reading) {
      const [row] = await db().insert(statementReadings).values({
        id: reading.id, businessId: reading.businessId, documentId: reading.documentId, sha256: reading.sha256, createdBy: reading.createdBy, createdAt: new Date(reading.createdAt), ...columns(reading),
      }).returning();
      return fromRow(row);
    },
    async update(next, expected) {
      const [row] = await db().update(statementReadings).set(columns(next)).where(and(
        eq(statementReadings.id, next.id), eq(statementReadings.businessId, next.businessId),
        eq(statementReadings.status, expected.status), eq(statementReadings.attempts, expected.attempts), eq(statementReadings.updatedAt, new Date(expected.updatedAt)),
      )).returning();
      return row ? fromRow(row) : null;
    },
    async find(businessId, id) {
      const [row] = await db().select().from(statementReadings).where(and(eq(statementReadings.id, id), eq(statementReadings.businessId, businessId))).limit(1);
      return row ? fromRow(row) : null;
    },
    async findLiveByHash(businessId, sha256) {
      const [row] = await db().select().from(statementReadings)
        .where(and(eq(statementReadings.businessId, businessId), eq(statementReadings.sha256, sha256), inArray(statementReadings.status, [...LIVE])))
        .limit(1);
      return row ? fromRow(row) : null;
    },
    async listReady(businessId) {
      const rows = await db().select().from(statementReadings)
        .where(and(eq(statementReadings.businessId, businessId), eq(statementReadings.status, "ready"))).orderBy(desc(statementReadings.createdAt));
      return rows.map(fromRow);
    },
    async findLatestByHash(businessId, sha256) {
      const [row] = await db().select().from(statementReadings)
        .where(and(eq(statementReadings.businessId, businessId), eq(statementReadings.sha256, sha256)))
        .orderBy(desc(statementReadings.createdAt)).limit(1);
      return row ? fromRow(row) : null;
    },
  };
}
