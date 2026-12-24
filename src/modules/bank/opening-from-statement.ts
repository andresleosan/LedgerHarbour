import { formatPence, parsePounds } from "../accounting/money";
import type { FinancialYear, MoneyRepository } from "../accounting/money-repository";
import { openingYearOf } from "../accounting/openings";
import type { LedgerStore } from "../ledger/contract";
import { positionAccounts } from "../ledger/opening-position-entry";
import type { AuditEvent } from "../tenancy/business-service";
import type { BusinessId } from "../tenancy/types";
import type { BankRepository } from "./repository";

const OPENING_SET = "money_account_opening_balance_set";
/** Marks the opening balance that came from a statement: only that one moves when an earlier statement arrives. */
const FROM_STATEMENT = "statement";

export interface OpeningBooks {
  money: MoneyRepository;
  bank: BankRepository;
  ledger: LedgerStore;
  audit: (event: Pick<AuditEvent, "type" | "entityId"> & { metadata: Record<string, unknown> }) => Promise<void>;
  events: () => Promise<AuditEvent[]>;
}

/** The year the account begins in (the open one, for an account with nothing yet), while its opening can still be written. */
async function yearToOpen(books: Pick<OpeningBooks, "money" | "ledger">, businessId: BusinessId, accountId: string | null): Promise<FinancialYear | null> {
  const year = (accountId === null ? null : await openingYearOf(books.money, businessId, accountId)) ?? (await books.money.listYears(businessId)).find((candidate) => candidate.status === "open");
  return year?.status === "open" && !(await books.ledger.isLocked(businessId, year.startDate)) ? year : null;
}

/** What the account held on the first day of the year, for it to hold `pence` when `date` begins. */
async function openingFor(money: MoneyRepository, businessId: BusinessId, year: FinancialYear, accountId: string, at: { date: string; pence: number }): Promise<number> {
  const before = (await money.listMovements(businessId, year.id, accountId)).filter((movement) => movement.movementDate < at.date);
  return at.pence - before.reduce((sum, movement) => sum + parsePounds(movement.amount), 0);
}

/**
 * The opening balance a statement gives an account that has none, or null: only the first statement with balances says it,
 * and never over one that somebody put, here or in the year's opening position. Null as the account means one still to make.
 */
export async function openingOffered(books: Pick<OpeningBooks, "money" | "bank" | "ledger">, businessId: BusinessId, accountId: string | null, statement: { start: string | null; openingPence: number | null }, ownPeriodId?: string): Promise<number | null> {
  if (statement.start === null || statement.openingPence === null) return null;
  const year = await yearToOpen(books, businessId, accountId);
  if (!year || statement.start < year.startDate || statement.start > year.endDate) return null;
  if (accountId === null) return statement.openingPence === 0 ? null : statement.openingPence;
  if ((await books.money.listOpenings(businessId, year.id)).has(accountId) || (await positionAccounts(books.ledger, businessId, (await books.money.listYears(businessId))[0].startDate)).has(accountId)) return null;
  if ((await books.bank.listStatementPeriods(businessId, accountId)).some((period) => period.id !== ownPeriodId && period.openingPence !== null)) return null;
  const pence = await openingFor(books.money, businessId, year, accountId, { date: statement.start, pence: statement.openingPence });
  return pence === 0 ? null : pence;
}

/** Inside the import: the account begins with what its first statement says. */
export async function openFromStatement(books: OpeningBooks, businessId: BusinessId, accountId: string, period: { id: string; periodStart: string; openingPence: number | null }): Promise<void> {
  const pence = await openingOffered(books, businessId, accountId, { start: period.periodStart, openingPence: period.openingPence }, period.id);
  if (pence !== null) await save(books, businessId, (await yearToOpen(books, businessId, accountId))!, accountId, pence);
}

/**
 * Inside every import: an opening that came from a statement follows the earliest one there is, so lines from before it do
 * not count twice. One put by hand never moves.
 */
export async function followEarlierStatement(books: OpeningBooks, businessId: BusinessId, accountId: string): Promise<void> {
  const year = await yearToOpen(books, businessId, accountId);
  const said = year ? (await books.money.listOpenings(businessId, year.id)).get(accountId) : undefined;
  if (!year || said === undefined) return;
  const last = (await books.events()).filter((event) => event.type === OPENING_SET && event.entityId === accountId).at(-1);
  if (last?.metadata?.from !== FROM_STATEMENT) return;
  const earliest = (await books.bank.listStatementPeriods(businessId, accountId)).filter((period) => period.openingPence !== null && period.periodStart >= year.startDate).sort((left, right) => left.periodStart.localeCompare(right.periodStart))[0];
  if (!earliest) return;
  const pence = await openingFor(books.money, businessId, year, accountId, { date: earliest.periodStart, pence: earliest.openingPence! });
  if (pence !== parsePounds(said)) await save(books, businessId, year, accountId, pence);
}

async function save(books: OpeningBooks, businessId: BusinessId, year: FinancialYear, accountId: string, pence: number): Promise<void> {
  await books.money.setOpening(businessId, accountId, year.id, formatPence(pence));
  await books.audit({ type: OPENING_SET, entityId: accountId, metadata: { financialYearId: year.id, from: FROM_STATEMENT } });
}

