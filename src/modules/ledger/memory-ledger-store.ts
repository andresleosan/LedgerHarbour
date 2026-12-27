import { randomUUID } from "node:crypto";

import { LedgerError, type AccountKey, type ChartReader, type JournalEntry, type JournalLineInput, type LedgerStore, type PostingInput, type SourceKind } from "./contract";
import type { BusinessId } from "../tenancy/types";
import { liveEntries } from "./live-entries";

interface LockRange {
  from: string;
  to: string;
  kind: "month" | "gst_period" | "year";
  reason: string;
}

interface BusinessBook {
  entries: JournalEntry[];
  locks: LockRange[];
}

/** Bank accounts exist per money account and are never in the standard chart list. */
const BANK_PREFIX = "bank:";

function lineSignature(line: JournalLineInput): string {
  return JSON.stringify([line.account, line.debitPence, line.creditPence, line.contactId ?? null, line.gstTreatment ?? null, line.gstSide ?? null, line.memo ?? null]);
}

function sameLines(left: JournalLineInput[], right: JournalLineInput[]): boolean {
  if (left.length !== right.length) return false;
  const a = left.map(lineSignature).sort();
  const b = right.map(lineSignature).sort();
  return a.every((value, index) => value === b[index]);
}

function validate(input: PostingInput): void {
  if (!Array.isArray(input.lines) || input.lines.length === 0) throw new LedgerError("EMPTY_ENTRY");
  let debit = 0;
  let credit = 0;
  for (const line of input.lines) {
    const { debitPence, creditPence } = line;
    const valid = Number.isSafeInteger(debitPence) && Number.isSafeInteger(creditPence)
      && debitPence >= 0 && creditPence >= 0 && (debitPence === 0) !== (creditPence === 0);
    if (!valid) throw new LedgerError("UNBALANCED");
    debit += debitPence;
    credit += creditPence;
  }
  if (debit !== credit) throw new LedgerError("UNBALANCED");
}

export interface MemoryLedgerOptions {
  /** When given, a line on an account the chart does not list (and that is not `bank:<id>`) is `UNKNOWN_ACCOUNT`. */
  chart?: ChartReader;
}

export function createMemoryLedgerStore(options: MemoryLedgerOptions = {}): LedgerStore {
  const books = new Map<BusinessId, BusinessBook>();
  const book = (businessId: BusinessId): BusinessBook => {
    let existing = books.get(businessId);
    if (!existing) {
      existing = { entries: [], locks: [] };
      books.set(businessId, existing);
    }
    return existing;
  };
  const locked = (businessId: BusinessId, date: string) => book(businessId).locks.some((lock) => lock.from <= date && date <= lock.to);

  /** The newest entry of the source that is not a reversal and has not been reversed. */
  const liveEntry = (businessId: BusinessId, sourceKind: SourceKind, sourceId: string): JournalEntry | undefined => {
    const { entries } = book(businessId);
    const reversed = new Set(entries.flatMap((entry) => (entry.reversesEntryId ? [entry.reversesEntryId] : [])));
    return [...entries].reverse().find((entry) => entry.sourceKind === sourceKind && entry.sourceId === sourceId && entry.reversesEntryId === null && !reversed.has(entry.id));
  };

  const append = (entry: Omit<JournalEntry, "id" | "createdAt">): JournalEntry => {
    const stored: JournalEntry = { ...entry, lines: entry.lines.map((line) => ({ ...line })), id: randomUUID(), createdAt: new Date().toISOString() };
    book(entry.businessId).entries.push(stored);
    return stored;
  };

  const reversalOf = (original: JournalEntry, date: string): JournalEntry => {
    // The reversal keeps the original's date when that period is open, otherwise it lands on `date`.
    const reversalDate = locked(original.businessId, original.date) ? date : original.date;
    if (locked(original.businessId, reversalDate)) throw new LedgerError("PERIOD_LOCKED");
    return append({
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
  };

  const assertKnownAccounts = async (input: PostingInput) => {
    if (!options.chart) return;
    const known = new Set((await options.chart.listAccounts(input.businessId)).map((account) => account.key));
    for (const line of input.lines) {
      if (!line.account.startsWith(BANK_PREFIX) && !known.has(line.account)) throw new LedgerError("UNKNOWN_ACCOUNT");
    }
  };

  return {
    async post(input) {
      validate(input);
      await assertKnownAccounts(input);
      const live = liveEntry(input.businessId, input.sourceKind, input.sourceId);
      if (live && live.date === input.date && sameLines(live.lines, input.lines)) return [live];
      if (locked(input.businessId, input.date)) throw new LedgerError("PERIOD_LOCKED");
      const written: JournalEntry[] = [];
      if (live) written.push(reversalOf(live, input.date));
      const version = Math.max(0, ...book(input.businessId).entries.filter((entry) => entry.sourceKind === input.sourceKind && entry.sourceId === input.sourceId).map((entry) => entry.version)) + 1;
      written.push(append({ ...input, version, postingKey: `${input.sourceKind}:${input.sourceId}:${version}`, reversesEntryId: null }));
      return written;
    },

    async voidSource(businessId, sourceKind, sourceId, date) {
      const live = liveEntry(businessId, sourceKind, sourceId);
      return live ? [reversalOf(live, date)] : [];
    },

    async liveSources(businessId) {
      return new Map(liveEntries(book(businessId).entries).map((entry) => {
        const accounts = new Map<AccountKey, number>();
        for (const line of entry.lines) accounts.set(line.account, (accounts.get(line.account) ?? 0) + line.debitPence - line.creditPence);
        return [`${entry.sourceKind}:${entry.sourceId}`, { date: entry.date, createdAt: entry.createdAt, accounts }];
      }));
    },

    async listEntries(businessId, filter) {
      return book(businessId).entries
        .filter((entry) => (!filter.from || entry.date >= filter.from) && (!filter.to || entry.date <= filter.to))
        .filter((entry) => !filter.sourceKind || entry.sourceKind === filter.sourceKind)
        .filter((entry) => !filter.sourceId || entry.sourceId === filter.sourceId)
        .filter((entry) => !filter.documentId || entry.documentId === filter.documentId)
        .filter((entry) => !filter.account || entry.lines.some((line) => line.account === filter.account))
        .map((entry) => ({ ...entry, lines: entry.lines.map((line) => ({ ...line })) }));
    },

    async balances(businessId, range) {
      const totals = new Map<AccountKey, number>();
      for (const entry of book(businessId).entries) {
        if (entry.date > range.to || (range.from && entry.date < range.from)) continue;
        for (const line of entry.lines) totals.set(line.account, (totals.get(line.account) ?? 0) + line.debitPence - line.creditPence);
      }
      return totals;
    },

    async lock(businessId, range) {
      book(businessId).locks.push({ from: range.from, to: range.to, kind: range.kind, reason: range.reason });
    },

    async unlock(businessId, range) {
      const kept: LockRange[] = [];
      for (const lock of book(businessId).locks) {
        if (lock.to < range.from || lock.from > range.to) {
          kept.push(lock);
          continue;
        }
        // Only the unlocked part leaves; what sticks out on either side stays locked.
        if (lock.from < range.from) kept.push({ ...lock, to: dayBefore(range.from) });
        if (lock.to > range.to) kept.push({ ...lock, from: dayAfter(range.to) });
      }
      book(businessId).locks = kept;
    },

    async isLocked(businessId, date) {
      return locked(businessId, date);
    },
  };
}

function shiftDay(date: string, days: number): string {
  const moved = new Date(`${date}T00:00:00Z`);
  moved.setUTCDate(moved.getUTCDate() + days);
  return moved.toISOString().slice(0, 10);
}
const dayBefore = (date: string) => shiftDay(date, -1);
const dayAfter = (date: string) => shiftDay(date, 1);

const DEFAULT_STORE_KEY = Symbol.for("ledgerharbour.ss.memoryLedgerStore");
type GlobalState = typeof globalThis & { [key: symbol]: unknown };

/** The process-wide memory ledger the default (memory) persistence context uses; shared across route bundles like the money repository. */
export function resolveDefaultLedgerStore(): LedgerStore {
  const state = globalThis as GlobalState;
  const existing = state[DEFAULT_STORE_KEY] as LedgerStore | undefined;
  if (existing) return existing;
  const store = createMemoryLedgerStore();
  Object.defineProperty(state, DEFAULT_STORE_KEY, { configurable: false, enumerable: false, writable: false, value: store });
  return store;
}
