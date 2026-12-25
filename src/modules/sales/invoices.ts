import { randomUUID } from "node:crypto";

import type { OnboardingActor } from "../tenancy/business-service";
import type { BusinessId } from "../tenancy/types";
import { assertPeriodOpen, type AccountKey } from "../ledger/contract";
import { SYSTEM } from "../ledger/standard-chart";
import type { GstTreatment } from "../gst/contract";
import { rateRuleAt } from "../rules";
import { distribute, roundDiv } from "./arithmetic";
import { createOnce, refuseSavedBefore } from "../shared/client-key";
import { audit, authorize, boundedText, isoDate, optionalClientKey, positivePence, todayOf, type SalesDependencies } from "./context";
import { creditNoteLines, invoiceLines } from "./posting";
import { SalesError, paymentStatusOf, type PaymentStatus, type SalesInvoice, type SalesInvoiceLine } from "./types";

const TREATMENTS: readonly GstTreatment[] = ["standard", "zero_rated", "exempt", "outside_scope", "import_goods", "reverse_charge_services", "ise_supply", "unregistered_supplier"];
const QUANTITY = /^\d{1,8}(\.\d{1,4})?$/;

export interface InvoiceLineInput {
  description: string;
  quantity?: string;
  /** What the line is worth before GST, in pence. */
  netPence: number;
  gstTreatment?: GstTreatment;
  /** An income account of the business; the standard sales account when absent. */
  accountKey?: AccountKey;
}

export interface IssueInvoiceInput {
  customerName: string;
  contactId?: string | null;
  issueDate: string;
  taxPointDate?: string | null;
  dueDate?: string | null;
  reference?: string | null;
  notes?: string | null;
  lines: InvoiceLineInput[];
  /** Makes the request safe to repeat: the same key again returns the invoice already made, with no second invoice or ledger entry. */
  clientKey?: string;
  /** Tries whose answer was lost: one that did get through is told (`ALREADY_SAVED`) instead of making another invoice. */
  previousKeys?: string[];
}

export interface InvoiceView extends SalesInvoice {
  creditedPence: number;
  outstandingPence: number;
  paymentStatus: PaymentStatus;
}

/** Credited so far against one invoice: the gross of its issued credit notes. */
export function creditedAgainst(all: SalesInvoice[], invoiceId: string): number {
  return all.filter((note) => note.kind === "credit_note" && note.creditForId === invoiceId && note.status === "issued").reduce((sum, note) => sum + note.grossPence, 0);
}

export function viewOf(invoice: SalesInvoice, all: SalesInvoice[]): InvoiceView {
  const creditedPence = invoice.kind === "invoice" ? creditedAgainst(all, invoice.id) : 0;
  const outstandingPence = invoice.kind === "invoice" && invoice.status === "issued" && invoice.writtenOffOn === null ? invoice.grossPence - creditedPence - invoice.paidPence : 0;
  return { ...invoice, creditedPence, outstandingPence, paymentStatus: paymentStatusOf(invoice, creditedPence) };
}

async function incomeAccounts(deps: SalesDependencies, businessId: BusinessId): Promise<Set<AccountKey>> {
  return new Set((await deps.chart.listAccounts(businessId)).filter((account) => account.type === "income").map((account) => account.key));
}

export function formatSerial(invoice: Pick<SalesInvoice, "kind" | "serialNumber">): string {
  return `${invoice.kind === "credit_note" ? "CN" : "INV"}-${String(invoice.serialNumber).padStart(4, "0")}`;
}

async function save(deps: SalesDependencies, invoice: Omit<SalesInvoice, "serialNumber">, post: (saved: SalesInvoice) => Promise<void>): Promise<SalesInvoice> {
  // The number and the ledger entry stand or fall together, so a refused request leaves no gap in the numbering.
  return deps.sales.transaction(async () => {
    const saved = await deps.sales.createInvoice(invoice);
    await post(saved);
    return saved;
  });
}

/** What each line adds up to with the GST the business charges on `date`: the one sum, for the invoice and for what is shown before it is made. */
async function withGst<Line extends { netPence: number; gstTreatment: GstTreatment }>(businessId: BusinessId, date: string, lines: readonly Line[], deps: Pick<SalesDependencies, "profile">) {
  const { registered } = (await deps.profile.profileAt(businessId, date)).gst;
  const rate = registered ? await rateRuleAt("gst.standard_rate", date) : { numerator: 0, denominator: 1 };
  const priced = lines.map((line) => ({ ...line, gstPence: line.gstTreatment === "standard" ? roundDiv(line.netPence, rate.numerator, rate.denominator) : 0 }));
  const netPence = priced.reduce((sum, line) => sum + line.netPence, 0);
  const gstPence = priced.reduce((sum, line) => sum + line.gstPence, 0);
  return { registered, lines: priced, netPence, gstPence, grossPence: netPence + gstPence };
}

export interface InvoiceQuote {
  registered: boolean;
  /** Registered with no number to print on it: the invoice would be refused. */
  numberMissing: boolean;
  netPence: number;
  gstPence: number;
  grossPence: number;
}

/** What an invoice would come to, for the owner to see before it is made. Nothing is saved; with no lines it only says how the business stands. */
export async function quoteSalesInvoice(businessId: BusinessId, input: { issueDate: string; lines: { netPence: number }[] }, actor: OnboardingActor, deps: SalesDependencies): Promise<InvoiceQuote> {
  await authorize(businessId, actor, deps, "edit_finance");
  if (input.lines.length > 100) throw new SalesError("INVALID_SALES_REQUEST", "lines");
  const lines = input.lines.map((line, index) => ({ netPence: positivePence(line.netPence, `lines.${index}.netPence`), gstTreatment: "standard" as const }));
  const { registered, netPence, gstPence, grossPence } = await withGst(businessId, isoDate(input.issueDate), lines, deps);
  return { registered, numberMissing: registered && !(await deps.supplierGstNumber?.(businessId)), netPence, gstPence, grossPence };
}

export async function issueSalesInvoice(businessId: BusinessId, input: IssueInvoiceInput, actor: OnboardingActor, deps: SalesDependencies): Promise<SalesInvoice> {
  const context = await authorize(businessId, actor, deps, "edit_finance");
  const clientKey = optionalClientKey(input?.clientKey);
  const findByKey = () => deps.sales.findInvoiceByClientKey(businessId, clientKey!);
  if (clientKey) {
    const repeated = await findByKey();
    if (repeated) return repeated;
  }
  await refuseSavedBefore(input?.previousKeys, async (key) => { const saved = await deps.sales.findInvoiceByClientKey(businessId, key); return saved?.status === "issued" ? saved : null; });
  const customerName = boundedText(input?.customerName, "customerName", 200)!;
  const issueDate = isoDate(input?.issueDate);
  const taxPointDate = input.taxPointDate ? isoDate(input.taxPointDate) : null;
  const dueDate = input.dueDate ? isoDate(input.dueDate) : null;
  if (dueDate && dueDate < issueDate) throw new SalesError("INVALID_SALES_REQUEST", "dueDate");
  if (!Array.isArray(input.lines) || input.lines.length === 0 || input.lines.length > 100) throw new SalesError("INVALID_SALES_REQUEST", "lines");
  await assertPeriodOpen(deps.ledger, businessId, issueDate);

  const income = await incomeAccounts(deps, businessId);
  const { registered, lines, netPence, gstPence } = await withGst(businessId, taxPointDate ?? issueDate, input.lines.map((line, index) => {
    const netPence = positivePence(line?.netPence, `lines.${index}.netPence`);
    const gstTreatment = line.gstTreatment ?? "standard";
    if (!TREATMENTS.includes(gstTreatment)) throw new SalesError("INVALID_SALES_REQUEST", `lines.${index}.gstTreatment`);
    const accountKey = line.accountKey ?? SYSTEM.sales;
    if (!income.has(accountKey)) throw new SalesError("UNKNOWN_INCOME_ACCOUNT", accountKey);
    const quantity = line.quantity === undefined ? "1" : line.quantity;
    if (!QUANTITY.test(quantity)) throw new SalesError("INVALID_SALES_REQUEST", `lines.${index}.quantity`);
    return {
      lineNo: index + 1,
      description: boundedText(line.description, `lines.${index}.description`, 300)!,
      quantity,
      netPence,
      gstTreatment,
      accountKey,
    };
  }), deps);
  if (netPence <= 0) throw new SalesError("INVALID_SALES_REQUEST", "lines");
  if (registered && !(await deps.supplierGstNumber?.(businessId))) throw new SalesError("GST_NUMBER_REQUIRED");

  const now = new Date().toISOString();
  const draft: Omit<SalesInvoice, "serialNumber"> = {
    id: randomUUID(), businessId, clientKey, kind: "invoice", creditForId: null, contactId: input.contactId ?? (await deps.customerContactId?.(businessId, customerName)) ?? null, customerName, issueDate, taxPointDate, dueDate,
    reference: boundedText(input.reference, "reference", 100, { optional: true }), notes: boundedText(input.notes, "notes", 1000, { optional: true }),
    netPence, gstPence, grossPence: netPence + gstPence, paidPence: 0, paidOn: null, status: "issued", issuedAt: now, voidedAt: null,
    writtenOffOn: null, badDebtNetPence: 0, badDebtGstPence: 0, reliefAcceptedOn: null, createdBy: context.actorId, createdAt: now, updatedAt: now, lines,
  };
  const make = () => save(deps, draft, async (stored) => {
    await deps.ledger.post({ businessId, sourceKind: "sales_invoice", sourceId: stored.id, date: issueDate, narrative: `${formatSerial(stored)} ${customerName}`, lines: invoiceLines(stored) });
    await audit(deps, context, { type: "sales_invoice_issued", entityId: stored.id, metadata: { serialNumber: stored.serialNumber, grossPence: stored.grossPence } });
  });
  return clientKey ? createOnce(findByKey, make) : make();
}

export interface CreditNoteInput {
  /** Makes the request safe to repeat: the same key returns the credit note it made the first time. */
  clientKey?: string;
  date: string;
  /** Gross pence credited; the rest of the invoice when absent. */
  creditPence?: number;
  reason?: string | null;
}

export async function issueCreditNote(businessId: BusinessId, invoiceId: string, input: CreditNoteInput, actor: OnboardingActor, deps: SalesDependencies): Promise<SalesInvoice> {
  const context = await authorize(businessId, actor, deps, "edit_finance");
  const clientKey = optionalClientKey(input?.clientKey);
  const findByKey = () => deps.sales.findInvoiceByClientKey(businessId, clientKey!);
  if (clientKey) {
    const repeated = await findByKey();
    if (repeated) return repeated;
  }
  const date = isoDate(input?.date);
  const make = () => deps.sales.settling(businessId, async () => {
    const original = typeof invoiceId === "string" ? await deps.sales.findInvoice(businessId, invoiceId) : null;
    if (!original || original.kind !== "invoice") throw new SalesError("INVOICE_NOT_FOUND");
    if (original.status !== "issued") throw new SalesError("INVOICE_NOT_ISSUED");
    if (date < original.issueDate) throw new SalesError("INVALID_SALES_REQUEST", "date");
    await assertPeriodOpen(deps.ledger, businessId, date);
    const credited = creditedAgainst(await deps.sales.listInvoices(businessId), original.id);
    const remaining = original.grossPence - credited;
    const creditPence = input.creditPence === undefined ? remaining : positivePence(input.creditPence, "creditPence");
    if (creditPence <= 0 || creditPence > remaining) throw new SalesError("CREDIT_EXCEEDS_INVOICE");

    // The credit is spread over the invoice's lines in proportion to their gross, then split into net and GST line by line.
    const shares = distribute(creditPence, original.lines.map((line) => line.netPence + line.gstPence));
    const lines: SalesInvoiceLine[] = original.lines.map((line, index) => {
      const gstPence = line.gstPence === 0 ? 0 : roundDiv(shares[index], line.gstPence, line.netPence + line.gstPence);
      return { ...line, quantity: "1", netPence: shares[index] - gstPence, gstPence };
    }).filter((line) => line.netPence > 0 || line.gstPence > 0).map((line, index) => ({ ...line, lineNo: index + 1 }));
    const gstPence = lines.reduce((sum, line) => sum + line.gstPence, 0);
    const now = new Date().toISOString();
    const draft: Omit<SalesInvoice, "serialNumber"> = {
      id: randomUUID(), businessId, clientKey, kind: "credit_note", creditForId: original.id, contactId: original.contactId, customerName: original.customerName, issueDate: date,
      taxPointDate: null, dueDate: null, reference: null, notes: boundedText(input.reason, "reason", 1000, { optional: true }),
      netPence: creditPence - gstPence, gstPence, grossPence: creditPence, paidPence: 0, paidOn: null, status: "issued", issuedAt: now, voidedAt: null,
      writtenOffOn: null, badDebtNetPence: 0, badDebtGstPence: 0, reliefAcceptedOn: null, createdBy: context.actorId, createdAt: now, updatedAt: now, lines,
    };
    return save(deps, draft, async (stored) => {
      await deps.ledger.post({ businessId, sourceKind: "sales_credit_note", sourceId: stored.id, date, narrative: `${formatSerial(stored)} credit for ${formatSerial(original)}`, lines: creditNoteLines(stored) });
      await audit(deps, context, { type: "sales_credit_note_issued", entityId: stored.id, metadata: { creditForId: original.id, grossPence: creditPence } });
    });
  });
  return clientKey ? createOnce(findByKey, make) : make();
}

/** Voids an invoice or credit note; the reversal is dated `date` when the original date's period is locked. */
export async function voidSalesInvoice(businessId: BusinessId, invoiceId: string, input: { date?: string }, actor: OnboardingActor, deps: SalesDependencies): Promise<SalesInvoice> {
  const context = await authorize(businessId, actor, deps, "edit_finance");
  const date = input?.date === undefined ? todayOf(deps) : isoDate(input.date);
  return deps.sales.settling(businessId, async () => {
    const invoice = typeof invoiceId === "string" ? await deps.sales.findInvoice(businessId, invoiceId) : null;
    if (!invoice) throw new SalesError("INVOICE_NOT_FOUND");
    if (invoice.status === "void") return invoice;
    if (invoice.status !== "issued") throw new SalesError("INVOICE_NOT_ISSUED");
    if (invoice.paidPence > 0) throw new SalesError("INVOICE_HAS_RECEIPTS");
    if (invoice.writtenOffOn !== null) throw new SalesError("ALREADY_DONE", "written off");
    if (invoice.kind === "invoice" && creditedAgainst(await deps.sales.listInvoices(businessId), invoice.id) > 0) throw new SalesError("INVOICE_HAS_CREDIT_NOTES");
    const sourceKind = invoice.kind === "invoice" ? "sales_invoice" : "sales_credit_note";
    const now = new Date().toISOString();
    const saved = await deps.sales.saveInvoice({ ...invoice, status: "void", voidedAt: now, updatedAt: now });
    await deps.ledger.voidSource(businessId, sourceKind, invoice.id, date);
    await audit(deps, context, { type: "sales_invoice_voided", entityId: invoice.id, metadata: { serialNumber: invoice.serialNumber } });
    return saved;
  });
}

export async function listSalesInvoices(businessId: BusinessId, actor: OnboardingActor, deps: SalesDependencies): Promise<InvoiceView[]> {
  await authorize(businessId, actor, deps, "read_finance");
  const all = await deps.sales.listInvoices(businessId);
  return all.map((invoice) => viewOf(invoice, all));
}

export async function getSalesInvoice(businessId: BusinessId, invoiceId: string, actor: OnboardingActor, deps: SalesDependencies): Promise<InvoiceView> {
  await authorize(businessId, actor, deps, "read_finance");
  const invoice = typeof invoiceId === "string" ? await deps.sales.findInvoice(businessId, invoiceId) : null;
  if (!invoice) throw new SalesError("INVOICE_NOT_FOUND");
  return viewOf(invoice, await deps.sales.listInvoices(businessId));
}
