import type { InvoiceReading } from "../worker/contract";
import { normalizePrintedField } from "./invoice-parser";

/**
 * LH-082: whether a paper read with no currency shows one that is not pounds. Most tickets print none and are in pounds, so
 * an empty currency alone is no doubt; it only is one when another currency is printed at the amounts.
 */

/** Any currency sign but the pound's, and how some countries write theirs. */
const SIGN = "(?![£₤])\\p{Sc}";
const LOCAL = "(?:K[čČ]|zł|kr\\.?)";
const CODES = "AED|ARS|AUD|BGN|BHD|BRL|CHF|CLP|CNY|CZK|DKK|EGP|EUR|HKD|HRK|HUF|IDR|ILS|INR|ISK|JOD|JPY|KES|KRW|KWD|MXN|MYR|NGN|NOK|NZD|OMR|PHP|PKR|PLN|QAR|RON|RSD|RUB|SAR|SEK|SGD|THB|TND|TWD|UAH|USD|UYU|VND|XAF|XOF|ZAR";
/** Codes that are also words or abbreviations of what is sold ("CAD drawings", "BLACK PEN 1.20"). */
const WORDS = "CAD|COP|MAD|PEN|TRY";
const AMOUNT = "\\d[\\d.,' ]*[.,]\\d{2}(?!\\d)";

const atAmounts = (codes: string, gap: string) => new RegExp(`(?<![\\p{L}\\d])(?:${codes})${gap}${AMOUNT}|\\d[.,]\\d{2}${gap}(?:${codes})(?![\\p{L}\\d])`, "gu");
const SIGN_AT_FIGURE = new RegExp(`${SIGN}\\s?\\d|\\d\\s?${SIGN}`, "u");
const LOCAL_AT_AMOUNT = new RegExp(`\\d[.,]\\d{2}\\s?${LOCAL}(?!\\p{L})|(?<!\\p{L})${LOCAL}\\s?${AMOUNT}`, "u");
const CODE_AT_AMOUNT = atAmounts(CODES, "[^\\S\\n]{0,20}");
const WORD_AT_AMOUNT = atAmounts(WORDS, "[^\\S\\n]?");
/** "Currency: CZK", "Amount (TRY)", "Total EUR". */
const NAMED = new RegExp(`\\b(?:currency|moneda|devise|divisa|w[aä]hrung)\\b[^\\p{L}\\n]{0,10}(?:${CODES}|${WORDS})(?!\\p{L})|\\b(?:amount|total|price|importe|precio|net|gross)\\b ?(?:\\((?:${CODES}|${WORDS})\\)|(?:${CODES})(?!\\p{L}))`, "iu");
const COPIED = new RegExp(`${SIGN}|(?<!\\p{L})(?:${CODES}|${WORDS}|euros?|dollars?|${LOCAL})(?!\\p{L})`, "iu");
const POUNDS = /£|\b(?:GBP|JEP|GGP|sterling|pounds?)\b/i;

/** The text of a paper: another currency at its amounts, or named as theirs. */
export function textShowsForeignCurrency(text: string): boolean {
  return SIGN_AT_FIGURE.test(text) || LOCAL_AT_AMOUNT.test(text) || NAMED.test(text)
    || (text.match(CODE_AT_AMOUNT)?.length ?? 0) > 0 || (text.match(WORD_AT_AMOUNT)?.length ?? 0) > 1;
}

/** What the reader copied, when the app got no currency from it: a currency it could not name, or one left in an amount. */
export function readingShowsForeignCurrency({ fields, lines }: Pick<InvoiceReading, "fields" | "lines">): boolean {
  const currency = fields.currencyReference ?? "";
  if (COPIED.test(currency) && !POUNDS.test(currency)) return true;
  return [fields.subtotal, fields.taxAmount, fields.total, ...lines.map((line) => line.net)].some((amount) => amount !== null && COPIED.test(amount));
}

/** The reader gave no currency the app can take. */
export function withoutCurrency({ fields }: Pick<InvoiceReading, "fields">): boolean {
  return normalizePrintedField("currencyReference", fields.currencyReference ?? "") === null;
}
