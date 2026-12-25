import { CONTROL } from "../ledger/standard-chart";
import type { OpenItem, OpenItemSource } from "../registry/contract";
import type { BusinessId } from "../tenancy/types";
import type { SalesDependencies } from "./context";
import { formatSerial, viewOf } from "./invoices";
import { SalesError } from "./types";

export const SALES_SOURCES = { invoice: "sales_invoice", takings: "takings", settlement: "settlement" } as const;

async function allocatedTo(deps: SalesDependencies, businessId: BusinessId, source: string, itemId: string): Promise<number> {
  return (await deps.allocationReader.forItem(businessId, source, itemId)).reduce((sum, allocation) => sum + allocation.amountPence, 0);
}

/**
 * The three things a bank line can settle on the sales side. Unpaid invoices wait in trade debtors;
 * takings paid straight into the bank and card payouts wait in the card clearing account. Cash takings
 * are allocated when they are recorded, and card takings are cleared by the settlement that covers them.
 */
export function createSalesOpenItemSources(resolve: () => SalesDependencies): OpenItemSource[] {
  const invoices: OpenItemSource = {
    source: SALES_SOURCES.invoice,
    async list(businessId) {
      const all = await resolve().sales.listInvoices(businessId);
      return all.flatMap((invoice): OpenItem[] => {
        const view = viewOf(invoice, all);
        if (invoice.kind !== "invoice" || view.outstandingPence === 0) return [];
        return [{ source: SALES_SOURCES.invoice, id: invoice.id, account: CONTROL.tradeDebtors, contactName: invoice.customerName, date: invoice.issueDate, reference: formatSerial(invoice), outstandingPence: view.outstandingPence, contactId: invoice.contactId }];
      });
    },
    async listAt(businessId, date) {
      const { unpaidInvoicesAt } = await import("./checks");
      return (await unpaidInvoicesAt(resolve(), businessId, date)).map(({ invoice, outstandingPence }) => ({ source: SALES_SOURCES.invoice, id: invoice.id, account: CONTROL.tradeDebtors, contactName: invoice.customerName, date: invoice.issueDate, reference: formatSerial(invoice), outstandingPence, contactId: invoice.contactId }));
    },
    /** `allocatedPence` is the total now allocated to the invoice, not the latest part. */
    async settled(businessId, itemId, allocatedPence, date) {
      const deps = resolve();
      const invoice = await deps.sales.findInvoice(businessId, itemId);
      if (!invoice || invoice.kind !== "invoice") throw new SalesError("INVOICE_NOT_FOUND");
      if (invoice.paidPence === allocatedPence) return;
      await deps.sales.saveInvoice({ ...invoice, paidPence: allocatedPence, paidOn: allocatedPence > 0 ? date : null, updatedAt: new Date().toISOString() });
    },
  };

  const takings: OpenItemSource = {
    source: SALES_SOURCES.takings,
    async list(businessId) {
      const deps = resolve();
      const items: OpenItem[] = [];
      for (const taking of await deps.sales.listTakings(businessId)) {
        if (taking.voidedAt !== null || taking.method === "card") continue;
        const outstandingPence = taking.grossPence - (await allocatedTo(deps, businessId, SALES_SOURCES.takings, taking.id));
        if (outstandingPence !== 0) items.push({ source: SALES_SOURCES.takings, id: taking.id, account: CONTROL.cardClearing, contactName: null, date: taking.takingDate, reference: `${taking.kind} by ${taking.method}`, outstandingPence });
      }
      return items;
    },
    /** What is allocated to takings is read from the allocations, so there is nothing to store. */
    async settled() {},
  };

  const settlements: OpenItemSource = {
    source: SALES_SOURCES.settlement,
    async list(businessId) {
      const deps = resolve();
      const items: OpenItem[] = [];
      for (const settlement of await deps.sales.listSettlements(businessId)) {
        if (settlement.voidedAt !== null) continue;
        const outstandingPence = settlement.payoutPence - (await allocatedTo(deps, businessId, SALES_SOURCES.settlement, settlement.id));
        if (outstandingPence !== 0) items.push({ source: SALES_SOURCES.settlement, id: settlement.id, account: CONTROL.cardClearing, contactName: settlement.provider, date: settlement.settlementDate, reference: settlement.reference, outstandingPence });
      }
      return items;
    },
    async settled() {},
  };

  return [invoices, takings, settlements];
}
