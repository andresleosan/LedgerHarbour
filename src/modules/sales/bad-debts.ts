import type { OnboardingActor } from "../tenancy/business-service";
import type { BusinessId } from "../tenancy/types";
import { assertPeriodOpen } from "../ledger/contract";
import { ruleAt } from "../rules";
import { addMonths, roundDiv } from "./arithmetic";
import { audit, authorize, isoDate, type SalesDependencies } from "./context";
import { viewOf } from "./invoices";
import { badDebtLines, badDebtReliefLines } from "./posting";
import type { SalesRepository } from "./repository";
import { SalesError, type SalesInvoice } from "./types";

export interface BadDebt {
  invoiceId: string;
  serialNumber: number;
  customerName: string;
  writtenOffOn: string;
  /** The loss taken to the profit and loss account. */
  netPence: number;
  /** The GST still sitting in debtors until relief is accepted. */
  gstPence: number;
  /** The first day GST bad debt relief may be claimed. */
  reliefEligibleOn: string;
  reliefAcceptedOn: string | null;
}

/** Six months (a rule) after the sale, but not before the write-off. */
export async function reliefEligibleOn(invoice: Pick<SalesInvoice, "issueDate" | "taxPointDate" | "writtenOffOn">): Promise<string> {
  const sale = invoice.taxPointDate ?? invoice.issueDate;
  const months = Number((await ruleAt("gst.bad_debt_relief_months", sale)).value);
  const sixMonths = addMonths(sale, months);
  return invoice.writtenOffOn && invoice.writtenOffOn > sixMonths ? invoice.writtenOffOn : sixMonths;
}

export async function writeOffInvoice(businessId: BusinessId, invoiceId: string, input: { date: string }, actor: OnboardingActor, deps: SalesDependencies): Promise<SalesInvoice> {
  const context = await authorize(businessId, actor, deps, "edit_finance");
  const date = isoDate(input?.date);
  return deps.sales.settling(businessId, async () => {
    const invoice = typeof invoiceId === "string" ? await deps.sales.findInvoice(businessId, invoiceId) : null;
    if (!invoice || invoice.kind !== "invoice") throw new SalesError("INVOICE_NOT_FOUND");
    if (invoice.status !== "issued") throw new SalesError("INVOICE_NOT_ISSUED");
    if (invoice.writtenOffOn !== null) throw new SalesError("ALREADY_DONE", "written off");
    if (date < invoice.issueDate) throw new SalesError("INVALID_SALES_REQUEST", "date");
    const outstanding = viewOf(invoice, await deps.sales.listInvoices(businessId)).outstandingPence;
    if (outstanding <= 0) throw new SalesError("NOTHING_OUTSTANDING");
    await assertPeriodOpen(deps.ledger, businessId, date);
    // The unpaid GST stays in debtors as it was charged; only the net is lost until relief is accepted.
    const gstPence = invoice.gstPence === 0 ? 0 : roundDiv(outstanding, invoice.gstPence, invoice.grossPence);
    const netPence = outstanding - gstPence;
    const saved = await deps.sales.saveInvoice({ ...invoice, writtenOffOn: date, badDebtNetPence: netPence, badDebtGstPence: gstPence, updatedAt: new Date().toISOString() });
    if (netPence > 0) await deps.ledger.post({ businessId, sourceKind: "bad_debt", sourceId: invoice.id, date, narrative: `Bad debt ${invoice.customerName}`, lines: badDebtLines(netPence, invoice.contactId) });
    await audit(deps, context, { type: "sales_invoice_written_off", entityId: invoice.id, metadata: { netPence, gstPence } });
    return saved;
  });
}

export async function acceptBadDebtRelief(businessId: BusinessId, invoiceId: string, input: { date: string }, actor: OnboardingActor, deps: SalesDependencies): Promise<SalesInvoice> {
  const context = await authorize(businessId, actor, deps, "edit_finance");
  const date = isoDate(input?.date);
  return deps.sales.settling(businessId, async () => {
    const invoice = typeof invoiceId === "string" ? await deps.sales.findInvoice(businessId, invoiceId) : null;
    if (!invoice || invoice.kind !== "invoice") throw new SalesError("INVOICE_NOT_FOUND");
    if (invoice.writtenOffOn === null) throw new SalesError("NOT_WRITTEN_OFF");
    if (invoice.reliefAcceptedOn !== null) throw new SalesError("ALREADY_DONE", "relief accepted");
    if (invoice.badDebtGstPence <= 0) throw new SalesError("NOTHING_OUTSTANDING");
    if (date < (await reliefEligibleOn(invoice))) throw new SalesError("RELIEF_NOT_YET_ELIGIBLE");
    await assertPeriodOpen(deps.ledger, businessId, date);
    const saved = await deps.sales.saveInvoice({ ...invoice, reliefAcceptedOn: date, updatedAt: new Date().toISOString() });
    await deps.ledger.post({ businessId, sourceKind: "bad_debt_relief", sourceId: invoice.id, date, narrative: `GST bad debt relief ${invoice.customerName}`, lines: badDebtReliefLines(invoice.badDebtGstPence, invoice.contactId) });
    await audit(deps, context, { type: "sales_bad_debt_relief_accepted", entityId: invoice.id, metadata: { gstPence: invoice.badDebtGstPence } });
    return saved;
  });
}

/**
 * Written-off invoices whose write-off date or relief-eligible date falls in the range, for the GST return.
 * Reads only: the caller has already authorised the business.
 */
export async function listBadDebts(businessId: BusinessId, range: { from: string; to: string }, deps: { sales?: SalesRepository } = {}): Promise<BadDebt[]> {
  const sales = deps.sales ?? (await import("../persistence/repository-factory")).getPersistenceContext().salesRepository;
  const within = (date: string) => date >= range.from && date <= range.to;
  const debts: BadDebt[] = [];
  for (const invoice of await sales.listInvoices(businessId)) {
    if (invoice.kind !== "invoice" || invoice.writtenOffOn === null) continue;
    const eligible = await reliefEligibleOn(invoice);
    if (!within(invoice.writtenOffOn) && !within(eligible)) continue;
    debts.push({
      invoiceId: invoice.id, serialNumber: invoice.serialNumber, customerName: invoice.customerName, writtenOffOn: invoice.writtenOffOn,
      netPence: invoice.badDebtNetPence, gstPence: invoice.badDebtGstPence, reliefEligibleOn: eligible, reliefAcceptedOn: invoice.reliefAcceptedOn,
    });
  }
  return debts;
}
