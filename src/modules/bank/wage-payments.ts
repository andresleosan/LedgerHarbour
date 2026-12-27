import { parsePounds } from "../accounting/money";
import type { Movement } from "../accounting/money-repository";
import { LedgerError } from "../ledger/contract";
import { SYSTEM } from "../ledger/standard-chart";
import { createPayrollOpenItemSources } from "../payroll/registration";
import type { PayRun } from "../payroll/repository";
import type { WagePayments } from "../payroll/wage-payments";
import type { PersistenceContext } from "../persistence/repository-factory";
import type { AllocationWriter } from "../registry/contract";
import type { BusinessId, UserId } from "../tenancy/types";
import { createAllocationWriter, liveAllocations } from "./allocations";

/** The open item of a run's take-home pay (../payroll/registration.ts). */
const NET_PAY = "net_pay";

interface WageBooks {
  money: PersistenceContext["moneyRepository"];
  bank: PersistenceContext["bankRepository"];
  chart: Pick<PersistenceContext["ledgerRepository"], "listHeadingMap">;
  ledger: PersistenceContext["ledgerStore"];
  allocations: AllocationWriter;
}

/** Wages paid in the first days of the next month are of this one. */
const PAID_AFTER_DAYS = 7;

function addDays(date: string, days: number): string {
  const moved = new Date(`${date}T00:00:00Z`);
  moved.setUTCDate(moved.getUTCDate() + days);
  return moved.toISOString().slice(0, 10);
}

/** Money out of the run's month that was filed as wages and pays nothing known: it may be this run's pay. */
async function filedAsWages(books: WageBooks, businessId: BusinessId, run: Pick<PayRun, "period" | "runDate">): Promise<Movement[]> {
  const from = `${run.period}-01`;
  const [year, month] = run.period.split("-").map(Number);
  const monthEnd = new Date(Date.UTC(year, month, 0)).toISOString().slice(0, 10);
  const to = addDays(run.runDate > monthEnd ? run.runDate : monthEnd, PAID_AFTER_DAYS);
  const accounts = await books.chart.listHeadingMap(businessId);
  const paying = new Set((await books.bank.listAllocations(businessId)).map((allocation) => allocation.movementId));
  const found: Movement[] = [];
  for (const financialYear of await books.money.listYears(businessId)) {
    if (financialYear.status !== "open" || financialYear.endDate < from || financialYear.startDate > to) continue;
    for (const movement of await books.money.listMovements(businessId, financialYear.id)) {
      if (movement.movementDate < from || movement.movementDate > to || parsePounds(movement.amount) >= 0) continue;
      if (movement.headingId === null || accounts.get(movement.headingId) !== SYSTEM.wages) continue;
      if (movement.origin === "invoice" || movement.transferGroupId !== null || (movement.kind ?? "ordinary") !== "ordinary" || paying.has(movement.id)) continue;
      if (!(await books.ledger.isLocked(businessId, movement.movementDate))) found.push(movement);
    }
  }
  return found.sort((left, right) => left.movementDate.localeCompare(right.movementDate) || left.narrative.localeCompare(right.narrative));
}

/** The payments the owner named become the payment of the run, up to its take-home pay; what one has over stays filed as wages. */
async function join(books: WageBooks, businessId: BusinessId, run: Pick<PayRun, "id" | "netPence">, movementIds: readonly string[], actorId: UserId): Promise<void> {
  let left = run.netPence - (await books.bank.listAllocationsForItem(businessId, NET_PAY, run.id)).reduce((sum, allocation) => sum + Math.abs(allocation.amountPence), 0);
  for (const movementId of movementIds) {
    const movement = await books.money.findMovement(movementId, businessId);
    if (!movement || movement.deletedAt !== null) continue;
    const pence = Math.min(left, -parsePounds(movement.amount));
    if (pence <= 0) continue;
    await books.allocations.allocate(businessId, movement.id, [{ source: NET_PAY, itemId: run.id, amountPence: -pence }], actorId);
    left -= pence;
  }
}

/** What the payments of a run have over its take-home pay, once corrected to less, comes off them, the latest first. */
async function trim(books: WageBooks, businessId: BusinessId, run: Pick<PayRun, "id" | "netPence">, actorId: UserId): Promise<void> {
  const paid = (await liveAllocations(books.money, businessId, await books.bank.listAllocationsForItem(businessId, NET_PAY, run.id)))
    .map(({ movementId, amountPence, date }) => ({ movementId, date, pence: Math.abs(amountPence) })).sort((left, right) => right.date.localeCompare(left.date));
  let over = paid.reduce((sum, part) => sum + part.pence, 0) - run.netPence;
  for (const { movementId, pence } of paid) {
    if (over <= 0) return;
    const off = Math.min(over, pence);
    await books.allocations.allocate(businessId, movementId, [{ source: NET_PAY, itemId: run.id, amountPence: off - pence }], actorId);
    over -= off;
  }
}

/** What paid a run pays the one of its month that takes its place. The books do not change: both owe it to the staff. */
async function move(books: WageBooks, businessId: BusinessId, fromId: string, toId: string): Promise<void> {
  const there = new Map((await books.bank.listAllocationsForItem(businessId, NET_PAY, toId)).map((row) => [row.movementId, row.amountPence]));
  for (const row of await books.bank.listAllocationsForItem(businessId, NET_PAY, fromId)) {
    await books.bank.deleteAllocation(businessId, row.id);
    await books.bank.saveAllocation({ ...row, itemId: toId, amountPence: row.amountPence + (there.get(row.movementId) ?? 0) });
  }
}

/** A cancelled run is paid by nothing: each payment filed as wages is wages again, and what had another category for the rest of it waits. */
async function release(books: WageBooks, businessId: BusinessId, payRunId: string, actorId: UserId): Promise<void> {
  const paidBy = new Set((await books.bank.listAllocationsForItem(businessId, NET_PAY, payRunId)).map((allocation) => allocation.movementId));
  const open = new Set((await books.money.listYears(businessId)).filter((year) => year.status === "open").map((year) => year.id));
  const payments = (await Promise.all([...paidBy].map((movementId) => books.money.findMovement(movementId, businessId)))).filter((movement) => movement?.deletedAt === null);
  // All of them or none: one of a closed year stays as it is.
  if (payments.some((movement) => !open.has(movement!.financialYearId))) throw new LedgerError("PERIOD_LOCKED");
  for (const movement of payments) await books.allocations.allocate(businessId, movement!.id, [{ source: NET_PAY, itemId: payRunId, amountPence: 0 }], actorId);
}

/** The bank's side of a pay run: it matches payments that are already there, and writes none. */
export function wagePayments(persistence: PersistenceContext): WagePayments {
  const { moneyRepository: money, bankRepository: bank, ledgerRepository: chart, ledgerStore: ledger, tenancyRepository: tenancy } = persistence;
  const sources = createPayrollOpenItemSources({
    payroll: async () => persistence.payrollRepository, ledger: async () => ledger, allocations: async () => persistence.allocationReader,
    profiles: async () => persistence.profileReader, today: () => new Date().toISOString().slice(0, 10),
  });
  const areWages = async (line: Movement) => (await chart.listHeadingMap(line.businessId)).get(line.headingId!) === SYSTEM.wages;
  const books: WageBooks = { money, bank, chart, ledger, allocations: createAllocationWriter(bank, { money, ledger, tenancy, sources: () => sources }, areWages) };
  return {
    filed: async (businessId, run) => (await filedAsWages(books, businessId, run)).map((movement) => ({ id: movement.id, date: movement.movementDate, narrative: movement.narrative, amount: movement.amount })),
    join: (businessId, run, movementIds, actorId) => join(books, businessId, run, movementIds, actorId),
    trim: (businessId, run, actorId) => trim(books, businessId, run, actorId),
    move: (businessId, fromId, toId) => move(books, businessId, fromId, toId),
    release: (businessId, payRunId, actorId) => release(books, businessId, payRunId, actorId),
    settling: (businessId, operation) => money.transaction(() => bank.settling(businessId, operation)),
  };
}
