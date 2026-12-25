import { formatPence, parsePounds } from "../accounting/money";
import type { Movement } from "../accounting/money-repository";
import { splitGst } from "../gst/contract";
import type { InvoiceCodingLine } from "../invoices/invoice-coding-repository";
import type { Invoice } from "../invoices/invoice-service";
import { codingInPounds } from "../invoices/payment-shares";
import type { ProfileAt } from "../profile/contract";
import type { Allocation } from "../registry/contract";
import type { BusinessId } from "../tenancy/types";
import { LedgerError, type Account, type JournalLineInput, type PostingInput } from "./contract";
import { standardAccount } from "./account-seed";
import { CONTROL, bankAccountKey } from "./standard-chart";

/** How the rules find the account of a template heading; `null` is a heading nobody has mapped yet. */
export type HeadingResolver = (headingId: string | null) => Account | null;

type Side = "debit" | "credit";

function line(account: string, pence: number, side: Side, extra: Partial<JournalLineInput> = {}): JournalLineInput {
  return { account, debitPence: side === "debit" ? pence : 0, creditPence: side === "credit" ? pence : 0, ...extra };
}

/** The supplier or customer of an invoice, once the purchases workstream stores it on the invoice. */
export function contactOf(source: object): string | undefined {
  const value = (source as { contactId?: string | null }).contactId;
  return typeof value === "string" && value ? value : undefined;
}

const withContact = (contactId: string | undefined): Partial<JournalLineInput> => (contactId ? { contactId } : {});

const opposite = (side: Side): Side => (side === "debit" ? "credit" : "debit");

/** The account that holds what the owner puts in or takes out of the business. */
function ownerAccount(profile: ProfileAt, kind: "in" | "out"): string {
  if (profile.legalForm === "company") return CONTROL.directorLoan;
  return kind === "in" ? CONTROL.ownerCapital : CONTROL.ownerDrawings;
}

/** The equity account a bank balance carried into the first year is set against. */
export function openingEquity(profile: ProfileAt): string {
  return profile.legalForm === "company" ? CONTROL.reserves : CONTROL.ownerCapital;
}

const gstSideOf = (account: Account): "sale" | "purchase" => (account.type === "income" ? "sale" : "purchase");

/**
 * One category amount, split into the category line and the GST line when the business is registered at `date`.
 * `side` is the side of the category; the GST goes on the same side. Lines with no pence are left out.
 */
async function categoryLines(input: {
  profile: ProfileAt;
  date: string;
  account: Account | null;
  grossPence: number;
  side: Side;
  treatmentOverride?: JournalLineInput["gstTreatment"];
  documentGstPence?: number;
}): Promise<JournalLineInput[]> {
  const { profile, date, account, grossPence, side } = input;
  if (!account) return [line(CONTROL.suspense, grossPence, side)];
  const treatment = input.treatmentOverride ?? account.defaultGstTreatment;
  const split = await splitGst({ profile, date, treatment, grossPence, documentGstPence: input.documentGstPence });
  // A payment to or from Revenue Jersey coded to the GST account is a settlement, not input or output GST: no side, no box.
  const registered = profile.gst.registered && account.key !== CONTROL.gst;
  const lines: JournalLineInput[] = [];
  if (split.netPence > 0) {
    lines.push(line(account.key, split.netPence, side, registered ? { gstTreatment: treatment, gstSide: gstSideOf(account) } : {}));
  }
  if (split.gstPence > 0) lines.push(line(CONTROL.gst, split.gstPence, side));
  return lines;
}

function narrativeOf(text: string): string {
  return text.trim().slice(0, 500) || "Entry";
}

/** An approved invoice: each coding to its account, the GST to `gst_control`, the gross owed to the supplier. A credit note is the mirror. */
export async function invoiceEntry(input: {
  businessId: BusinessId;
  invoice: Invoice;
  coding: readonly InvoiceCodingLine[];
  profile: ProfileAt;
  accountOf: HeadingResolver;
}): Promise<PostingInput> {
  const { businessId, invoice, coding, profile, accountOf } = input;
  const date = invoice.invoiceDate;
  if (!date) throw new LedgerError("EMPTY_ENTRY");
  const side: Side = (invoice.kind ?? "invoice") === "credit_note" ? "credit" : "debit";
  const documentTax = invoice.taxAmount === null ? null : parsePounds(invoice.taxAmount);
  const lines: JournalLineInput[] = [];
  let grossPence = 0;
  // With one category and no GST of its own, the paper's tax is that category's; in another currency it shrinks or grows with it.
  const onlyTax = coding.length === 1 && documentTax !== null && coding[0].gstAmount === undefined ? formatPence(documentTax) : undefined;
  for (const part of codingInPounds(invoice, onlyTax === undefined ? coding : [{ ...coding[0], gstAmount: onlyTax }])) {
    const linePence = parsePounds(part.amount);
    grossPence += linePence;
    const documentGstPence = part.gstAmount === undefined ? undefined : parsePounds(part.gstAmount);
    // A line the owner marked as an asset is capitalised, whatever heading it was coded to; the year-end register depreciates it.
    const account = part.isAsset ? standardAccount(CONTROL.fixedAssets) ?? null : accountOf(part.headingId);
    lines.push(...(await categoryLines({ profile, date, account, grossPence: linePence, side, treatmentOverride: part.gstTreatment, documentGstPence })));
  }
  lines.push(line(CONTROL.tradeCreditors, grossPence, opposite(side), withContact(contactOf(invoice))));
  return {
    businessId,
    sourceKind: "purchase_invoice",
    sourceId: invoice.id,
    date,
    narrative: narrativeOf([invoice.supplier, invoice.invoiceNumber].filter(Boolean).join(" ") || "Invoice"),
    documentId: invoice.documentId,
    lines: mergeGst(lines),
  };
}

/** One GST line per entry: the lines of several codings add up. */
function mergeGst(lines: JournalLineInput[]): JournalLineInput[] {
  const merged: JournalLineInput[] = [];
  for (const entry of lines) {
    const same = entry.account === CONTROL.gst ? merged.find((candidate) => candidate.account === CONTROL.gst && (candidate.debitPence > 0) === (entry.debitPence > 0)) : undefined;
    if (same) {
      same.debitPence += entry.debitPence;
      same.creditPence += entry.creditPence;
    } else {
      merged.push({ ...entry });
    }
  }
  return merged;
}

/** The entry of a paper the owner paid is the invoice's id with this, and its narrative begins with that. */
export const PAID_PRIVATELY = ":paid_privately";
export const PAID_PERSONALLY = "Paid personally: ";

/** An invoice the owner paid out of their own pocket: what the business owed the supplier is now owed to the owner. */
export function paidPrivatelyEntry(input: { businessId: BusinessId; invoice: Invoice; coding: readonly InvoiceCodingLine[]; profile: ProfileAt }): PostingInput {
  const { businessId, invoice, coding, profile } = input;
  if (!invoice.invoiceDate) throw new LedgerError("EMPTY_ENTRY");
  const grossPence = coding.reduce((sum, part) => sum + parsePounds(part.amount), 0);
  const creditNote = (invoice.kind ?? "invoice") === "credit_note";
  const owner = ownerAccount(profile, "in");
  return {
    businessId,
    sourceKind: "purchase_invoice",
    sourceId: `${invoice.id}${PAID_PRIVATELY}`,
    date: invoice.invoiceDate,
    narrative: narrativeOf(`${PAID_PERSONALLY}${[invoice.supplier, invoice.invoiceNumber].filter(Boolean).join(" ") || "Invoice"}`),
    documentId: invoice.documentId,
    lines: [line(CONTROL.tradeCreditors, grossPence, creditNote ? "credit" : "debit", withContact(contactOf(invoice))), line(owner, grossPence, creditNote ? "debit" : "credit")],
  };
}

/** A movement on a bank or cash account against the account its origin, kind, allocations or heading say. */
export async function movementEntry(input: {
  businessId: BusinessId;
  movement: Movement;
  profile: ProfileAt;
  allocations: readonly Allocation[];
  accountOf: HeadingResolver;
  documentId?: string;
  /** The supplier of the invoice a payment movement belongs to. */
  contactId?: string;
  /** The contact of an allocation's item, by allocation id, when the item has one. */
  allocationContacts?: ReadonlyMap<string, string>;
}): Promise<PostingInput> {
  const { businessId, movement, profile, allocations, accountOf } = input;
  const signed = parsePounds(movement.amount);
  if (signed === 0) throw new LedgerError("EMPTY_ENTRY");
  const total = Math.abs(signed);
  const bankSide: Side = signed < 0 ? "credit" : "debit";
  const counterSide = opposite(bankSide);
  const date = movement.movementDate;
  const counters: JournalLineInput[] = [];

  if (movement.origin === "invoice") {
    counters.push(line(CONTROL.tradeCreditors, total, counterSide, withContact(input.contactId)));
  } else if (movement.kind === "owner_in" || movement.kind === "owner_out") {
    counters.push(line(ownerAccount(profile, movement.kind === "owner_in" ? "in" : "out"), total, counterSide));
  } else {
    let remaining = total;
    for (const allocation of allocations) {
      const share = Math.abs(allocation.amountPence);
      if (share === 0) continue;
      const control = allocation.account === CONTROL.tradeCreditors || allocation.account === CONTROL.tradeDebtors;
      const contactId = allocation.contactId || input.allocationContacts?.get(allocation.id);
      counters.push(line(allocation.account, share, counterSide, control ? withContact(contactId) : {}));
      remaining -= share;
    }
    if (remaining < 0) throw new LedgerError("UNBALANCED");
    if (remaining > 0) counters.push(...(await categoryLines({ profile, date, account: accountOf(movement.headingId), grossPence: remaining, side: counterSide })));
  }

  return {
    businessId,
    sourceKind: "movement",
    sourceId: movement.id,
    date,
    narrative: narrativeOf(movement.narrative),
    ...(input.documentId ? { documentId: input.documentId } : {}),
    lines: [line(bankAccountKey(movement.moneyAccountId), total, bankSide), ...mergeGst(counters)],
  };
}

/** Both legs of a transfer in one entry: the receiving account is debited, the sending one credited. */
export function transferEntry(input: { businessId: BusinessId; transferGroupId: string; legs: readonly Movement[] }): PostingInput {
  const { businessId, transferGroupId, legs } = input;
  const received = legs.find((leg) => parsePounds(leg.amount) > 0);
  const sent = legs.find((leg) => parsePounds(leg.amount) < 0);
  if (legs.length !== 2 || !received || !sent) throw new LedgerError("UNBALANCED");
  const pence = parsePounds(received.amount);
  if (pence !== -parsePounds(sent.amount)) throw new LedgerError("UNBALANCED");
  return {
    businessId,
    sourceKind: "transfer",
    sourceId: transferGroupId,
    date: received.movementDate,
    narrative: narrativeOf(received.narrative),
    lines: [line(bankAccountKey(received.moneyAccountId), pence, "debit"), line(bankAccountKey(sent.moneyAccountId), pence, "credit")],
  };
}

/** The balance a money account was opened with, set against the owner's equity. */
export function openingEntry(input: { businessId: BusinessId; moneyAccountId: string; date: string; openingPence: number; profile: ProfileAt }): PostingInput {
  const { businessId, moneyAccountId, date, openingPence, profile } = input;
  const side: Side = openingPence < 0 ? "credit" : "debit";
  const pence = Math.abs(openingPence);
  return {
    businessId,
    sourceKind: "opening_position",
    sourceId: `bank:${moneyAccountId}`,
    date,
    narrative: "Opening balance",
    lines: [line(bankAccountKey(moneyAccountId), pence, side), line(openingEquity(profile), pence, opposite(side))],
  };
}
