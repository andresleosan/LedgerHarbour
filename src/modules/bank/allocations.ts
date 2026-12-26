import { randomUUID } from "node:crypto";

import { parsePounds } from "../accounting/money";
import { MONEY_ERROR_CODES, MoneyError, resolveDefaultMoneyRepository, type MoneyRepository, type Movement } from "../accounting/money-repository";
import { assertPeriodOpen, type AccountKey, type LedgerStore } from "../ledger/contract";
import { resolveDefaultLedgerStore } from "../ledger/memory-ledger-store";
import { emit, type Allocation, type AllocationReader, type AllocationWriter, type EventHandler, type OpenItem, type OpenItemSource } from "../registry/contract";
import type { OnboardingRepository } from "../tenancy/business-service";
import type { BusinessId, UserId } from "../tenancy/types";
import { resolveDefaultBankRepository, type BankRepository, type StoredAllocation } from "./repository";

export const ALLOCATION_ERROR_CODES = {
  INVALID_ALLOCATION: "INVALID_ALLOCATION",
  UNKNOWN_SOURCE: "UNKNOWN_SOURCE",
  ITEM_NOT_FOUND: "ITEM_NOT_FOUND",
  WRONG_DIRECTION: "WRONG_DIRECTION",
  OVER_ALLOCATED: "OVER_ALLOCATED",
  MOVEMENT_NOT_FOUND: "MOVEMENT_NOT_FOUND",
} as const;
export type AllocationErrorCode = (typeof ALLOCATION_ERROR_CODES)[keyof typeof ALLOCATION_ERROR_CODES];

export class AllocationError extends Error {
  readonly name = "AllocationError";
  constructor(readonly code: AllocationErrorCode) {
    super(`The allocation cannot be saved (${code}).`);
  }
}

export interface AllocationDependencies {
  bank?: BankRepository;
  money?: MoneyRepository;
  ledger?: LedgerStore;
  /** Stores the audit event when a handler fails inside `emit`; the runtime one when absent. */
  tenancy?: OnboardingRepository;
  /** The open item sources; the composed registry when absent (loaded lazily, the registry imports this module). */
  sources?: () => Promise<readonly OpenItemSource[]> | readonly OpenItemSource[];
  /** As in BankDependencies: the last look at the line before it is matched. */
  stillWaits?: () => Promise<void>;
}

async function defaultSources(): Promise<readonly OpenItemSource[]> {
  return (await import("../registry")).registry.openItemSources;
}

function resolve(dependencies: AllocationDependencies) {
  return {
    bank: dependencies.bank ?? resolveDefaultBankRepository(),
    money: dependencies.money ?? resolveDefaultMoneyRepository(),
    ledger: dependencies.ledger ?? resolveDefaultLedgerStore(),
    tenancy: dependencies.tenancy,
    sources: dependencies.sources ?? defaultSources,
  };
}

const toAllocation = (stored: StoredAllocation): Allocation => ({
  id: stored.id,
  movementId: stored.movementId,
  source: stored.source,
  itemId: stored.itemId,
  account: stored.account,
  ...(stored.contactId ? { contactId: stored.contactId } : {}),
  amountPence: stored.amountPence,
  date: stored.date,
});

/** Allocations whose movement still exists; a deleted movement settles nothing. */
export async function liveAllocations(money: MoneyRepository, businessId: BusinessId, rows: StoredAllocation[]): Promise<StoredAllocation[]> {
  const live: StoredAllocation[] = [];
  const checked = new Map<string, boolean>();
  for (const row of rows) {
    if (!checked.has(row.movementId)) {
      const movement = await money.findMovement(row.movementId, businessId);
      checked.set(row.movementId, Boolean(movement && movement.deletedAt === null));
    }
    if (checked.get(row.movementId)) live.push(row);
  }
  return live;
}

export function createAllocationReader(bank?: BankRepository, money?: MoneyRepository): AllocationReader {
  const repositories = () => ({ bank: bank ?? resolveDefaultBankRepository(), money: money ?? resolveDefaultMoneyRepository() });
  return {
    async forItem(businessId, source, itemId) {
      const { bank: store, money: moneyRows } = repositories();
      return (await liveAllocations(moneyRows, businessId, await store.listAllocationsForItem(businessId, source, itemId))).map(toAllocation);
    },
    async forMovement(businessId, movementId) {
      const { bank: store, money: moneyRows } = repositories();
      return (await liveAllocations(moneyRows, businessId, await store.listAllocationsForMovement(businessId, movementId))).map(toAllocation);
    },
  };
}

/**
 * What was still owed on `dateInclusive` for an item whose full value was `totalPence`
 * (negative for money out): the total less every allocation dated on or before that day.
 * An invoice of -10000 paid by -6000 on 2026-12-20 and -4000 on 2027-01-10 owes -4000 at 2026-12-31 and 0 after.
 */
export function outstandingAt(totalPence: number, allocations: ReadonlyArray<Pick<Allocation, "amountPence" | "date">>, dateInclusive: string): number {
  return allocations.reduce((left, allocation) => (allocation.date <= dateInclusive ? left - allocation.amountPence : left), totalPence);
}

/** The cumulative amount settled against an item, as `OpenItemSource.settled` expects it: a positive number of pence. */
function settledTotal(rows: StoredAllocation[], account: AccountKey): { total: number; date: string } {
  const mine = rows.filter((row) => row.account === account);
  const total = Math.abs(mine.reduce((sum, row) => sum + row.amountPence, 0));
  const date = mine.reduce((latest, row) => (row.date > latest ? row.date : latest), "");
  return { total, date };
}

type Resolved = ReturnType<typeof resolve>;

/** Tells an item's source the new cumulative total allocated to it. */
async function notifySource(resolved: Resolved, sources: readonly OpenItemSource[], businessId: BusinessId, source: string, itemId: string, account: AccountKey): Promise<void> {
  const target = sources.find((candidate) => candidate.source === source);
  if (!target) return;
  const rows = await liveAllocations(resolved.money, businessId, await resolved.bank.listAllocationsForItem(businessId, source, itemId));
  const { total, date } = settledTotal(rows, account);
  await target.settled(businessId, itemId, total, date);
}

async function loadMovement(resolved: Resolved, businessId: BusinessId, movementId: string): Promise<Movement> {
  const movement = typeof movementId === "string" ? await resolved.money.findMovement(movementId, businessId) : null;
  if (!movement || movement.deletedAt !== null) throw new AllocationError(ALLOCATION_ERROR_CODES.MOVEMENT_NOT_FOUND);
  return movement;
}

/** What a movement pays decides what its year says: once closed it stays, until the year is opened again. */
async function assertYearOpen(money: MoneyRepository, businessId: BusinessId, movement: Movement | null): Promise<void> {
  if (movement && (await money.findYear(movement.financialYearId, businessId))?.status !== "open") throw new MoneyError(MONEY_ERROR_CODES.FINANCIAL_YEAR_CLOSED);
}

/** Whether these rows of the line are all of it and all that paid their item: only then is the category it may have the whole line's. */
async function paidAllAlone(resolved: Resolved, source: OpenItemSource | undefined, businessId: BusinessId, pence: number, rows: StoredAllocation[]): Promise<boolean> {
  const [{ movementId, source: name, itemId }] = rows;
  if (rows.reduce((sum, row) => sum + Math.abs(row.amountPence), 0) !== Math.abs(pence)) return false;
  if ((await liveAllocations(resolved.money, businessId, await resolved.bank.listAllocationsForItem(businessId, name, itemId))).some((row) => row.movementId !== movementId)) return false;
  return !(await source?.list(businessId))?.some((item) => item.id === itemId);
}

/** The history of a line that waits again without the category it had, written with that change. */
export const categoryTakenOff = (line: Movement) => ({ type: "movement_updated", entityId: line.id, metadata: { financialYearId: line.financialYearId, moneyAccountId: line.moneyAccountId } });

/** `ofTheWhole` says that a line's category is right for all of it, whatever its items paid: it keeps it when they let it go. */
export function createAllocationWriter(bank?: BankRepository, dependencies: Omit<AllocationDependencies, "bank"> = {}, ofTheWhole?: (line: Movement) => Promise<boolean>): AllocationWriter {
  return {
    async allocate(businessId, movementId, parts, actorId) {
      const resolved = resolve({ ...dependencies, bank });
      const sources = await resolved.sources();
      if (!Array.isArray(parts) || parts.length === 0) throw new AllocationError(ALLOCATION_ERROR_CODES.INVALID_ALLOCATION);
      const touched = new Map<string, { source: string; itemId: string; account: AccountKey }>();
      const saved = await resolved.bank.settling(businessId, async () => {
        await dependencies.stillWaits?.();
        const movement = await loadMovement(resolved, businessId, movementId);
        // The ledger posts a transfer from its two legs alone, so an item paid by one of them would never reach the books.
        // Removing a part that is already there stays possible.
        // Nor one that is the owner's own money.
        const elsewhere = movement.transferGroupId !== null || movement.kind === "owner_in" || movement.kind === "owner_out";
        if (elsewhere && parts.some((part) => part?.amountPence !== 0)) throw new AllocationError(ALLOCATION_ERROR_CODES.INVALID_ALLOCATION);
        const pence = parsePounds(movement.amount);
        const sign = pence < 0 ? -1 : 1;
        await assertPeriodOpen(resolved.ledger, businessId, movement.movementDate);
        await assertYearOpen(resolved.money, businessId, movement);
        const existing = await resolved.bank.listAllocationsForMovement(businessId, movementId);
        const replaced = new Set(parts.map((part) => `${part.source}\u0000${part.itemId}`));
        let committed = existing.filter((row) => !replaced.has(`${row.source}\u0000${row.itemId}`)).reduce((sum, row) => sum + Math.abs(row.amountPence), 0);
        const stored: StoredAllocation[] = [];
        const lists = new Map<string, OpenItem[]>();
        let waits = false;
        for (const part of parts) {
          if (typeof part?.source !== "string" || typeof part.itemId !== "string" || !part.source || !part.itemId) throw new AllocationError(ALLOCATION_ERROR_CODES.INVALID_ALLOCATION);
          if (!Number.isSafeInteger(part.amountPence)) throw new AllocationError(ALLOCATION_ERROR_CODES.INVALID_ALLOCATION);
          const previous = existing.filter((row) => row.source === part.source && row.itemId === part.itemId);
          const magnitude = Math.abs(part.amountPence);
          if (magnitude === 0) {
            // Removing a part: the allocation goes and its source is told the smaller total.
            if (previous.length > 0 && movement.origin === "statement" && movement.headingId !== null && !(await ofTheWhole?.(movement))) {
              waits ||= !(await paidAllAlone(resolved, sources.find((candidate) => candidate.source === part.source), businessId, pence, previous));
            }
            for (const row of previous) {
              await resolved.bank.deleteAllocation(businessId, row.id);
              touched.set(`${row.source}\u0000${row.itemId}`, { source: row.source, itemId: row.itemId, account: row.account });
            }
            continue;
          }
          const source = sources.find((candidate) => candidate.source === part.source);
          if (!source) throw new AllocationError(ALLOCATION_ERROR_CODES.UNKNOWN_SOURCE);
          if (!lists.has(source.source)) lists.set(source.source, await source.list(businessId));
          const item = lists.get(source.source)!.find((candidate) => candidate.id === part.itemId);
          const alreadyHere = previous.reduce((sum, row) => sum + Math.abs(row.amountPence), 0);
          if (!item && previous.length === 0) throw new AllocationError(ALLOCATION_ERROR_CODES.ITEM_NOT_FOUND);
          const account = item?.account ?? previous[0].account;
          const contactId = item?.contactId ?? previous[0]?.contactId ?? null;
          if (item && item.outstandingPence !== 0 && Math.sign(item.outstandingPence) !== sign && alreadyHere === 0) throw new AllocationError(ALLOCATION_ERROR_CODES.WRONG_DIRECTION);
          // What this movement's earlier part (if any) already took is available again.
          const capacity = Math.abs(item?.outstandingPence ?? 0) + alreadyHere;
          if (magnitude > capacity) throw new AllocationError(ALLOCATION_ERROR_CODES.OVER_ALLOCATED);
          committed += magnitude;
          if (committed > Math.abs(pence)) throw new AllocationError(ALLOCATION_ERROR_CODES.OVER_ALLOCATED);
          stored.push(await resolved.bank.saveAllocation({
            id: randomUUID(), businessId, movementId, source: part.source, itemId: part.itemId, account, contactId,
            amountPence: sign * magnitude, date: movement.movementDate, createdAt: new Date().toISOString(),
          }));
          touched.set(`${part.source}\u0000${part.itemId}`, { source: part.source, itemId: part.itemId, account });
        }
        for (const { source, itemId, account } of touched.values()) await notifySource(resolved, sources, businessId, source, itemId, account);
        // Its category was only for what the item left of it, or one of several lines: kept, it would take in silence what is let go. All of it waits.
        const line = waits ? await resolved.money.lockMovement(movementId, businessId) : null;
        if (line && line.deletedAt === null) {
          await resolved.money.updateMovement({ ...line, headingId: null, codedByRuleId: null, updatedAt: new Date().toISOString() }, businessId);
          await resolved.tenancy?.transaction((tenancy) => tenancy.appendAuditEvent({ businessId, actorId, ...categoryTakenOff(line) }));
        }
        return stored;
      });

      await emit({ kind: "movement_allocated", businessId, movementId }, actorId, { tenancy: resolved.tenancy });
      return saved.map(toAllocation);
    },
  };
}

/**
 * Removes every allocation of a movement (it was deleted or changed beyond what its parts can cover)
 * and tells each source the smaller total. Idempotent.
 */
export async function releaseMovementAllocations(businessId: BusinessId, movementId: string, actorId: UserId, dependencies: AllocationDependencies = {}): Promise<number> {
  const resolved = resolve(dependencies);
  const sources = await resolved.sources();
  const released = await resolved.bank.settling(businessId, async () => {
    const rows = await resolved.bank.listAllocationsForMovement(businessId, movementId);
    for (const row of rows) await resolved.bank.deleteAllocation(businessId, row.id);
    for (const row of rows) await notifySource(resolved, sources, businessId, row.source, row.itemId, row.account);
    return rows.length;
  });
  if (released === 0) return 0;
  await emit({ kind: "movement_allocated", businessId, movementId }, actorId, { tenancy: resolved.tenancy });
  return released;
}

/**
 * Takes an item off every bank line that paid it, inside the caller's transaction, because the item is no more (a voided
 * invoice). Gives those lines: the caller emits `movement_allocated` for each once it has saved, and what the item took of
 * them waits to be filed again. A line in a closed period or year refuses it all, as when its part is taken back by hand.
 */
export async function releaseItemAllocations(businessId: BusinessId, source: string, itemId: string, dependencies: AllocationDependencies = {}): Promise<string[]> {
  const { bank, money, ledger } = resolve(dependencies);
  return bank.settling(businessId, async () => {
    const rows = await bank.listAllocationsForItem(businessId, source, itemId);
    for (const row of await liveAllocations(money, businessId, rows)) {
      await assertPeriodOpen(ledger, businessId, row.date);
      await assertYearOpen(money, businessId, await money.findMovement(row.movementId, businessId));
    }
    for (const row of rows) await bank.deleteAllocation(businessId, row.id);
    return [...new Set(rows.map((row) => row.movementId))];
  });
}

/**
 * After a movement changes: a deleted one, or one whose amount no longer covers its parts, loses them;
 * a moved one carries its new date to the parts so "outstanding at a date" stays right.
 */
export async function syncMovementAllocations(businessId: BusinessId, movementId: string, actorId: UserId, dependencies: AllocationDependencies = {}): Promise<void> {
  const resolved = resolve(dependencies);
  // Most lines have no parts: that is asked first, without waiting for a turn.
  if ((await resolved.bank.listAllocationsForMovement(businessId, movementId)).length === 0) return;
  const sources = await resolved.sources();
  const holds = await resolved.bank.settling(businessId, async () => {
    const rows = await resolved.bank.listAllocationsForMovement(businessId, movementId);
    const movement = await resolved.money.findMovement(movementId, businessId);
    const pence = movement && movement.deletedAt === null ? parsePounds(movement.amount) : null;
    const covered = pence !== null && rows.every((row) => Math.sign(row.amountPence) === Math.sign(pence)) && rows.reduce((sum, row) => sum + Math.abs(row.amountPence), 0) <= Math.abs(pence);
    if (!movement || !covered) return false;
    const moved = rows.filter((row) => row.date !== movement.movementDate);
    for (const row of moved) await resolved.bank.saveAllocation({ ...row, date: movement.movementDate });
    for (const row of moved) await notifySource(resolved, sources, businessId, row.source, row.itemId, row.account);
    return true;
  });
  if (!holds) await releaseMovementAllocations(businessId, movementId, actorId, dependencies);
}

/** The event handlers of this module; `dependencies` is a function so the runtime context is read at event time. */
export function createAllocationHandlers(dependencies: () => Promise<AllocationDependencies> | AllocationDependencies) {
  const handler: EventHandler = async (event, actorId) => {
    if (event.kind !== "movement_deleted" && event.kind !== "movement_saved") return;
    await syncMovementAllocations(event.businessId, event.movementId, actorId, await dependencies());
  };
  return handler;
}
