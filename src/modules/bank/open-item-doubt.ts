import { parsePounds } from "../accounting/money";
import type { Movement } from "../accounting/money-repository";
import type { ChartReader } from "../ledger/contract";
import { SYSTEM } from "../ledger/standard-chart";
import type { OpenItem, OpenItemSource } from "../registry/contract";
import type { BusinessId } from "../tenancy/types";
import { addDays, daysBetween, isIsoDate, penceOf, type BankData } from "./context";
import { plainlyControl } from "./control-lines";
import { paymentLines } from "./payment-lines";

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
const folded = (text: string) => text.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase();
const wordsOf = (text: string) => folded(text).split(/[^\p{L}\p{N}]+/u).filter(Boolean);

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

/** What a pay run in the books still has to be paid (../payroll/registration.ts): the sources of its open items. */
export const PAYROLL_SOURCES = ["net_pay", "itis_payment", "contributions_payment"] as const;
export type PayrollSource = (typeof PAYROLL_SOURCES)[number];
export const isPayroll = (source: string): source is PayrollSource => (PAYROLL_SOURCES as readonly string[]).includes(source);

/** The unpaid invoices: a supplier's, one of the business's own, and those from before its books began (../yearend/opening-position.ts). */
const INVOICE_SOURCES: readonly string[] = ["purchase_invoice", "sales_invoice", "opening_position"];
export const isInvoice = (source: string): boolean => INVOICE_SOURCES.includes(source);
/** Whether a line of that amount may pay all or part of the item, going the same way; one in another currency is paid on the invoice itself. */
export const goesFor = (item: OpenItem, pence: number): boolean => !item.abroad && Math.sign(item.outstandingPence) === Math.sign(pence);

const COMPANY = /\b(ltd|limited|llp|plc|inc)\b/;
/** Words for what staff take home. «Payroll» is not one: it is in the lines of whoever sells the software. */
const WAGES = /\b(wages?|salary|salaries|nominas?|sueldos?|salarios?)\b/;
/** The income tax taken off the staff's pay. «Revenue Jersey» alone may be GST or the owner's own tax: then the amount says it. */
const ITIS = /\bitis\b|\b(tax|impuestos?)\b.*\b(wages|salaries|staff|nominas?|sueldos?|empleados?)\b/;
const CONTRIBUTIONS = /\b(social|soc) ?sec(urity)?\b|\bseguridad social\b|\bcotizaci(on|ones)\b/;
/** The owner's own contributions. */
const OWN_CONTRIBUTIONS = /\bclass ?2\b/;
/** The office that takes the GST, the income tax and the contributions: never somebody of the staff. */
const TAX_OFFICE = /\b(revenue jersey|treasury)\b/;

/** Which of those payments a line says it is; null when it does not say. */
export function plainlyPayroll(narrative: string): PayrollSource | null {
  const text = folded(narrative);
  if (COMPANY.test(text) || OWN_CONTRIBUTIONS.test(text)) return null;
  return ITIS.test(text) ? "itis_payment" : CONTRIBUTIONS.test(text) ? "contributions_payment" : WAGES.test(text) ? "net_pay" : null;
}

/** Which payment of a pay run a category stands for, "other" for any other category, and null with no category. */
export type FiledAs = PayrollSource | "other" | null;
export async function payrollOfHeading(businessId: BusinessId, headingId: string | null, chart: Pick<ChartReader, "accountForHeading"> | undefined): Promise<FiledAs> {
  if (headingId === null) return null;
  const account = await chart?.accountForHeading(businessId, headingId);
  return account === SYSTEM.wages ? "net_pay" : account === SYSTEM.employerContributions ? "contributions_payment" : "other";
}

/** A payment of a pay run (its staff, the tax or the contributions) that a line may be. `exact`: of its amount to the penny. `kind`: of the kind the line is, whatever the amount. */
export interface PayrollFit<Item extends OpenItem> { item: Item; exact: boolean; kind: boolean }

/**
 * The payments of pay runs in the books that a line out may be, the likeliest first. A run's cost is in the books already, so
 * filed as wages the line would add it again. No contact names them: they are told by what the line would be filed as
 * (`filedAs`) or says it is, for any amount, one person's pay or a part of it; and, saying nothing, by the exact amount.
 */
export function payrollFits<Item extends OpenItem>(line: Pick<Movement, "movementDate" | "amount" | "narrative">, items: readonly Item[], filedAs: FiledAs = null): PayrollFit<Item>[] {
  const pence = penceOf(line);
  if (pence >= 0 || plainlyControl(line.narrative, pence) !== null) return [];
  // What the line says of the tax or the contributions says more than a category, which had to do before they had a place of their own:
  // what goes to the tax office as wages is the tax taken off them.
  const says = plainlyPayroll(line.narrative);
  const kind = says !== null && says !== "net_pay" ? says : filedAs === "net_pay" && TAX_OFFICE.test(folded(line.narrative)) ? "itis_payment" : filedAs ?? says;
  const late = (item: OpenItem) => daysBetween(item.date, line.movementDate);
  // Nobody is paid for a month before it begins: the same wages of the month before are of another run.
  const begins = (item: OpenItem) => [`${openItemLabel(item)}-01`, item.date].sort()[0];
  return items
    .filter((item) => isPayroll(item.source) && item.outstandingPence < 0 && line.movementDate >= begins(item) && late(item) <= PAID_LATE_DAYS)
    .map((item) => ({ item, kind: item.source === kind, exact: item.outstandingPence === pence || (item.outstandingPence < pence && item.partsPence?.includes(-pence) === true) }))
    .filter((fit) => fit.kind || (fit.exact && (says === null || fit.item.source === says)))
    .sort((left, right) => Number(right.exact) - Number(left.exact) || Math.abs(late(left.item)) - Math.abs(late(right.item)));
}

/** What an open item is called: the month of a pay run, which the screen puts into words, or whose it is and its number. */
export const openItemLabel = (item: OpenItem): string => (isPayroll(item.source) ? item.reference?.slice(-7) ?? "" : [item.contactName, item.reference].filter(Boolean).join(": "));

/**
 * Whether a bank line may pay, or be paid by, something the business still has open: by its amount and date, by who it names, or
 * as the pay of a run in the books, its tax or its contributions, when it is that or would be filed as such (`filedAs`).
 */
export function mayPayOpenItem(line: Pick<Movement, "movementDate" | "amount" | "narrative">, items: readonly OpenItem[], filedAs: FiledAs = null): boolean {
  const pence = penceOf(line);
  return items.some((item) => item.outstandingPence !== 0 && (amountFits(pence, line.movementDate, item.outstandingPence, item.date) || namesContact(line.narrative, item.contactName)))
    || payrollFits(line, items, filedAs).length > 0;
}

/**
 * Everything still open, of every source: invoices and bills, loans, takings and pay. One source after another: asked at once
 * inside a transaction, the tax and the contributions of a run went missing beside its pay.
 */
export async function openItemsOf(businessId: BusinessId, sources: readonly OpenItemSource[]): Promise<OpenItem[]> {
  const items: OpenItem[] = [];
  for (const source of sources) items.push(...(await source.list(businessId)));
  return items;
}

/**
 * Whether a movement already filed under a category, by anybody, may be the payment of this invoice: its cost is in the
 * books then, and entering the invoice adds it again. One that already pays something, or a side of a transfer, is no cost.
 */
export async function paymentAlreadyFiled(businessId: BusinessId, invoice: { date: string | null; total: string | null; kind?: "invoice" | "credit_note" }, data: BankData): Promise<boolean> {
  let total: number;
  try {
    if (!isIsoDate(invoice.date) || !invoice.total) return false;
    total = parsePounds(invoice.total);
  } catch {
    return false;
  }
  const owed = invoice.kind === "credit_note" ? total : -total;
  if (owed === 0) return false;
  return (await paymentLines(data, businessId, { pence: owed, from: addDays(invoice.date, -PAID_EARLY_DAYS), to: addDays(invoice.date, PAID_LATE_DAYS), filed: true })).length > 0;
}
