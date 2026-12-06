import { emptyRegistration, type NavItem, type Registration } from "../registry/contract";
import { createPurchaseInboxSource, createPurchaseOpenItemSource, createUnpaidSuppliersCheck } from "./open-items";

/** Persistence is read when a method runs, not when this module loads: the registry is imported by the services that use it. */
async function runtime() {
  const { getPersistenceContext } = await import("../persistence/repository-factory");
  return getPersistenceContext();
}

const CONTACTS_ICON = "M12 12a4 4 0 100-8 4 4 0 000 8zM4 21c0-4 4-6 8-6s8 2 8 6";

/** The suppliers and customers page, which was reachable only by its address. */
export const contactsNavItem: NavItem = { key: "contacts", href: "/contacts", labelKey: "purchases.contacts.nav", icon: CONTACTS_ICON, order: 45, mobile: false, visible: () => true };

export const registration: Registration = {
  ...emptyRegistration(),
  navItems: [contactsNavItem],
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
