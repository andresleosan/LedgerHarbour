import { parsePounds } from "../accounting/money";
import type { MoneyRepository } from "../accounting/money-repository";
import type { BankRepository } from "../bank/repository";
import type { Invoice, InvoiceRepository } from "../invoices/invoice-service";
import type { OnboardingActor, OnboardingRepository } from "../tenancy/business-service";
import type { BusinessId } from "../tenancy/types";
import { PURCHASE_SOURCE } from "./open-items";
import { listContacts } from "./purchases-service";
import { normalizeContactName, type Contact, type PurchasesRepository } from "./repository";

export interface SupplierInvoices {
  contact: Contact;
  /** The supplier's invoices, newest first, without the ones the owner threw away before approving them. */
  invoices: Invoice[];
  /** What is still owed to it, after the payments matched so far. A credit note takes away. */
  unpaidPence: number;
}

export interface SupplierInvoicesDependencies {
  tenancyRepository: OnboardingRepository;
  purchases: PurchasesRepository;
  invoices: Pick<InvoiceRepository, "listByBusinessId">;
  bank: Pick<BankRepository, "listAllocations">;
  money: Pick<MoneyRepository, "listYears" | "listMovements">;
}

function pence(total: string | null): number {
  try { return total === null ? 0 : parsePounds(total); } catch { return 0; }
}

/** Every supplier with its invoices. The whole business is read once, whatever the number of suppliers. */
export async function listSupplierInvoices(businessId: BusinessId, actor: OnboardingActor, deps: SupplierInvoicesDependencies): Promise<SupplierInvoices[]> {
  const suppliers = (await listContacts(businessId, actor, { tenancyRepository: deps.tenancyRepository, purchases: deps.purchases })).filter((contact) => contact.kind !== "customer");
  if (suppliers.length === 0) return [];
  const [contacts, invoices, allocations, years] = await Promise.all([deps.purchases.listContacts(businessId), deps.invoices.listByBusinessId(businessId), deps.bank.listAllocations(businessId), deps.money.listYears(businessId)]);
  const matched = allocations.filter((allocation) => allocation.source === PURCHASE_SOURCE);
  // An allocation of a deleted payment settles nothing.
  const live = new Set(matched.length === 0 ? [] : (await Promise.all(years.map((year) => deps.money.listMovements(businessId, year.id)))).flat().filter((movement) => movement.deletedAt === null).map((movement) => movement.id));
  const settled = new Map<string, number>();
  for (const allocation of matched) if (live.has(allocation.movementId)) settled.set(allocation.itemId, (settled.get(allocation.itemId) ?? 0) + Math.abs(allocation.amountPence));

  const byId = new Map(contacts.map((contact) => [contact.id, contact]));
  const byName = new Map(contacts.map((contact) => [contact.normalizedName, contact]));
  const survivor = (contact: Contact | undefined): string | undefined => {
    let current = contact;
    for (let hops = 0; current?.mergedIntoId && hops < 50; hops += 1) current = byId.get(current.mergedIntoId);
    return current?.id;
  };
  const rows = new Map(suppliers.map((contact) => [contact.id, { contact, invoices: [] as Invoice[], unpaidPence: 0 }]));
  for (const invoice of invoices) {
    if (invoice.voidedAt && invoice.reviewState !== "approved") continue;
    // Only an approved invoice carries its supplier's record; one still to review is found by the name read on it.
    const row = rows.get(survivor(invoice.contactId ? byId.get(invoice.contactId) : byName.get(normalizeContactName(invoice.supplier ?? ""))) ?? "");
    if (!row) continue;
    row.invoices.push(invoice);
    if (invoice.reviewState !== "approved" || invoice.voidedAt || invoice.paymentStatus !== "unpaid") continue;
    const owed = Math.max(Math.abs(pence(invoice.total)) - (settled.get(invoice.id) ?? 0), 0);
    row.unpaidPence += (invoice.kind ?? "invoice") === "credit_note" ? -owed : owed;
  }
  for (const row of rows.values()) row.invoices.sort((left, right) => (right.invoiceDate ?? "").localeCompare(left.invoiceDate ?? "") || right.createdAt.localeCompare(left.createdAt));
  return [...rows.values()];
}
