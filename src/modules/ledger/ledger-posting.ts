import { parsePounds } from "../accounting/money";
import type { FinancialYear, Movement } from "../accounting/money-repository";
import { openingYearOf } from "../accounting/openings";
import type { InvoiceCodingLine } from "../invoices/invoice-coding-repository";
import type { Invoice } from "../invoices/invoice-service";
import { codingInPounds, debitedAbroad } from "../invoices/payment-shares";
import type { ProfileAt } from "../profile/contract";
import type { Allocation, DomainEvent } from "../registry/contract";
import { NotBuiltYet } from "../shared/not-built-yet";
import type { BusinessId } from "../tenancy/types";
import { LedgerError, type Account, type AccountKey, type LiveSource, type PostingInput, type SourceKind } from "./contract";
import { runtimeLedgerDeps, type LedgerDeps } from "./ledger-deps";
import { liveEntries } from "./live-entries";
import { positionAccounts, positionWith } from "./opening-position-entry";
import { contactOf, invoiceEntry, movementEntry, openingEntry, openingEquity, PAID_PRIVATELY, paidPrivatelyEntry, transferEntry, type HeadingResolver } from "./posting-rules";
import { CONTROL, bankAccountKey } from "./standard-chart";

export interface PostCount {
  /** Entries newly written. */
  posted: number;
  /** Sources whose live entry already matched, so nothing was written. */
  skipped: number;
}

const none = (): PostCount => ({ posted: 0, skipped: 0 });
function plus(total: PostCount, more: PostCount): PostCount {
  total.posted += more.posted;
  total.skipped += more.skipped;
  return total;
}

/**
 * What is saved is read and entered in the business's turn (../shared/settling.ts): of two people who change the same thing, the
 * last to enter it has read it as both left it. What was entered before a refusal stays, as each entry is right by itself.
 */
async function inTurn(deps: LedgerDeps, businessId: BusinessId, enter: () => Promise<PostCount>): Promise<PostCount> {
  let refusal: LedgerError | undefined;
  const count = await deps.bank.settling(businessId, async () => {
    try {
      return await enter();
    } catch (error) {
      if (!(error instanceof LedgerError)) throw error;
      refusal = error;
      return none();
    }
  });
  if (refusal) throw refusal;
  return count;
}

/** Posts and tells whether anything new was written: the same event twice writes nothing the second time. */
async function countedPost(deps: LedgerDeps, input: PostingInput): Promise<PostCount> {
  const before = new Set((await deps.ledger.listEntries(input.businessId, { sourceKind: input.sourceKind, sourceId: input.sourceId })).map((entry) => entry.id));
  const written = (await deps.ledger.post(input)).filter((entry) => !before.has(entry.id) && entry.reversesEntryId === null);
  return written.length > 0 ? { posted: 1, skipped: 0 } : { posted: 0, skipped: 1 };
}

function nextDay(date: string): string {
  const moved = new Date(`${date}T00:00:00Z`);
  moved.setUTCDate(moved.getUTCDate() + 1);
  return moved.toISOString().slice(0, 10);
}

/** Today, or the first day after it that is not in a locked period: where a reversal of a locked entry lands. */
export async function firstOpenDate(deps: LedgerDeps, businessId: BusinessId): Promise<string> {
  let date = deps.today();
  for (let step = 0; step < 800; step += 1) {
    if (!(await deps.ledger.isLocked(businessId, date))) return date;
    date = nextDay(date);
  }
  throw new LedgerError("PERIOD_LOCKED");
}

async function voidSource(deps: LedgerDeps, businessId: BusinessId, kind: SourceKind, sourceId: string): Promise<void> {
  const live = liveEntries(await deps.ledger.listEntries(businessId, { sourceKind: kind, sourceId }));
  if (live.length === 0) return;
  await deps.ledger.voidSource(businessId, kind, sourceId, await firstOpenDate(deps, businessId));
}

interface ChartView {
  accountOf: HeadingResolver;
}

/** The business's chart and heading map, read once. The chart is seeded for the legal form the first time. */
async function loadChart(deps: LedgerDeps, businessId: BusinessId, legalForm: "sole_trader" | "company" | "partnership"): Promise<ChartView> {
  await deps.repository.ensureChart(businessId, legalForm);
  const accounts = new Map<string, Account>((await deps.repository.listAccounts(businessId)).map((row) => [row.key, row]));
  const headingMap = await deps.repository.listHeadingMap(businessId);
  return {
    accountOf: (headingId) => {
      const key = headingId === null ? undefined : headingMap.get(headingId);
      return key === undefined ? null : accounts.get(key) ?? null;
    },
  };
}

async function allocationsOf(deps: LedgerDeps, businessId: BusinessId, movementId: string): Promise<Allocation[]> {
  try {
    return await deps.allocations.forMovement(businessId, movementId);
  } catch (error) {
    // The bank workstream has not filled the reader yet: no allocations.
    if (error instanceof NotBuiltYet) return [];
    throw error;
  }
}

/** The balance an account was opened with, and the year it starts in: the first one, unless the account came later. */
async function openingOf(deps: LedgerDeps, businessId: BusinessId, first: FinancialYear, accountId: string): Promise<{ date: string; openingPence: number; profile: ProfileAt }> {
  const year = (await openingYearOf(deps.money, businessId, accountId)) ?? first;
  return { date: year.startDate, openingPence: parsePounds((await deps.money.listOpenings(businessId, year.id)).get(accountId) ?? "0.00"), profile: await deps.profiles.profileAt(businessId, year.startDate) };
}

/**
 * The balance each money account was opened with, posted once against the start of the year it begins in. One that the
 * year's opening position already carries is in the books with it, and is left there.
 */
export async function syncOpenings(deps: LedgerDeps, businessId: BusinessId, onlyAccountId?: string): Promise<PostCount> {
  const [first] = await deps.money.listYears(businessId);
  const result = none();
  if (!first) return result;
  const accounts = (await deps.money.listAccounts(businessId)).filter((account) => onlyAccountId === undefined || account.id === onlyAccountId);
  const inPosition = await positionAccounts(deps.ledger, businessId, first.startDate);
  for (const account of accounts) {
    if (inPosition.has(account.id)) continue;
    const opening = await openingOf(deps, businessId, first, account.id);
    if (opening.openingPence === 0) {
      await voidSource(deps, businessId, "opening_position", `bank:${account.id}`);
      continue;
    }
    plus(result, await countedPost(deps, openingEntry({ businessId, moneyAccountId: account.id, ...opening })));
  }
  return result;
}

/** An opening balance said again: in the place where the books have it, the year's opening position or its own entry, and only there. */
async function reconcileOpening(deps: LedgerDeps, businessId: BusinessId, accountId: string): Promise<PostCount> {
  const [first] = await deps.money.listYears(businessId);
  if (!first) return none();
  const { openingPence, profile } = await openingOf(deps, businessId, first, accountId);
  const position = await positionWith(deps.ledger, businessId, first.startDate, accountId, openingPence, openingEquity(profile));
  if (!position) return syncOpenings(deps, businessId, accountId);
  await voidSource(deps, businessId, "opening_position", `bank:${accountId}`);
  if (position.lines.length > 0) return countedPost(deps, position);
  await voidSource(deps, businessId, "opening_position", position.sourceId);
  return none();
}

/** One entry for a transfer once both legs are live, none (and an existing one reversed) otherwise. */
async function reconcileTransfer(deps: LedgerDeps, businessId: BusinessId, transferGroupId: string, financialYearId: string): Promise<PostCount> {
  const legs = (await deps.money.listMovements(businessId, financialYearId)).filter((movement) => movement.transferGroupId === transferGroupId);
  if (legs.length !== 2) {
    await voidSource(deps, businessId, "transfer", transferGroupId);
    return none();
  }
  for (const leg of legs) await syncOpenings(deps, businessId, leg.moneyAccountId);
  return countedPost(deps, transferEntry({ businessId, transferGroupId, legs }));
}

/** The invoice a payment movement belongs to: its document and its supplier. */
async function invoiceOfMovement(deps: LedgerDeps, movement: Movement): Promise<{ documentId?: string; contactId?: string }> {
  if (!movement.sourceInvoiceId) return {};
  const invoice = await deps.invoices.findById(movement.sourceInvoiceId as Invoice["id"]);
  return invoice ? { documentId: invoice.documentId, contactId: contactOf(invoice) } : {};
}

/**
 * The contact of each allocated item the ledger can see. An allocation that carries its own `contactId` needs
 * nothing here; one against a purchase invoice takes that invoice's supplier.
 */
async function allocationContacts(deps: LedgerDeps, allocations: readonly Allocation[]): Promise<Map<string, string>> {
  const contacts = new Map<string, string>();
  for (const allocation of allocations) {
    if (allocation.contactId || !allocation.source.includes("purchase")) continue;
    const contactId = contactOf((await deps.invoices.findById(allocation.itemId as Invoice["id"])) ?? {});
    if (contactId) contacts.set(allocation.id, contactId);
  }
  return contacts;
}

/** Posts a live movement, or reverses the entry of one that is gone. A movement that does not exist is left alone. */
export async function reconcileMovement(deps: LedgerDeps, businessId: BusinessId, movementId: string, chart?: ChartView): Promise<PostCount> {
  const movement = await deps.money.findMovement(movementId, businessId);
  if (!movement) return none();
  if (movement.transferGroupId !== null) {
    // A statement line that became one leg of a transfer (LH-081) had its own entry against suspense: the transfer replaces it.
    await voidSource(deps, businessId, "movement", movement.id);
    return reconcileTransfer(deps, businessId, movement.transferGroupId, movement.financialYearId);
  }
  if (movement.deletedAt !== null) {
    await voidSource(deps, businessId, "movement", movement.id);
    return none();
  }
  await syncOpenings(deps, businessId, movement.moneyAccountId);
  const profile = await deps.profiles.profileAt(businessId, movement.movementDate);
  const view = chart ?? (await loadChart(deps, businessId, profile.legalForm));
  const allocations = await allocationsOf(deps, businessId, movement.id);
  const { documentId, contactId } = await invoiceOfMovement(deps, movement);
  const entry = await movementEntry({ businessId, movement, profile, allocations, accountOf: view.accountOf, documentId, contactId, allocationContacts: await allocationContacts(deps, allocations) });
  return countedPost(deps, entry);
}

/**
 * An invoice, its private payment and its payment movements. The services write an invoice's movements
 * without a movement event, so this is where they reach the ledger: movements that are gone have their entries reversed.
 */
export async function reconcileInvoice(deps: LedgerDeps, businessId: BusinessId, invoiceId: string): Promise<PostCount> {
  const invoice = await deps.invoices.findById(invoiceId as Invoice["id"]);
  if (!invoice || invoice.businessId !== businessId) return none();
  const result = none();
  const approved = invoice.reviewState === "approved" && !invoice.voidedAt && invoice.invoiceDate !== null;
  const privateId = `${invoice.id}${PAID_PRIVATELY}`;
  if (!approved) {
    await voidSource(deps, businessId, "purchase_invoice", invoice.id);
    await voidSource(deps, businessId, "purchase_invoice", privateId);
  } else {
    const coding: InvoiceCodingLine[] = await deps.codings.list(businessId, invoice.id);
    if (coding.length === 0) throw new LedgerError("EMPTY_ENTRY");
    const profile = await deps.profiles.profileAt(businessId, invoice.invoiceDate!);
    const chart = await loadChart(deps, businessId, profile.legalForm);
    // In a closed period the entry stays as it is, whatever its categories are linked to since: rewriting it would be refused, and its payments with it.
    const settled = await deps.ledger.isLocked(businessId, invoice.invoiceDate!) && liveEntries(await deps.ledger.listEntries(businessId, { sourceKind: "purchase_invoice", sourceId: invoice.id })).length > 0;
    plus(result, settled ? { posted: 0, skipped: 1 } : await countedPost(deps, await invoiceEntry({ businessId, invoice, coding, profile, accountOf: chart.accountOf })));
    if (invoice.paymentStatus === "paid_privately") plus(result, await countedPost(deps, paidPrivatelyEntry({ businessId, invoice, coding, profile })));
    else await voidSource(deps, businessId, "purchase_invoice", privateId);
    for (const movement of await deps.money.listInvoiceMovements(businessId, invoice.id)) plus(result, await reconcileMovement(deps, businessId, movement.id, chart));
  }
  const liveIds = new Set((approved ? await deps.money.listInvoiceMovements(businessId, invoice.id) : []).map((movement) => movement.id));
  // Whatever its date: an invoice may be paid before the day it carries.
  const stale = liveEntries(await deps.ledger.listEntries(businessId, { sourceKind: "movement", documentId: invoice.documentId }))
    .filter((entry) => entry.documentId === invoice.documentId && !liveIds.has(entry.sourceId));
  for (const entry of stale) await voidSource(deps, businessId, "movement", entry.sourceId);
  return result;
}

/** Every live movement of a money account, posted if it is not in the ledger yet. Statement imports end here. */
export async function reconcileAccount(deps: LedgerDeps, businessId: BusinessId, accountId: string): Promise<PostCount> {
  const result = plus(none(), await inTurn(deps, businessId, () => syncOpenings(deps, businessId, accountId)));
  const posted = new Set(liveEntries(await deps.ledger.listEntries(businessId, { sourceKind: "movement" })).map((entry) => entry.sourceId));
  const transfers = new Set(liveEntries(await deps.ledger.listEntries(businessId, { sourceKind: "transfer" })).map((entry) => entry.sourceId));
  for (const year of await deps.money.listYears(businessId)) {
    for (const movement of await deps.money.listMovements(businessId, year.id, accountId)) {
      const known = movement.transferGroupId === null ? posted.has(movement.id) : transfers.has(movement.transferGroupId);
      // A turn each: a long statement does not keep everybody else waiting.
      if (!known) plus(result, await inTurn(deps, businessId, () => reconcileMovement(deps, businessId, movement.id)));
    }
  }
  return result;
}

/** The handler of `registration.eventHandlers`: one switch over the events the services emit. */
export async function handleLedgerEvent(deps: LedgerDeps, event: DomainEvent): Promise<void> {
  switch (event.kind) {
    case "invoice_approved":
    case "invoice_payment_changed":
    case "invoice_voided":
    case "invoice_approval_undone":
      await inTurn(deps, event.businessId, () => reconcileInvoice(deps, event.businessId, event.invoiceId));
      return;
    case "movement_saved":
    case "movement_deleted":
    case "movement_allocated":
      await inTurn(deps, event.businessId, () => reconcileMovement(deps, event.businessId, event.movementId));
      return;
    case "statement_imported":
      await reconcileAccount(deps, event.businessId, event.accountId);
      return;
    case "opening_balance_set":
      await inTurn(deps, event.businessId, () => reconcileOpening(deps, event.businessId, event.accountId));
      return;
    case "transfer_unlinked":
      await inTurn(deps, event.businessId, () => reconcileTransfer(deps, event.businessId, event.transferGroupId, event.financialYearId));
      return;
  }
}

/**
 * Posts every existing movement and approved invoice through the same rules as a live event. Repeatable:
 * a second run finds every entry in place and writes nothing, no reversal included. It checks no actor: it runs
 * from the script `scripts/db/backfill-ledger.ts` and from tests, never from a request.
 */
export async function backfillLedger(businessId: BusinessId, givenDeps?: LedgerDeps): Promise<PostCount> {
  const deps = givenDeps ?? (await runtimeLedgerDeps());
  const result = plus(none(), await syncOpenings(deps, businessId));
  const profile = await deps.profiles.profileAt(businessId, deps.today());
  const chart = await loadChart(deps, businessId, profile.legalForm);
  for (const year of await deps.money.listYears(businessId)) {
    for (const movement of await deps.money.listMovements(businessId, year.id)) {
      // A payment movement is posted with its invoice below.
      if (movement.origin !== "invoice") plus(result, await reconcileMovement(deps, businessId, movement.id, chart));
    }
  }
  for (const invoice of await deps.invoices.listByBusinessId(businessId)) {
    if (invoice.reviewState !== "approved" || invoice.voidedAt) continue;
    plus(result, await reconcileInvoice(deps, businessId, invoice.id));
  }
  return result;
}

/** Something saved that has no live entry, or that has one it should no longer have or that says something else: the app was cut off, or refused, before its books were written. */
export interface LedgerGap {
  id: string;
  /** The day it would be entered on. */
  date: string | null;
  savedAt: string;
}

/** What an allocation pays; no category is linked to these. */
const DEBTS: readonly AccountKey[] = [CONTROL.tradeCreditors, CONTROL.tradeDebtors, CONTROL.wagesPayable, CONTROL.itisPayable, CONTROL.socialSecurityPayable];
const OWNERS: readonly AccountKey[] = [CONTROL.ownerCapital, CONTROL.ownerDrawings, CONTROL.directorLoan];

/**
 * Whether the entry of a movement says another day, amount or account than the movement does now, as `movementEntry` would write it.
 * GST is not looked at: a rate or a registration changed since does not rewrite the books. Nor does a category linked to another
 * account since, which is told apart by when it was linked: `category` is only that the line was changed after its entry.
 */
function movementStale(entry: LiveSource, movement: Movement, parts: ReadonlyArray<Pick<Allocation, "account" | "amountPence">>, headingMap: ReadonlyMap<string, AccountKey>): boolean | "category" {
  const pence = parsePounds(movement.amount);
  if (entry.date !== movement.movementDate || entry.accounts.get(bankAccountKey(movement.moneyAccountId)) !== pence) return true;
  if (movement.origin === "invoice") return false;
  const against = (account: AccountKey) => -(entry.accounts.get(account) ?? 0) * Math.sign(pence);
  if (movement.kind === "owner_in" || movement.kind === "owner_out") return !OWNERS.some((account) => against(account) === Math.abs(pence));
  const paid = new Map<AccountKey, number>();
  for (const part of parts) paid.set(part.account, (paid.get(part.account) ?? 0) + Math.abs(part.amountPence));
  const rest = [...paid.values()].reduce((left, share) => left - share, Math.abs(pence));
  const category = movement.headingId === null ? CONTROL.suspense : headingMap.get(movement.headingId);
  for (const [account, share] of paid) if (rest > 0 && account === category ? against(account) < share : against(account) !== share) return true;
  if (rest <= 0) return false;
  if (DEBTS.some((account) => !paid.has(account) && account !== category && against(account) > 0)) return true;
  if (movement.headingId === null) return against(CONTROL.suspense) !== rest;
  return category !== undefined && movement.updatedAt > entry.createdAt && against(category) <= 0 ? "category" : false;
}

/** The same for an approved invoice, by its day and its total. One of a closed period stays as it was entered (reconcileInvoice). */
async function invoiceStale(deps: LedgerDeps, invoice: Invoice, entry: LiveSource, privately: LiveSource | undefined): Promise<boolean> {
  const owed = (from: LiveSource) => Math.abs(from.accounts.get(CONTROL.tradeCreditors) ?? 0);
  const says = (pence: number) => [entry, ...(privately ? [privately] : [])].every((one) => one.date === invoice.invoiceDate && owed(one) === pence);
  if (says(debitedAbroad(invoice) ?? Math.round(Number(invoice.total) * 100))) return false;
  const coding = codingInPounds(invoice, await deps.codings.list(invoice.businessId, invoice.id));
  if (coding.length === 0 || says(coding.reduce((sum, part) => sum + parsePounds(part.amount), 0))) return false;
  return !(await deps.ledger.isLocked(invoice.businessId, invoice.invoiceDate!));
}

/**
 * What the ledger is missing: live movements (a transfer counts once), and approved invoices, with the owner's own payment of them.
 * And what it still has of them once they are gone: a deleted movement, a voided invoice, an approval undone, a transfer undone.
 * And what it says of them that is no longer so: another amount, day or account, or what a line pays. Read only, with a few
 * questions whatever the size of the business.
 * ponytail: an invoice corrected to other categories of the same total, with both saves cut off, is not found here.
 */
export async function ledgerGaps(deps: LedgerDeps, businessId: BusinessId): Promise<{ movements: LedgerGap[]; invoices: LedgerGap[]; transfers: LedgerGap[] }> {
  const [live, invoices, years, allocations, headingMap] = await Promise.all([
    deps.ledger.liveSources(businessId), deps.invoices.listByBusinessId(businessId), deps.money.listYears(businessId), deps.bank.listAllocations(businessId), deps.repository.listHeadingMap(businessId),
  ]);
  const partsOf = new Map<string, typeof allocations>();
  for (const part of allocations) partsOf.set(part.movementId, [...(partsOf.get(part.movementId) ?? []), part]);
  let linked: Map<string, string> | null = null;
  const linkedAfter = async (movement: Movement) => {
    linked ??= new Map((await deps.tenancy.listAuditEvents(businessId)).filter((event) => event.type === "ledger_heading_mapped").sort((left, right) => left.createdAt.localeCompare(right.createdAt)).map((event) => [event.entityId, event.createdAt]));
    return (linked.get(movement.headingId!) ?? "") >= movement.updatedAt;
  };
  const movements: LedgerGap[] = [];
  const transfers: LedgerGap[] = [];
  const seenTransfers = new Set<string>();
  const alone = new Set<string>();
  const legs = new Map<string, number>();
  /** An entry of a transfer is of two movements, and each has to agree with it. */
  const stale = async (movement: Movement): Promise<boolean> => {
    const { transferGroupId: transfer } = movement;
    const entry = live.get(transfer === null ? `movement:${movement.id}` : `transfer:${transfer}`)!;
    if (transfer !== null) return entry.date !== movement.movementDate || entry.accounts.get(bankAccountKey(movement.moneyAccountId)) !== parsePounds(movement.amount);
    const found = movementStale(entry, movement, partsOf.get(movement.id) ?? [], headingMap);
    return found === "category" ? !(await linkedAfter(movement)) : found;
  };
  for (const movement of (await Promise.all(years.map((year) => deps.money.listMovements(businessId, year.id)))).flat()) {
    const transfer = movement.transferGroupId;
    if (transfer === null) alone.add(movement.id);
    else legs.set(transfer, (legs.get(transfer) ?? 0) + 1);
    if (transfer !== null && seenTransfers.has(transfer)) continue;
    if (live.has(transfer === null ? `movement:${movement.id}` : `transfer:${transfer}`) && !(await stale(movement))) continue;
    if (transfer !== null) seenTransfers.add(transfer);
    movements.push({ id: movement.id, date: movement.movementDate, savedAt: movement.updatedAt });
  }
  for (const key of live.keys()) {
    const id = key.startsWith("movement:") ? key.slice("movement:".length) : null;
    const gone = id === null || alone.has(id) ? null : await deps.money.findMovement(id, businessId);
    if (gone) movements.push({ id: gone.id, date: gone.movementDate, savedAt: gone.updatedAt });
    // A transfer undone: no movement remembers it, only its own entry.
    const undone = key.startsWith("transfer:") ? key.slice("transfer:".length) : null;
    if (undone === null || legs.get(undone) === 2) continue;
    const entry = liveEntries(await deps.ledger.listEntries(businessId, { sourceKind: "transfer", sourceId: undone }))[0];
    if (entry) transfers.push({ id: undone, date: entry.date, savedAt: entry.createdAt });
  }
  const behind: LedgerGap[] = [];
  for (const invoice of invoices) {
    const counts = invoice.reviewState === "approved" && !invoice.voidedAt;
    const [entry, privately] = [live.get(`purchase_invoice:${invoice.id}`), live.get(`purchase_invoice:${invoice.id}${PAID_PRIVATELY}`)];
    if ((entry !== undefined) !== counts || (privately !== undefined) !== (counts && invoice.paymentStatus === "paid_privately") || (entry && await invoiceStale(deps, invoice, entry, privately))) {
      behind.push({ id: invoice.id, date: invoice.invoiceDate, savedAt: invoice.updatedAt });
    }
  }
  return { movements, transfers, invoices: behind };
}

/** What was saved this recently may still be on its way to the books, by the hand of whoever saved it. */
const ON_ITS_WAY_MS = 60_000;
/** No screen waits for more than this; the next one goes on. */
const REPAIRS_AT_A_TIME = 200;

/**
 * Enters what `ledgerGaps` finds, by the same rules as a live event. Any number of
 * processes may do it at once: the ledger holds one entry per source and answers a second identical post with the first.
 * Each thing is read again after it is entered, until there is nothing to write: whoever changes or voids it meanwhile
 * either finds the entry and corrects it, or did so before that second look. A closed period stays as it is.
 */
export async function repairLedger(businessId: BusinessId, givenDeps?: LedgerDeps): Promise<void> {
  const deps = givenDeps ?? (await runtimeLedgerDeps());
  const gaps = await ledgerGaps(deps, businessId);
  const settled = ({ date, savedAt }: LedgerGap) => date !== null && Date.now() - Date.parse(savedAt) >= ON_ITS_WAY_MS;
  // An invoice brings its payments with it, so it goes first.
  const work = [
    ...gaps.invoices.filter(settled).map((gap) => ({ gap, enter: () => inTurn(deps, businessId, () => reconcileInvoice(deps, businessId, gap.id)) })),
    ...gaps.movements.filter(settled).map((gap) => ({ gap, enter: () => inTurn(deps, businessId, () => reconcileMovement(deps, businessId, gap.id)) })),
    // Nothing is on its way here: the entry stands from before it was undone.
    ...gaps.transfers.map((gap) => ({ gap, enter: () => inTurn(deps, businessId, async () => { await voidSource(deps, businessId, "transfer", gap.id); return none(); }) })),
  ];
  for (const { gap, enter } of work.slice(0, REPAIRS_AT_A_TIME)) {
    try {
      if (await deps.ledger.isLocked(businessId, gap.date!)) continue;
      for (let look = 0; look < 5 && (await enter()).posted > 0;) look += 1;
    } catch {
      // One that cannot be entered does not keep the others out; `ledger_in_step` goes on naming it.
    }
  }
}
