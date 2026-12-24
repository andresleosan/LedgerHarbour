import type { BusinessId } from "../tenancy/types";
import type { AccountKey, JournalEntry, LedgerStore, PostingInput } from "./contract";
import { liveEntries } from "./live-entries";
import { bankAccountKey } from "./standard-chart";

const BANK = bankAccountKey("");
const EQUITY = "Capital (balancing figure)";

/** The position the year's close began from («Punto de partida»), as it stands in the books before the first year; null when none was saved. */
async function positionEntry(ledger: Pick<LedgerStore, "listEntries">, businessId: BusinessId, firstDay: string): Promise<JournalEntry | null> {
  return liveEntries(await ledger.listEntries(businessId, { sourceKind: "opening_position", sourceId: "opening" })).filter((entry) => entry.date < firstDay).at(-1) ?? null;
}

const accountsOf = (entry: JournalEntry | null) => new Set((entry?.lines ?? []).flatMap((line) => (line.account.startsWith(BANK) ? [line.account.slice(BANK.length)] : [])));

/** The money accounts whose opening balance that position already carries: it is not written a second time. */
export async function positionAccounts(ledger: Pick<LedgerStore, "listEntries">, businessId: BusinessId, firstDay: string): Promise<Set<string>> {
  return accountsOf(await positionEntry(ledger, businessId, firstDay));
}

/** The same position with another balance for one account, its capital with it; null when it does not carry that account. */
export async function positionWith(ledger: Pick<LedgerStore, "listEntries">, businessId: BusinessId, firstDay: string, accountId: string, pence: number, equity: AccountKey): Promise<PostingInput | null> {
  const entry = await positionEntry(ledger, businessId, firstDay);
  if (!entry || !accountsOf(entry).has(accountId)) return null;
  const others = entry.lines.filter((line) => line.account !== bankAccountKey(accountId) && line.memo !== EQUITY);
  const lines = [...(pence === 0 ? [] : [{ account: bankAccountKey(accountId), debitPence: Math.max(pence, 0), creditPence: Math.max(-pence, 0), memo: "Opening balance" }]), ...others];
  const capital = lines.reduce((sum, line) => sum + line.debitPence - line.creditPence, 0);
  if (capital !== 0) lines.push({ account: entry.lines.find((line) => line.memo === EQUITY)?.account ?? equity, debitPence: Math.max(-capital, 0), creditPence: Math.max(capital, 0), memo: EQUITY });
  return { businessId, sourceKind: "opening_position", sourceId: "opening", date: entry.date, narrative: entry.narrative, documentId: entry.documentId, lines };
}
