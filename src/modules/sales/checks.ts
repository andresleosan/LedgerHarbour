import type { OnboardingActor } from "../tenancy/business-service";
import type { BusinessId } from "../tenancy/types";
import type { CloseCheck, InboxItem, InboxSource } from "../registry/contract";
import { audit, authorize, isoDate, todayOf, type SalesDependencies } from "./context";
import { formatSerial } from "./invoices";
import { reliefEligibleOn } from "./bad-debts";
import { poundsText } from "./invoice-pdf";
import { SALES_SOURCES } from "./open-items";
import type { SalesInvoice } from "./types";

export const UNPAID_CUSTOMERS_CHECK = "unpaid_customers_confirmed";
const CONFIRMED = "sales_unpaid_customers_confirmed";

export interface UnpaidInvoice {
  invoice: SalesInvoice;
  outstandingPence: number;
}

/**
 * Invoices issued on or before `date` that were still unpaid on that day: what a later receipt settled is put back,
 * using the dates of the bank allocations. Written-off invoices count as paid from their write-off date.
 */
export async function unpaidInvoicesAt(deps: SalesDependencies, businessId: BusinessId, date: string): Promise<UnpaidInvoice[]> {
  const all = await deps.sales.listInvoices(businessId);
  const result: UnpaidInvoice[] = [];
  for (const invoice of all) {
    if (invoice.kind !== "invoice" || invoice.status !== "issued" || invoice.issueDate > date) continue;
    if (invoice.writtenOffOn !== null && invoice.writtenOffOn <= date) continue;
    const credited = all.filter((note) => note.kind === "credit_note" && note.creditForId === invoice.id && note.status === "issued" && note.issueDate <= date).reduce((sum, note) => sum + note.grossPence, 0);
    const allocations = await deps.allocationReader.forItem(businessId, SALES_SOURCES.invoice, invoice.id);
    const received = allocations.filter((allocation) => allocation.date <= date).reduce((sum, allocation) => sum + allocation.amountPence, 0);
    // Without allocations (the bank has not reported any) the stored total is the best knowledge.
    const paid = allocations.length > 0 ? received : invoice.paidOn !== null && invoice.paidOn <= date ? invoice.paidPence : 0;
    const outstandingPence = invoice.grossPence - credited - paid;
    if (outstandingPence > 0) result.push({ invoice, outstandingPence });
  }
  return result;
}

/** The owner confirms the customers still owing at the end of a range are right (or that nobody owed anything). */
export async function confirmUnpaidCustomers(businessId: BusinessId, range: { from: string; to: string }, actor: OnboardingActor, deps: SalesDependencies): Promise<void> {
  const context = await authorize(businessId, actor, deps, "edit_finance");
  const to = isoDate(range?.to);
  const from = isoDate(range?.from);
  await audit(deps, context, { type: CONFIRMED, entityId: businessId, metadata: { from, to } });
}

export function createUnpaidCustomersCheck(resolve: () => SalesDependencies): CloseCheck {
  return {
    key: UNPAID_CUSTOMERS_CHECK,
    async run(businessId, range) {
      const deps = resolve();
      const unpaid = await unpaidInvoicesAt(deps, businessId, range.to);
      if (unpaid.length === 0) return { status: "done", detail: "No customer owes the business money at the end of the period.", es: "Ningún cliente debe dinero al final del periodo." };
      const total = unpaid.reduce((sum, item) => sum + item.outstandingPence, 0);
      const confirmed = (await deps.tenancy.listAuditEvents(businessId)).some((event) => event.type === CONFIRMED && event.metadata?.from === range.from && event.metadata?.to === range.to);
      const detail = `${unpaid.length} unpaid customer invoice${unpaid.length === 1 ? "" : "s"} worth ${poundsText(total)}.`;
      const es = `${unpaid.length === 1 ? "1 factura de cliente sin cobrar" : `${unpaid.length} facturas de clientes sin cobrar`}, por ${poundsText(total)}.`;
      return confirmed ? { status: "done", detail: `${detail} Confirmed by the owner.`, es: `${es} Confirmado por el dueño.` } : { status: "open", detail, es };
    },
  };
}

export function createSalesInboxSource(resolve: () => SalesDependencies): InboxSource {
  return {
    async list(businessId, actorId) {
      const deps = resolve();
      await authorize(businessId, actorId, deps, "read_finance");
      const today = todayOf(deps);
      const all = await deps.sales.listInvoices(businessId);
      const items: InboxItem[] = [];
      for (const { invoice, outstandingPence } of await unpaidInvoicesAt(deps, businessId, today)) {
        if (!invoice.dueDate || invoice.dueDate >= today) continue;
        items.push({
          id: `sales-overdue-${invoice.id}`, kind: "sales_invoice_overdue", title: `${formatSerial(invoice)} from ${invoice.customerName} is overdue`,
          why: `${poundsText(outstandingPence)} was due on ${invoice.dueDate} and has not been received.`,
          ifSkipped: "The money stays out of your bank and the year-end list of unpaid customers will include it.",
          es: { title: `${formatSerial(invoice)} de ${invoice.customerName} está sin cobrar y ya venció`, why: `${poundsText(outstandingPence)} vencían el ${invoice.dueDate} y no han llegado.`, ifSkipped: "El dinero no entra en tu banco y saldrá en la lista de clientes que deben al cierre del año." },
          href: `/business/${businessId}/sales/invoices/${invoice.id}`, urgency: 2, dueDate: invoice.dueDate,
        });
      }
      for (const invoice of all) {
        if (invoice.kind !== "invoice" || invoice.writtenOffOn === null || invoice.reliefAcceptedOn !== null || invoice.badDebtGstPence <= 0) continue;
        const eligible = await reliefEligibleOn(invoice);
        if (eligible > today) continue;
        items.push({
          id: `sales-relief-${invoice.id}`, kind: "sales_bad_debt_relief", title: `GST relief can be claimed on ${formatSerial(invoice)}`,
          why: `${poundsText(invoice.badDebtGstPence)} of GST on a debt you wrote off can come back from the next GST return.`,
          ifSkipped: "The GST stays unclaimed.",
          es: { title: `Puedes recuperar el GST de ${formatSerial(invoice)}`, why: `${poundsText(invoice.badDebtGstPence)} de GST de una deuda que diste por perdida pueden volver en la próxima declaración.`, ifSkipped: "Ese GST se queda sin reclamar." },
          href: `/business/${businessId}/sales/invoices/${invoice.id}`, urgency: 2, dueDate: eligible,
        });
      }
      return items;
    },
  };
}

