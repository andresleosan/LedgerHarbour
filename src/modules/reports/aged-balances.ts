import { CONTROL } from "../ledger/standard-chart";
import type { BusinessId } from "../tenancy/types";
import { assertIsoDate, daysBetween } from "./dates";
import { defaultReportDeps, loadIndex, type ReportDeps } from "./ledger-read";
import { AGE_BUCKETS, type AgeBucket, type Figure } from "./types";

export { AGE_BUCKETS, type AgeBucket } from "./types";

export interface AgedContact {
  contactId: string | null;
  /** The contact's name when the contact records are available, otherwise the narrative of its oldest entry. */
  name: string | null;
  /** What is still owed, by age of the invoice: 0 to 30, 31 to 60, 61 to 90 and over 90 days. */
  buckets: Record<AgeBucket, Figure>;
  /** Payments and credits not yet matched to an invoice, shown negative. */
  unallocated: Figure;
  total: Figure;
}

export interface AgedBalances {
  side: "suppliers" | "customers";
  at: string;
  contacts: AgedContact[];
  totals: { buckets: Record<AgeBucket, Figure>; unallocated: Figure; total: Figure };
}

interface Item {
  entryId: string;
  date: string;
  remaining: number;
  narrative: string;
}

const bucketOf = (days: number): AgeBucket => (days <= 30 ? "current" : days <= 60 ? "d31_60" : days <= 90 ? "d61_90" : "over_90");

/**
 * What the business owes each supplier or each customer owes it, with age (REP-4, CON-2). Read from the
 * ledger's creditors or debtors account: an invoice is an item aged from its own date, a payment or credit
 * settles that contact's oldest items first, and a reversal cancels the item of the entry it reverses.
 * Each contact's total opens every entry on that account for the contact; an age figure opens the invoices
 * still open in it. Lines with no contact on the entry are grouped under no contact.
 */
export async function agedBalances(
  businessId: BusinessId,
  at: string,
  side: "suppliers" | "customers",
  deps: ReportDeps = defaultReportDeps(),
): Promise<AgedBalances> {
  assertIsoDate(at, "at");
  const account = side === "suppliers" ? CONTROL.tradeCreditors : CONTROL.tradeDebtors;
  const sign: 1 | -1 = side === "suppliers" ? -1 : 1;
  const index = await loadIndex(businessId, deps, { to: at });

  // A reversal written in the same millisecond as its original still comes after it.
  const refs = [...index.linesOf(account)].sort((a, b) => a.entry.date.localeCompare(b.entry.date) || a.entry.createdAt.localeCompare(b.entry.createdAt) || Number(a.entry.reversesEntryId !== null) - Number(b.entry.reversesEntryId !== null) || a.entry.id.localeCompare(b.entry.id));
  const byContact = new Map<string | null, { items: Item[]; credit: number; creditEntries: Set<string> }>();
  const state = (contactId: string | null) => {
    let found = byContact.get(contactId);
    if (!found) byContact.set(contactId, (found = { items: [], credit: 0, creditEntries: new Set() }));
    return found;
  };
  for (const ref of refs) {
    const amount = (ref.debit - ref.credit) * sign; // positive: an invoice (owed more), negative: a settlement
    const contact = state(ref.contactId);
    if (amount > 0) {
      const item: Item = { entryId: ref.entry.id, date: ref.entry.date, remaining: amount, narrative: ref.entry.narrative };
      const used = Math.min(item.remaining, contact.credit); // a payment that came before the invoice
      item.remaining -= used;
      contact.credit -= used;
      contact.items.push(item);
    } else if (amount < 0) {
      let left = -amount;
      const reversed = ref.entry.reversesEntryId ? contact.items.find((item) => item.entryId === ref.entry.reversesEntryId) : undefined;
      if (reversed) {
        const taken = Math.min(reversed.remaining, left);
        reversed.remaining -= taken;
        left -= taken;
      }
      for (const item of contact.items) {
        if (left === 0) break;
        const taken = Math.min(item.remaining, left);
        item.remaining -= taken;
        left -= taken;
      }
      if (left > 0) {
        contact.credit += left;
        contact.creditEntries.add(ref.entry.id);
      }
    }
  }

  const names = deps.contactNames ? await deps.contactNames(businessId, [...byContact.keys()].filter((id): id is string => id !== null)) : new Map<string, string>();
  const contacts: AgedContact[] = [];
  const bucketFigure = (members: Item[], drill: { contactId?: string | null }): Record<AgeBucket, Figure> => {
    const figures = {} as Record<AgeBucket, Figure>;
    for (const bucket of AGE_BUCKETS) {
      const inBucket = members.filter((item) => bucketOf(daysBetween(item.date, at)) === bucket && item.remaining > 0);
      figures[bucket] = {
        pence: inBucket.reduce((sum, item) => sum + item.remaining, 0),
        entryIds: [...new Set(inBucket.map((item) => item.entryId))],
        drill: { accounts: [account], to: at, sign, ...drill },
      };
    }
    return figures;
  };
  for (const [contactId, contact] of byContact) {
    const total = index.figure({ accounts: [account], to: at, sign, contactId });
    if (total.pence === 0 && contact.items.every((item) => item.remaining === 0) && contact.credit === 0) continue;
    contacts.push({
      contactId,
      name: (contactId && names.get(contactId)) || contact.items.find((item) => item.remaining > 0)?.narrative || contact.items[0]?.narrative || null,
      buckets: bucketFigure(contact.items, { contactId }),
      unallocated: { pence: -contact.credit, entryIds: [...contact.creditEntries], drill: { accounts: [account], to: at, sign, contactId } },
      total,
    });
  }
  contacts.sort((a, b) => b.total.pence - a.total.pence || (a.name ?? "").localeCompare(b.name ?? ""));

  const all = [...byContact.values()].flatMap((contact) => contact.items);
  const credit = [...byContact.values()].reduce((sum, contact) => sum + contact.credit, 0);
  return {
    side,
    at,
    contacts,
    totals: {
      buckets: bucketFigure(all, {}),
      unallocated: { pence: -credit, entryIds: [...new Set([...byContact.values()].flatMap((contact) => [...contact.creditEntries]))], drill: { accounts: [account], to: at, sign } },
      total: index.figure({ accounts: [account], to: at, sign }),
    },
  };
}


