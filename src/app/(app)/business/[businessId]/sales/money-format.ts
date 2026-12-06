import { formatPence, parsePounds } from "../../../../../modules/accounting/money";

/** "£1,234.56": whole pounds are grouped by string work, so no amount ever passes through a float. */
export function poundsText(pence: number): string {
  const [whole, fraction] = formatPence(Math.abs(pence)).split(".");
  return `${pence < 0 ? "-" : ""}£${whole.replace(/\B(?=(\d{3})+(?!\d))/g, ",")}.${fraction}`;
}

/** Pence from typed pounds ("120.50", "£1,200"), or null when the text is not a non-negative amount. */
export function typedPounds(text: string): number | null {
  let trimmed = text.trim().replace(/^£\s*/, "");
  if (/^\d{1,3}(,\d{3})+(\.\d+)?$/.test(trimmed)) trimmed = trimmed.replaceAll(",", "");
  if (!/^\d/.test(trimmed)) return null;
  try {
    return parsePounds(trimmed);
  } catch {
    return null;
  }
}

/** Positive pence from typed pounds, or null. */
export function typedPence(text: string): number | null {
  const pence = typedPounds(text);
  return pence !== null && pence > 0 ? pence : null;
}

export const fill = (text: string, values: Record<string, string | number>) =>
  text.replace(/\{(\w+)\}/g, (match, key: string) => (key in values ? String(values[key]) : match));

export const todayIso = () => new Date().toLocaleDateString("en-CA");

export const dateText = (iso: string, locale: string) =>
  new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeZone: "UTC" }).format(new Date(`${iso}T00:00:00Z`));

export const invoiceNumber = (invoice: { kind: "invoice" | "credit_note"; serialNumber: number }) =>
  `${invoice.kind === "credit_note" ? "CN" : "INV"}-${String(invoice.serialNumber).padStart(4, "0")}`;
