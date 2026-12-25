import type { Database } from "../../db/client";
import { createPostgresSalesRepository as createPostgres } from "./postgres-repository";
import type { Settling } from "../shared/settling";
import type { BusinessId } from "../tenancy/types";
import type { Settlement, SalesInvoice, Taking } from "./types";

export type NewSalesInvoice = Omit<SalesInvoice, "serialNumber">;

/** Every method is scoped by business: an id from another business is "not found". */
export interface SalesRepository {
  /** Joins the caller's transaction when one is open; a throw undoes every write made inside. */
  transaction<T>(operation: () => Promise<T>): Promise<T>;
  /** A transaction in which nobody else settles anything of the business. */
  settling: Settling;
  /** Stores the invoice with the business's next serial number; the number is only used if the transaction commits. */
  createInvoice(invoice: NewSalesInvoice): Promise<SalesInvoice>;
  findInvoice(businessId: BusinessId, id: string): Promise<SalesInvoice | null>;
  /** The invoice a request with this client key made, or null. */
  findInvoiceByClientKey(businessId: BusinessId, clientKey: string): Promise<SalesInvoice | null>;
  /** Invoices and credit notes, by serial number. */
  listInvoices(businessId: BusinessId): Promise<SalesInvoice[]>;
  /** Saves the header fields; lines never change after issue. */
  saveInvoice(invoice: SalesInvoice): Promise<SalesInvoice>;
  createTaking(taking: Taking): Promise<Taking>;
  findTaking(businessId: BusinessId, id: string): Promise<Taking | null>;
  /** The rows a request with this client key made, in the order they were sent; empty when there are none. */
  findTakingsByClientKey(businessId: BusinessId, clientKey: string): Promise<Taking[]>;
  /** By date, then creation. */
  listTakings(businessId: BusinessId): Promise<Taking[]>;
  saveTaking(taking: Taking): Promise<Taking>;
  createSettlement(settlement: Settlement): Promise<Settlement>;
  findSettlement(businessId: BusinessId, id: string): Promise<Settlement | null>;
  findSettlementByReference(businessId: BusinessId, provider: string, reference: string): Promise<Settlement | null>;
  listSettlements(businessId: BusinessId): Promise<Settlement[]>;
  saveSettlement(settlement: Settlement): Promise<Settlement>;
}

export { createMemorySalesRepository } from "./memory-repository";

export function createPostgresSalesRepository(database: Database): SalesRepository {
  return createPostgres(database);
}
