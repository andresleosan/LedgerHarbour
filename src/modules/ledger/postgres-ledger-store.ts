import { randomUUID } from "node:crypto";

import { and, asc, desc, eq, gte, inArray, isNull, lte, sql } from "drizzle-orm";

import type { Database } from "../../db/client";
import { journalEntries, journalLines, periodLocks } from "../../db/schema";
import { databaseForOperation, transactionWithDatabase } from "../../db/transaction-scope";
import { formatPence, parsePounds } from "../accounting/money";
import type { BusinessId } from "../tenancy/types";
import { ensureAccountKeys } from "./postgres-accounts";
import { LedgerError, type AccountKey, type JournalEntry, type JournalLineInput, type LedgerStore, type PostingInput, type SourceKind } from "./contract";
import { sameLines, validatePosting } from "./posting-validation";

type EntryRow = typeof journalEntries.$inferSelect;
type LineRow = typeof journalLines.$inferSelect;

const MAX_NARRATIVE = 500;

function toLine(row: LineRow): JournalLineInput {
  const line: JournalLineInput = { account: row.accountKey, debitPence: parsePounds(row.debit), creditPence: parsePounds(row.credit) };
  if (row.contactId !== null) line.contactId = row.contactId;
  if (row.gstTreatment !== null) line.gstTreatment = row.gstTreatment as JournalLineInput["gstTreatment"];
  if (row.gstSide !== null) line.gstSide = row.gstSide as JournalLineInput["gstSide"];
  if (row.memo !== null) line.memo = row.memo;
  return line;
}

function toEntry(row: EntryRow, lines: LineRow[]): JournalEntry {
  return {
    id: row.id,
    businessId: row.businessId as BusinessId,
    sourceKind: row.sourceKind as SourceKind,
    sourceId: row.sourceId,
    date: row.entryDate,
    narrative: row.narrative,
    ...(row.documentId === null ? {} : { documentId: row.documentId }),
    lines: lines.filter((line) => line.entryId === row.id).sort((a, b) => a.lineNo - b.lineNo).map(toLine),
    version: row.version,
    postingKey: row.postingKey,
    reversesEntryId: row.reversesEntryId,
    createdAt: row.createdAt.toISOString(),
  };
}

async function linesOf(db: Database, businessId: BusinessId, entryIds: string[]): Promise<LineRow[]> {
  if (entryIds.length === 0) return [];
  return db.select().from(journalLines).where(and(eq(journalLines.businessId, businessId), inArray(journalLines.entryId, entryIds)));
}

async function lockedOn(db: Database, businessId: BusinessId, date: string): Promise<boolean> {
  const rows = await db.select({ id: periodLocks.id }).from(periodLocks)
    .where(and(eq(periodLocks.businessId, businessId), lte(periodLocks.fromDate, date), gte(periodLocks.toDate, date), isNull(periodLocks.unlockedAt))).limit(1);
  return rows.length > 0;
}

const NOT_REVERSED = sql`NOT EXISTS (SELECT 1 FROM journal_entries r WHERE r.business_id = ${journalEntries.businessId} AND r.reverses_entry_id = ${journalEntries.id})`;

/** The newest entry of the source that is not a reversal and has not been reversed. */
async function liveEntry(db: Database, businessId: BusinessId, sourceKind: SourceKind, sourceId: string): Promise<JournalEntry | null> {
  const [row] = await db.select().from(journalEntries)
    .where(and(
      eq(journalEntries.businessId, businessId),
      eq(journalEntries.sourceKind, sourceKind),
      eq(journalEntries.sourceId, sourceId),
      isNull(journalEntries.reversesEntryId),
      NOT_REVERSED,
    ))
    .orderBy(desc(journalEntries.version)).limit(1);
  if (!row) return null;
  return toEntry(row, await linesOf(db, businessId, [row.id]));
}

async function insertEntry(db: Database, entry: Omit<JournalEntry, "id" | "createdAt">): Promise<JournalEntry> {
  const id = randomUUID();
  const [row] = await db.insert(journalEntries).values({
    id,
    businessId: entry.businessId,
    sourceKind: entry.sourceKind,
    sourceId: entry.sourceId,
    version: entry.version,
    postingKey: entry.postingKey,
    reversesEntryId: entry.reversesEntryId,
    entryDate: entry.date,
    narrative: entry.narrative.slice(0, MAX_NARRATIVE),
    documentId: entry.documentId ?? null,
  }).returning();
  const lineRows = await db.insert(journalLines).values(entry.lines.map((line, index) => ({
    id: randomUUID(),
    businessId: entry.businessId,
    entryId: id,
    lineNo: index + 1,
    accountKey: line.account,
    debit: formatPence(line.debitPence),
    credit: formatPence(line.creditPence),
    contactId: line.contactId ?? null,
    gstTreatment: line.gstTreatment ?? null,
    gstSide: line.gstSide ?? null,
    memo: line.memo ?? null,
  }))).returning();
  return toEntry(row, lineRows);
}

/** The reversal keeps the original's date when that period is open, otherwise it lands on `date` (which must be open). */
async function writeReversal(db: Database, original: JournalEntry, date: string): Promise<JournalEntry> {
  const reversalDate = (await lockedOn(db, original.businessId, original.date)) ? date : original.date;
  if (await lockedOn(db, original.businessId, reversalDate)) throw new LedgerError("PERIOD_LOCKED");
  return insertEntry(db, {
    businessId: original.businessId,
    sourceKind: original.sourceKind,
    sourceId: original.sourceId,
    date: reversalDate,
    narrative: `Reversal of ${original.narrative}`,
    documentId: original.documentId,
    lines: original.lines.map((line) => ({ ...line, debitPence: line.creditPence, creditPence: line.debitPence })),
    version: original.version,
    postingKey: `${original.postingKey}:reversal`,
    reversesEntryId: original.id,
  });
}

/** One writer per source at a time, released at commit: two retries of the same event cannot both write version 1. */
async function lockSource(db: Database, businessId: BusinessId, sourceKind: SourceKind, sourceId: string): Promise<void> {
  await db.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended(${`ledger:${businessId}:${sourceKind}:${sourceId}`}, 0))`);
}

function shiftDay(date: string, days: number): string {
  const moved = new Date(`${date}T00:00:00Z`);
  moved.setUTCDate(moved.getUTCDate() + days);
  return moved.toISOString().slice(0, 10);
}

export function createPostgresLedgerStore(database: Database): LedgerStore {
  const run = <T>(operation: (db: Database) => Promise<T>): Promise<T> => transactionWithDatabase(database, () => operation(databaseForOperation(database)));

  return {
    post: (input: PostingInput) => run(async (db) => {
      validatePosting(input);
      await lockSource(db, input.businessId, input.sourceKind, input.sourceId);
      await ensureAccountKeys(db, input.businessId, input.lines.map((line) => line.account));
      const live = await liveEntry(db, input.businessId, input.sourceKind, input.sourceId);
      if (live && live.date === input.date && sameLines(live.lines, input.lines)) return [live];
      if (await lockedOn(db, input.businessId, input.date)) throw new LedgerError("PERIOD_LOCKED");
      const written: JournalEntry[] = [];
      if (live) written.push(await writeReversal(db, live, input.date));
      const [{ latest }] = await db.select({ latest: sql<number>`COALESCE(MAX(${journalEntries.version}), 0)` }).from(journalEntries)
        .where(and(eq(journalEntries.businessId, input.businessId), eq(journalEntries.sourceKind, input.sourceKind), eq(journalEntries.sourceId, input.sourceId)));
      const version = Number(latest) + 1;
      written.push(await insertEntry(db, { ...input, version, postingKey: `${input.sourceKind}:${input.sourceId}:${version}`, reversesEntryId: null }));
      return written;
    }),

    voidSource: (businessId, sourceKind, sourceId, date) => run(async (db) => {
      await lockSource(db, businessId, sourceKind, sourceId);
      const live = await liveEntry(db, businessId, sourceKind, sourceId);
      return live ? [await writeReversal(db, live, date)] : [];
    }),

    // The two reads are one statement each, so they need no transaction (and its two more trips) to be consistent.
    async listEntries(businessId, filter) {
      const rows = await databaseForOperation(database).select({ entry: journalEntries, line: journalLines }).from(journalEntries)
        .leftJoin(journalLines, and(eq(journalLines.businessId, journalEntries.businessId), eq(journalLines.entryId, journalEntries.id)))
        .where(and(
          eq(journalEntries.businessId, businessId),
          filter.from ? gte(journalEntries.entryDate, filter.from) : undefined,
          filter.to ? lte(journalEntries.entryDate, filter.to) : undefined,
          filter.sourceKind ? eq(journalEntries.sourceKind, filter.sourceKind) : undefined,
          filter.sourceId ? eq(journalEntries.sourceId, filter.sourceId) : undefined,
          filter.documentId ? eq(journalEntries.documentId, filter.documentId) : undefined,
          filter.account
            ? sql`EXISTS (SELECT 1 FROM journal_lines l WHERE l.business_id = ${journalEntries.businessId} AND l.entry_id = ${journalEntries.id} AND l.account_key = ${filter.account})`
            : undefined,
        ))
        // A reversal comes before the next version of the same source; ids settle any remaining tie.
        .orderBy(asc(journalEntries.entryDate), asc(journalEntries.createdAt), asc(journalEntries.version), sql`(${journalEntries.reversesEntryId} IS NULL)`, asc(journalEntries.id), asc(journalLines.lineNo));
      const entries: Array<{ entry: EntryRow; lines: LineRow[] }> = [];
      for (const { entry, line } of rows) {
        if (entries.at(-1)?.entry.id !== entry.id) entries.push({ entry, lines: [] });
        if (line) entries.at(-1)!.lines.push(line);
      }
      return entries.map(({ entry, lines }) => toEntry(entry, lines));
    },

    async liveSources(businessId) {
      const rows = await databaseForOperation(database).select({
        kind: journalEntries.sourceKind, id: journalEntries.sourceId, date: journalEntries.entryDate, createdAt: journalEntries.createdAt,
        lines: sql<string>`string_agg(${journalLines.accountKey} || '=' || (${journalLines.debit} - ${journalLines.credit})::text, chr(10))`,
      }).from(journalEntries)
        .innerJoin(journalLines, and(eq(journalLines.businessId, journalEntries.businessId), eq(journalLines.entryId, journalEntries.id)))
        .where(and(eq(journalEntries.businessId, businessId), isNull(journalEntries.reversesEntryId), NOT_REVERSED))
        .groupBy(journalEntries.id);
      return new Map(rows.map((row) => {
        const accounts = new Map<AccountKey, number>();
        for (const line of row.lines.split("\n")) {
          const at = line.lastIndexOf("=");
          accounts.set(line.slice(0, at), (accounts.get(line.slice(0, at)) ?? 0) + parsePounds(line.slice(at + 1)));
        }
        return [`${row.kind}:${row.id}`, { date: row.date, createdAt: row.createdAt.toISOString(), accounts }];
      }));
    },

    async balances(businessId, range) {
      const rows = await databaseForOperation(database).select({
        account: journalLines.accountKey,
        total: sql<string>`SUM(${journalLines.debit} - ${journalLines.credit})::text`,
      }).from(journalLines)
        .innerJoin(journalEntries, and(eq(journalEntries.businessId, journalLines.businessId), eq(journalEntries.id, journalLines.entryId)))
        .where(and(eq(journalLines.businessId, businessId), lte(journalEntries.entryDate, range.to), range.from ? gte(journalEntries.entryDate, range.from) : undefined))
        .groupBy(journalLines.accountKey);
      return new Map<AccountKey, number>(rows.map((row) => [row.account, parsePounds(row.total)]));
    },

    lock: (businessId, range, actorId) => run(async (db) => {
      await db.insert(periodLocks).values({ id: randomUUID(), businessId, fromDate: range.from, toDate: range.to, kind: range.kind, reason: range.reason, lockedBy: actorId });
    }),

    unlock: (businessId, range, reason, actorId) => run(async (db) => {
      const overlapping = await db.select().from(periodLocks)
        .where(and(eq(periodLocks.businessId, businessId), isNull(periodLocks.unlockedAt), lte(periodLocks.fromDate, range.to), gte(periodLocks.toDate, range.from)))
        .orderBy(asc(periodLocks.fromDate));
      for (const lock of overlapping) {
        // A lock is never deleted: it is stamped, and what sticks out on either side is locked again as a new row.
        await db.update(periodLocks).set({ unlockedAt: new Date(), unlockReason: reason, unlockedBy: actorId })
          .where(and(eq(periodLocks.businessId, businessId), eq(periodLocks.id, lock.id)));
        const remainders = [
          lock.fromDate < range.from ? { fromDate: lock.fromDate, toDate: shiftDay(range.from, -1) } : null,
          lock.toDate > range.to ? { fromDate: shiftDay(range.to, 1), toDate: lock.toDate } : null,
        ];
        for (const part of remainders) {
          if (!part) continue;
          await db.insert(periodLocks).values({ id: randomUUID(), businessId, ...part, kind: lock.kind, reason: lock.reason, lockedBy: lock.lockedBy, lockedAt: lock.lockedAt });
        }
      }
    }),

    async isLocked(businessId, date) {
      return lockedOn(databaseForOperation(database), businessId, date);
    },
  };
}
