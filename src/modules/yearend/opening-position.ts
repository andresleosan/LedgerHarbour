import { formatPence } from "../accounting/money";
import type { JournalLineInput } from "../ledger/contract";
import { bankAccountKey, CONTROL } from "../ledger/standard-chart";
import type { OpenItem, OpenItemSource } from "../registry/contract";
import type { BusinessId, UserId } from "../tenancy/types";
import { dayBefore, isIsoDate } from "./dates";
import { assertYearOpen, loadYear, type YearEndDeps } from "./deps";
import { createAsset } from "./assets";
import { YearEndError } from "./types";

export interface OpeningItem { reference: string; contactName?: string; date: string; pence: number }
export interface OpeningAsset {
  description: string;
  acquiredOn: string;
  costPence: number;
  accumulatedDepreciationPence?: number;
  depreciationRatePercent?: number | null;
  isCar?: boolean;
  privateUsePercent?: number;
}
export interface OpeningPositionInput {
  /** The money accounts of the business with their balance on the last day of the previous period; an overdraft is negative. */
  bank: Array<{ accountId: string; pence: number }>;
  unpaidSuppliers?: OpeningItem[];
  unpaidCustomers?: OpeningItem[];
  stockPence?: number;
  assets?: OpeningAsset[];
  loansPence?: number;
  /** Tax pools brought forward, for the capital allowances of the first year. */
  taxPools?: Array<{ poolKey: string; label: string; pence: number }>;
  lossesBroughtForwardPence?: number;
  /** The prior accounts attached as evidence. */
  evidenceDocumentId?: string;
}

interface StoredOpeningItem { id: string; kind: "supplier" | "customer"; reference: string; contactName: string | null; date: string; amountPence: number; allocatedPence: number }

const ITEMS_KEY = "opening_items";
const SOURCE = "opening_position";

const positive = (value: unknown): value is number => typeof value === "number" && Number.isSafeInteger(value) && value > 0;
const zeroOrMore = (value: unknown): value is number => typeof value === "number" && Number.isSafeInteger(value) && value >= 0;

function validate(input: OpeningPositionInput): void {
  const bad = (message: string) => { throw new YearEndError("INVALID_INPUT", message); };
  if (!Array.isArray(input.bank)) bad("Enter the balance of each bank and cash account.");
  for (const line of input.bank) if (typeof line.accountId !== "string" || !line.accountId || !Number.isSafeInteger(line.pence)) bad("Each bank balance needs an account and an amount.");
  for (const item of [...(input.unpaidSuppliers ?? []), ...(input.unpaidCustomers ?? [])]) {
    if (!positive(item.pence) || !isIsoDate(item.date) || !item.reference?.trim()) bad("Each unpaid invoice needs a reference, a date and an amount.");
  }
  for (const asset of input.assets ?? []) {
    if (!positive(asset.costPence) || !isIsoDate(asset.acquiredOn) || !asset.description?.trim()) bad("Each asset needs a description, a date and a cost.");
    if (asset.accumulatedDepreciationPence !== undefined && !(zeroOrMore(asset.accumulatedDepreciationPence) && asset.accumulatedDepreciationPence <= asset.costPence)) bad("Depreciation so far cannot be more than the cost.");
  }
  if (input.stockPence !== undefined && !zeroOrMore(input.stockPence)) bad("Enter the stock at cost, or zero.");
  if (input.loansPence !== undefined && !zeroOrMore(input.loansPence)) bad("Enter the loans owed, or zero.");
  for (const pool of input.taxPools ?? []) if (!zeroOrMore(pool.pence) || !pool.poolKey?.trim() || !pool.label?.trim()) bad("Each tax pool needs a name and an amount.");
  if (input.lossesBroughtForwardPence !== undefined && !zeroOrMore(input.lossesBroughtForwardPence)) bad("Enter the losses brought forward, or zero.");
}

/**
 * EVI-6. One balanced entry dated the day before the year begins. The capital (or share capital) is the balancing figure.
 * Unpaid invoices become open items the bank can settle; assets enter the register; tax pools and losses wait for the year's allowances.
 * Posting the same position again changes nothing; a changed position replaces the entry.
 */
export async function postOpeningPosition(deps: YearEndDeps, businessId: BusinessId, yearId: string, input: OpeningPositionInput, actorId: UserId): Promise<{ date: string; capitalPence: number }> {
  validate(input);
  const year = await loadYear(deps, businessId, yearId);
  await assertYearOpen(deps, businessId, year);
  const date = dayBefore(year.startDate);
  const profile = await deps.profile.profileAt(businessId, year.endDate);
  const capitalAccount = profile.legalForm === "company" ? CONTROL.shareCapital : CONTROL.ownerCapital;

  const lines: JournalLineInput[] = [];
  const debit = (account: string, pence: number, memo?: string) => { if (pence !== 0) lines.push({ account, debitPence: pence, creditPence: 0, memo }); };
  const credit = (account: string, pence: number, memo?: string) => { if (pence !== 0) lines.push({ account, debitPence: 0, creditPence: pence, memo }); };
  for (const bank of input.bank) (bank.pence >= 0 ? debit : credit)(bankAccountKey(bank.accountId), Math.abs(bank.pence), "Opening balance");
  for (const item of input.unpaidCustomers ?? []) debit(CONTROL.tradeDebtors, item.pence, `Unpaid: ${item.reference}`);
  for (const item of input.unpaidSuppliers ?? []) credit(CONTROL.tradeCreditors, item.pence, `Unpaid: ${item.reference}`);
  debit(CONTROL.stock, input.stockPence ?? 0, "Stock at cost");
  for (const asset of input.assets ?? []) {
    debit(CONTROL.fixedAssets, asset.costPence, asset.description);
    credit(CONTROL.accumulatedDepreciation, asset.accumulatedDepreciationPence ?? 0, asset.description);
  }
  credit(CONTROL.loans, input.loansPence ?? 0, "Loans");
  const debits = lines.reduce((sum, line) => sum + line.debitPence, 0);
  const credits = lines.reduce((sum, line) => sum + line.creditPence, 0);
  const capitalPence = debits - credits;
  if (capitalPence >= 0) credit(capitalAccount, capitalPence, "Capital (balancing figure)");
  else debit(capitalAccount, -capitalPence, "Capital (balancing figure)");
  if (lines.length === 0) throw new YearEndError("INVALID_INPUT", "Enter at least one balance.");

  await deps.ledger.post({ businessId, sourceKind: "opening_position", sourceId: "opening", date, narrative: "Opening position", documentId: input.evidenceDocumentId, lines });
  // One balance for each account, the last one said: Movimientos and Ajustes show this one, and its own entry goes.
  if ((await deps.money.listYears(businessId))[0]?.id === yearId) {
    for (const bank of input.bank) {
      await deps.money.setOpening(businessId, bank.accountId, yearId, formatPence(bank.pence));
      await deps.tenancy.transaction((tenancy) => tenancy.appendAuditEvent({ businessId, actorId, type: "money_account_opening_balance_set", entityId: bank.accountId, metadata: { financialYearId: yearId } }));
      await deps.ledger.voidSource(businessId, "opening_position", `bank:${bank.accountId}`, year.startDate);
    }
  }

  const previous = (await deps.repository.getAnswer(businessId, yearId, ITEMS_KEY))?.answer as { items?: StoredOpeningItem[] } | null | undefined;
  const carried = new Map((previous?.items ?? []).map((item) => [item.id, item.allocatedPence]));
  const items: StoredOpeningItem[] = [
    ...(input.unpaidSuppliers ?? []).map((item, index) => ({ id: `${businessId}:opening:supplier:${index}`, kind: "supplier" as const, item })),
    ...(input.unpaidCustomers ?? []).map((item, index) => ({ id: `${businessId}:opening:customer:${index}`, kind: "customer" as const, item })),
  ].map(({ id, kind, item }) => ({ id, kind, reference: item.reference.trim(), contactName: item.contactName?.trim() || null, date: item.date, amountPence: item.pence, allocatedPence: Math.min(carried.get(id) ?? 0, item.pence) }));
  await deps.repository.saveAnswer({ businessId, financialYearId: yearId, questionKey: ITEMS_KEY, answer: { items }, answeredBy: actorId });

  for (const [index, asset] of (input.assets ?? []).entries()) {
    const created = await createAsset(deps, businessId, { id: `${businessId}:opening:asset:${index}`, description: asset.description, acquiredOn: asset.acquiredOn, costPence: asset.costPence, isCar: asset.isCar, privateUsePercent: asset.privateUsePercent, depreciationRatePercent: asset.depreciationRatePercent ?? null });
    if (asset.accumulatedDepreciationPence) {
      const existing = (await deps.repository.listAssetEvents(businessId, created.id)).find((event) => event.eventType === "depreciation" && event.eventDate === date);
      await deps.repository.saveAssetEvent({ id: existing?.id ?? `${created.id}:opening-depreciation`, businessId, assetId: created.id, eventType: "depreciation", eventDate: date, amountPence: asset.accumulatedDepreciationPence, journalEntryId: null, note: "Depreciation to the opening position" });
    }
  }
  for (const pool of input.taxPools ?? []) {
    await deps.repository.savePool({ businessId, financialYearId: yearId, poolKey: pool.poolKey.trim(), label: pool.label.trim(), broughtForwardPence: pool.pence, additionsPence: 0, disposalProceedsPence: 0, allowanceClaimedPence: 0, balancingChargePence: 0, carriedForwardPence: pool.pence });
  }
  if (input.lossesBroughtForwardPence !== undefined) {
    await deps.repository.saveAnswer({ businessId, financialYearId: yearId, questionKey: "losses_brought_forward", answer: { pence: input.lossesBroughtForwardPence }, answeredBy: actorId });
  }
  await deps.repository.saveAnswer({ businessId, financialYearId: yearId, questionKey: "opening_position", answer: { date, capitalPence, evidenceDocumentId: input.evidenceDocumentId ?? null }, answeredBy: actorId });
  return { date, capitalPence };
}

export interface SavedOpening { bank: Array<{ accountId: string; pence: number }>; stockPence: number; supplier: { reference: string; date: string; pence: number } | null }

/**
 * What the opening form saved, read back from the entry in the books, or null. A new save replaces the whole position, so
 * the form has to start from it: left empty, correcting one balance would take the others away.
 */
export async function savedOpeningPosition(deps: YearEndDeps, businessId: BusinessId, yearId: string): Promise<SavedOpening | null> {
  const year = await loadYear(deps, businessId, yearId);
  const date = dayBefore(year.startDate);
  const entry = (await deps.ledger.listEntries(businessId, { from: date, to: date, sourceKind: "opening_position", sourceId: "opening" })).at(-1);
  if (!entry || entry.reversesEntryId !== null) return null;
  const net = (account: string) => entry.lines.filter((line) => line.account === account).reduce((sum, line) => sum + line.debitPence - line.creditPence, 0);
  const prefix = bankAccountKey("");
  const accountIds = [...new Set(entry.lines.flatMap((line) => (line.account.startsWith(prefix) ? [line.account.slice(prefix.length)] : [])))];
  const stored = (await deps.repository.getAnswer(businessId, yearId, ITEMS_KEY))?.answer as { items?: StoredOpeningItem[] } | null | undefined;
  const supplier = stored?.items?.find((item) => item.kind === "supplier");
  return {
    bank: accountIds.map((accountId) => ({ accountId, pence: net(bankAccountKey(accountId)) })),
    stockPence: net(CONTROL.stock),
    supplier: supplier ? { reference: supplier.reference, date: supplier.date, pence: supplier.amountPence } : null,
  };
}

/** The opening unpaid invoices as an open item source, so paying one from the bank clears it like any other. */
export function createOpeningItemSource(getDeps: () => YearEndDeps): OpenItemSource {
  const locate = async (businessId: BusinessId) => {
    const deps = getDeps();
    const found: Array<{ yearId: string; items: StoredOpeningItem[] }> = [];
    for (const year of await deps.money.listYears(businessId)) {
      const stored = (await deps.repository.getAnswer(businessId, year.id, ITEMS_KEY))?.answer as { items?: StoredOpeningItem[] } | null | undefined;
      if (stored?.items?.length) found.push({ yearId: year.id, items: stored.items });
    }
    return { deps, found };
  };
  return {
    source: SOURCE,
    async list(businessId): Promise<OpenItem[]> {
      const { found } = await locate(businessId);
      return found.flatMap(({ items }) => items).filter((item) => item.amountPence > item.allocatedPence).map((item) => {
        const left = item.amountPence - item.allocatedPence;
        const supplier = item.kind === "supplier";
        return { source: SOURCE, id: item.id, account: supplier ? CONTROL.tradeCreditors : CONTROL.tradeDebtors, contactName: item.contactName, date: item.date, reference: item.reference, outstandingPence: supplier ? -left : left };
      });
    },
    /** `allocatedPence` is the cumulative total allocated to the item, not a delta. */
    async settled(businessId, itemId, allocatedPence) {
      const { deps, found } = await locate(businessId);
      for (const { yearId, items } of found) {
        const hit = items.find((item) => item.id === itemId);
        if (!hit) continue;
        hit.allocatedPence = Math.max(0, Math.min(allocatedPence, hit.amountPence));
        await deps.repository.saveAnswer({ businessId, financialYearId: yearId, questionKey: ITEMS_KEY, answer: { items }, answeredBy: null });
        return;
      }
    },
  };
}
