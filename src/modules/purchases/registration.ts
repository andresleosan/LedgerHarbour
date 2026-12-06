import { emptyRegistration, type Registration } from "../registry/contract";
import { createPurchaseInboxSource, createPurchaseOpenItemSource, createUnpaidSuppliersCheck } from "./open-items";

/** Persistence is read when a method runs, not when this module loads: the registry is imported by the services that use it. */
async function runtime() {
  const { getPersistenceContext } = await import("../persistence/repository-factory");
  return getPersistenceContext();
}

export const registration: Registration = {
  ...emptyRegistration(),
  openItemSources: [createPurchaseOpenItemSource(async () => {
    const context = await runtime();
    return { invoices: context.invoiceRepository, allocations: context.allocationReader, money: context.moneyRepository, purchases: context.purchasesRepository };
  })],
  inboxSources: [createPurchaseInboxSource(async () => ({ invoices: (await runtime()).invoiceRepository }))],
  closeChecks: [createUnpaidSuppliersCheck(async () => {
    const context = await runtime();
    return { invoices: context.invoiceRepository, tenancy: context.tenancyRepository };
  })],
};
