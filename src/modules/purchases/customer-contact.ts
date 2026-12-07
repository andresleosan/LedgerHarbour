import type { BusinessId } from "../tenancy/types";
import { newContactId, normalizeContactName, PurchasesError, survivingContact, type PurchasesRepository } from "./repository";

/**
 * The contact for a customer name, created on its first invoice (CON-1). A merged spelling finds the survivor,
 * and a supplier that is also a customer becomes `both`. Used by the sales invoices so the debtors lines carry a `contactId`.
 */
export async function contactIdForCustomer(purchases: PurchasesRepository, businessId: BusinessId, customerName: string): Promise<string | null> {
  const name = customerName.trim();
  if (!name) return null;
  const now = new Date().toISOString();
  const existing = async (): Promise<string | null | undefined> => {
    const found = await purchases.findContactByName(businessId, name);
    if (!found) return undefined;
    const contact = found.mergedIntoId ? await survivingContact(purchases, businessId, found.id) : found;
    if (!contact) return null;
    if (contact.kind === "supplier") await purchases.updateContact({ ...contact, kind: "both", updatedAt: now });
    return contact.id;
  };
  const found = await existing();
  if (found !== undefined) return found;
  try {
    const created = await purchases.createContact({
      id: newContactId(), businessId, name: name.slice(0, 200), normalizedName: normalizeContactName(name).slice(0, 200), kind: "customer",
      email: null, gstNumber: null, defaultHeadingId: null, defaultGstTreatment: null, defaultMoneyAccountId: null,
      mergedIntoId: null, isActive: true, createdAt: now, updatedAt: now,
    });
    return created.id;
  } catch (error) {
    // Two invoices for a new customer at once (a double click): the second finds the contact the first made.
    if (error instanceof PurchasesError && error.code === "CONTACT_NAME_TAKEN") {
      const raced = await existing();
      if (raced !== undefined) return raced;
    }
    throw error;
  }
}
