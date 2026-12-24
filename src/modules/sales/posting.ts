import type { JournalLineInput, PostingInput } from "../ledger/contract";
import { CONTROL, SYSTEM } from "../ledger/standard-chart";
import type { GstTreatment } from "../gst/contract";
import type { Settlement, SalesInvoice, Taking } from "./types";

/** Posting lines for the sales events; the entries are the table in the Task 5 plan. */

export function invoiceLines(invoice: SalesInvoice): JournalLineInput[] {
  const lines: JournalLineInput[] = [{ account: CONTROL.tradeDebtors, debitPence: invoice.grossPence, creditPence: 0, ...(invoice.contactId ? { contactId: invoice.contactId } : {}) }];
  for (const line of invoice.lines) {
    lines.push({ account: line.accountKey, debitPence: 0, creditPence: line.netPence, gstTreatment: line.gstTreatment, gstSide: "sale", memo: line.description });
  }
  if (invoice.gstPence > 0) lines.push({ account: CONTROL.gst, debitPence: 0, creditPence: invoice.gstPence });
  return lines;
}

/** A credit note is the invoice's mirror: income and GST debited, the customer's balance credited. */
export function creditNoteLines(note: SalesInvoice): JournalLineInput[] {
  const lines: JournalLineInput[] = [];
  for (const line of note.lines) {
    lines.push({ account: line.accountKey, debitPence: line.netPence, creditPence: 0, gstTreatment: line.gstTreatment, gstSide: "sale", memo: line.description });
  }
  if (note.gstPence > 0) lines.push({ account: CONTROL.gst, debitPence: note.gstPence, creditPence: 0 });
  lines.push({ account: CONTROL.tradeDebtors, debitPence: 0, creditPence: note.grossPence, ...(note.contactId ? { contactId: note.contactId } : {}) });
  return lines;
}

/** Where the net of one kind of takings is credited. */
function takingCredit(taking: Taking, netPence: number): JournalLineInput {
  switch (taking.kind) {
    case "tip":
      // Tips belong to the staff until paid out.
      return { account: CONTROL.wagesPayable, debitPence: 0, creditPence: netPence, memo: "Tips held for staff" };
    case "deposit":
      // Not income until the sale happens, so it is a liability to the customer until then.
      return { account: CONTROL.depositsHeld, debitPence: 0, creditPence: netPence, memo: "Customer deposit" };
    case "service_charge":
      return { account: "income.other", debitPence: 0, creditPence: netPence, gstTreatment: taking.gstTreatment ?? "standard", gstSide: "sale", memo: "Service charge" };
    default:
      return { account: SYSTEM.sales, debitPence: 0, creditPence: netPence, gstTreatment: taking.gstTreatment ?? "standard", gstSide: "sale", memo: "Takings" };
  }
}

export function takingsPosting(taking: Taking): PostingInput["lines"] {
  const lines: JournalLineInput[] = [{ account: CONTROL.cardClearing, debitPence: taking.grossPence, creditPence: 0 }];
  lines.push(takingCredit(taking, taking.grossPence - taking.gstPence));
  if (taking.gstPence > 0) lines.push({ account: CONTROL.gst, debitPence: 0, creditPence: taking.gstPence });
  return lines;
}

/** The part of the refunds that was sold under one treatment, with its GST apart. */
export interface RefundPart {
  treatment: GstTreatment;
  netPence: number;
  gstPence: number;
}

/** `refunds` says the GST of what was given back; none for a business that is not registered. */
export function settlementLines(settlement: Settlement, refunds: RefundPart[] = []): JournalLineInput[] {
  const lines: JournalLineInput[] = [];
  if (settlement.feesPence > 0) lines.push({ account: SYSTEM.paymentFees, debitPence: settlement.feesPence, creditPence: 0, memo: `${settlement.provider} fees` });
  const memo = `${settlement.provider} refunds`;
  for (const { treatment, netPence } of refunds) lines.push({ account: SYSTEM.salesRefunds, debitPence: netPence, creditPence: 0, gstTreatment: treatment, gstSide: "sale", memo });
  const gstPence = refunds.reduce((total, part) => total + part.gstPence, 0);
  if (gstPence > 0) lines.push({ account: CONTROL.gst, debitPence: gstPence, creditPence: 0 });
  if (settlement.refundsPence > 0 && refunds.length === 0) lines.push({ account: SYSTEM.salesRefunds, debitPence: settlement.refundsPence, creditPence: 0, memo });
  lines.push({ account: CONTROL.cardClearing, debitPence: 0, creditPence: settlement.feesPence + settlement.refundsPence });
  return lines;
}

export function badDebtLines(netPence: number, contactId: string | null): JournalLineInput[] {
  return [
    { account: SYSTEM.badDebts, debitPence: netPence, creditPence: 0 },
    { account: CONTROL.tradeDebtors, debitPence: 0, creditPence: netPence, ...(contactId ? { contactId } : {}) },
  ];
}

/** Relief on the GST of a written-off debt; the GST return counts this source kind in box 7. */
export function badDebtReliefLines(gstPence: number, contactId: string | null): JournalLineInput[] {
  return [
    { account: CONTROL.gst, debitPence: gstPence, creditPence: 0 },
    { account: CONTROL.tradeDebtors, debitPence: 0, creditPence: gstPence, ...(contactId ? { contactId } : {}) },
  ];
}
