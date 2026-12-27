import type { messages } from "@/i18n/config";
import { parsePounds } from "@/modules/accounting/money";
import type { AccountHeading } from "@/modules/accounting/heading-service";
import type { FinancialYear } from "@/modules/accounting/money-repository";

export type Copy = (typeof messages)["en"]["movements"];
export type Kind = "in" | "drawings" | "charges" | "transfer";
export type Form = { kind: Kind | ""; accountId: string; toAccountId: string; date: string; amount: string; headingId: string; narrative: string };
export type FieldName = keyof Form | "form";
export type Errors = Partial<Record<FieldName, string>>;
export type Edit = { rowId: string; movementId?: string; transferGroupId?: string; form: Form };

export const KINDS: Kind[] = ["in", "drawings", "charges", "transfer"];
export const PAGE = 50;

// A refusal the server explains about one control is shown next to that control.
export const FIELD_FOR: Record<string, FieldName> = {
  INVALID_AMOUNT: "amount",
  MOVEMENT_PAYS: "amount",
  MOVEMENT_OUTSIDE_OPEN_YEAR: "date",
  HEADING_NOT_FOUND: "headingId",
  HEADING_NOT_USABLE: "headingId",
  MONEY_ACCOUNT_NOT_FOUND: "accountId",
  MONEY_ACCOUNT_INACTIVE: "accountId",
};

export const emptyForm: Form = { kind: "", accountId: "", toAccountId: "", date: "", amount: "", headingId: "", narrative: "" };

export const fill = (text: string, values: Record<string, string | number>) => text.replace(/\{(\w+)\}/g, (match, key: string) => key in values ? String(values[key]) : match);
export const errorFor = (code: string | undefined, copy: Copy) => code && code in copy.errors ? copy.errors[code as keyof Copy["errors"]] : copy.saveError;
/** What a sale is paid by, taken off its bank line in Movements: no page of the sale does it. */
export const collectsSale = (source: string) => source === "sales_invoice" || source === "takings" || source === "settlement";
export const usable = (heading: AccountHeading) => heading.isActive && heading.blockedReason === null;

export function defaultDate(year: FinancialYear): string {
  const today = new Date().toLocaleDateString("en-CA");
  return today < year.startDate ? year.startDate : today > year.endDate ? year.endDate : today;
}

/** Positive pence typed without a sign, or null. */
export function typedPence(text: string): number | null {
  const trimmed = text.trim();
  if (!/^\d/.test(trimmed)) return null;
  try {
    const pence = parsePounds(trimmed);
    return pence > 0 ? pence : null;
  } catch {
    return null;
  }
}
