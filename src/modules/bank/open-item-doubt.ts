import { parsePounds } from "../accounting/money";
import type { MoneyRepository, Movement } from "../accounting/money-repository";
import type { OpenItem, OpenItemSource } from "../registry/contract";
import type { BusinessId } from "../tenancy/types";
import { addDays, daysBetween, isIsoDate, movementsInRange, penceOf } from "./context";

// LH-082 (AUT-4): the doubt that keeps the reader from counting one cost twice. A bank line filed under a category while the
// invoice it pays is still open, or an invoice entered as still to pay after its payment was filed, puts the same cost in
// the books two times. One rule for both ways round. It only makes something wait for the person: nothing is linked here.

/** A payment may be dated up to this many days before its invoice (paid on order)… */
export const PAID_EARLY_DAYS = 31;
/** …and up to this many after it (paid late). Wide on purpose: a coincidence costs the owner a tap, a miss costs them money. */
export const PAID_LATE_DAYS = 365;

/** Same amount, same direction (money out is negative) and dates a payment and its invoice may have. */
const amountFits = (linePence: number, lineDate: string, owedPence: number, itemDate: string): boolean => {
  const late = daysBetween(itemDate, lineDate);
  return linePence === owedPence && late >= -PAID_EARLY_DAYS && late <= PAID_LATE_DAYS;
};

/** Words that say nothing of who a contact is: on their own they are in the lines of anybody. */
const GENERIC = new Set(("limited ltd llp plc inc company group holdings trading services service supplies supply solutions store stores shop shops online "
  + "jersey guernsey channel island islands international payment payments bank card direct debit credit transfer from with the and").split(" "));
const wordsOf = (text: string) => text.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean);

/**
 * Whether a bank line seems to name a contact: its whole name, or one word of it that says who it is, cut short by the bank
 * or not («JSY ELEC» for Jersey Electricity). A payment in parts, or of several invoices, has no amount to be told by.
 */
export function namesContact(narrative: string, contactName: string | null): boolean {
  const name = wordsOf(contactName ?? "");
  const line = wordsOf(narrative);
  if (name.length === 0 || line.length === 0) return false;
  if (` ${line.join(" ")} `.includes(` ${name.join(" ")} `)) return true;
  if (name.join("").length >= 5 && line.join("").includes(name.join(""))) return true;
  return name.filter((word) => word.length >= 2 && !GENERIC.has(word)).some((word) =>
    line.some((other) => other === word || (!GENERIC.has(other) && Math.min(word.length, other.length) >= 4 && (word.startsWith(other) || other.startsWith(word)))));
}

/** Whether a bank line may pay, or be paid by, something the business still has open: by its amount and date, or by who it names. */
export function mayPayOpenItem(line: Pick<Movement, "movementDate" | "amount" | "narrative">, items: readonly OpenItem[]): boolean {
  const pence = penceOf(line);
  return items.some((item) => item.outstandingPence !== 0 && (amountFits(pence, line.movementDate, item.outstandingPence, item.date) || namesContact(line.narrative, item.contactName)));
}

/** Everything still open, of every source: invoices and bills, loans, takings and pay. */
export async function openItemsOf(businessId: BusinessId, sources: readonly OpenItemSource[]): Promise<OpenItem[]> {
  const items: OpenItem[] = [];
  for (const source of sources) items.push(...(await source.list(businessId)));
  return items;
}

/**
 * Whether a movement already filed under a category, by anybody, may be the payment of this invoice: its cost is in the
 * books then, and entering the invoice adds it again. The movements a paid invoice wrote are another invoice's, and a side
 * of a transfer is no cost.
 */
export async function paymentAlreadyFiled(businessId: BusinessId, invoice: { date: string | null; total: string | null; kind?: "invoice" | "credit_note" }, money: MoneyRepository): Promise<boolean> {
  let total: number;
  try {
    if (!isIsoDate(invoice.date) || !invoice.total) return false;
    total = parsePounds(invoice.total);
  } catch {
    return false;
  }
  const date = invoice.date;
  const owed = invoice.kind === "credit_note" ? total : -total;
  if (owed === 0) return false;
  return (await movementsInRange({ money }, businessId, { from: addDays(date, -PAID_EARLY_DAYS), to: addDays(date, PAID_LATE_DAYS) })).some((movement) =>
    movement.headingId !== null && movement.origin !== "invoice" && movement.transferGroupId === null && (movement.kind ?? "ordinary") === "ordinary"
    && amountFits(penceOf(movement), movement.movementDate, owed, date));
}
