import { formatPence, parsePounds } from "../accounting/money";
import type { Invoice } from "./invoice-service";

/**
 * Splits the pence the bank debited over an invoice's coding lines.
 *
 * When the debit equals the lines' total each line keeps its own amount. Otherwise each line gets
 * its proportional share rounded down, and the pence left over go to the largest line (the first of
 * equals), so the shares always add up to `debitedPence` exactly. A tiny debit can leave a line at 0.
 */
export function shareDebit(linePence: readonly number[], debitedPence: number): number[] {
  const positive = (value: number) => Number.isSafeInteger(value) && value > 0;
  if (linePence.length === 0 || !linePence.every(positive) || !positive(debitedPence)) {
    throw new RangeError("Lines and the debit must be positive whole pence.");
  }
  const total = linePence.reduce((sum, value) => sum + value, 0);
  if (total === debitedPence) return [...linePence];
  // BigInt: line × debit can exceed the exact range of a number for large amounts.
  const shares = linePence.map((value) => Number((BigInt(value) * BigInt(debitedPence)) / BigInt(total)));
  const largest = linePence.indexOf(Math.max(...linePence));
  shares[largest] += debitedPence - shares.reduce((sum, value) => sum + value, 0);
  return shares;
}

type Paid = Pick<Invoice, "currencyReference" | "paymentStatus" | "amountDebited">;

/** Whether the paper is in another currency; one that does not say is in pounds. */
export const isAbroad = (invoice: Pick<Invoice, "currencyReference">): boolean => !/^(gbp|£)?$/i.test((invoice.currencyReference ?? "").trim());

/**
 * The pence that left the account for a paper in another currency, or null. Such a paper does not say what it costs in pounds:
 * only its payment does, and until there is one its figures stand as printed.
 */
export function debitedAbroad(invoice: Paid): number | null {
  if (invoice.paymentStatus !== "paid" || !invoice.amountDebited || !isAbroad(invoice)) return null;
  return parsePounds(invoice.amountDebited);
}

/** The categories of an invoice as they are entered, in pounds: those of a paper in another currency share what left the account. */
export function codingInPounds<Line extends { amount: string; gstAmount?: string }>(invoice: Paid, coding: readonly Line[]): Line[] {
  const debited = debitedAbroad(invoice);
  if (debited === null || coding.length === 0) return [...coding];
  const printed = coding.map((part) => parsePounds(part.amount));
  const shares = shareDebit(printed, debited);
  return coding.map((part, index) => ({
    ...part, amount: formatPence(shares[index]),
    ...(part.gstAmount === undefined ? {} : { gstAmount: formatPence(Math.round((parsePounds(part.gstAmount) * shares[index]) / printed[index])) }),
  }));
}

const MAX_NARRATIVE = 200;

/** A movement's narrative for an invoice: "supplier number", either alone, or "Invoice" when both are blank. */
export function invoiceNarrative(supplier: string | null, invoiceNumber: string | null): string {
  const text = [supplier, invoiceNumber].map((part) => part?.trim() ?? "").filter(Boolean).join(" ") || "Invoice";
  return text.slice(0, MAX_NARRATIVE).trimEnd();
}
