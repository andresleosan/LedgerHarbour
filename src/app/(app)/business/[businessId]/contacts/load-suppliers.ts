import type { AuthIdentity } from "@/modules/auth/auth-provider";
import { AuthorizationError } from "@/modules/permissions/authorize";
import { getPersistenceContext } from "@/modules/persistence/repository-factory";
import { PurchasesError } from "@/modules/purchases/repository";
import { listSupplierInvoices, type SupplierInvoices } from "@/modules/purchases/supplier-invoices";
import type { BusinessId } from "@/modules/tenancy/types";

/** The suppliers with their invoices, or null when they could not be read. */
export async function loadSuppliers(businessId: string, identity: AuthIdentity): Promise<SupplierInvoices[] | null> {
  const persistence = getPersistenceContext();
  try {
    return await listSupplierInvoices(businessId as BusinessId, identity, {
      tenancyRepository: persistence.tenancyRepository, purchases: persistence.purchasesRepository,
      invoices: persistence.invoiceRepository, bank: persistence.bankRepository, money: persistence.moneyRepository,
    });
  } catch (error) {
    if (!(error instanceof PurchasesError) && !(error instanceof AuthorizationError)) throw error;
    return null;
  }
}
