import { belongsToKey, DuplicateClientKeyError } from "../shared/client-key";
import { settlingInMemory } from "../shared/settling";
import type { BusinessId } from "../tenancy/types";
import type { NewSalesInvoice, SalesRepository } from "./repository";
import type { Settlement, SalesInvoice, Taking } from "./types";

export function createMemorySalesRepository(): SalesRepository {
  const state = {
    invoices: new Map<string, SalesInvoice>(),
    takings: new Map<string, Taking>(),
    settlements: new Map<string, Settlement>(),
  };
  let depth = 0;
  let tail: Promise<void> = Promise.resolve();
  const copy = <T>(value: T): T => structuredClone(value);
  const own = <T extends { businessId: BusinessId }>(map: Map<string, T>, businessId: BusinessId) => [...map.values()].filter((row) => row.businessId === businessId);

  const repository: SalesRepository = {
    settling: settlingInMemory((operation) => repository.transaction(operation)),

    async transaction(operation) {
      if (depth > 0) return operation();
      const previous = tail;
      let release!: () => void;
      tail = new Promise((resolve) => { release = resolve; });
      await previous;
      const snapshot = copy({ invoices: [...state.invoices], takings: [...state.takings], settlements: [...state.settlements] });
      depth += 1;
      try {
        return await operation();
      } catch (error) {
        state.invoices = new Map(snapshot.invoices);
        state.takings = new Map(snapshot.takings);
        state.settlements = new Map(snapshot.settlements);
        throw error;
      } finally {
        depth -= 1;
        release();
      }
    },

    async createInvoice(invoice: NewSalesInvoice) {
      if (invoice.clientKey && own(state.invoices, invoice.businessId).some((row) => row.clientKey === invoice.clientKey)) throw new DuplicateClientKeyError();
      const serialNumber = Math.max(0, ...own(state.invoices, invoice.businessId).map((row) => row.serialNumber)) + 1;
      const stored: SalesInvoice = copy({ ...invoice, serialNumber });
      state.invoices.set(stored.id, stored);
      return copy(stored);
    },
    async findInvoice(businessId, id) {
      const row = state.invoices.get(id);
      return row && row.businessId === businessId ? copy(row) : null;
    },
    async findInvoiceByClientKey(businessId, clientKey) {
      const row = own(state.invoices, businessId).find((candidate) => candidate.clientKey === clientKey);
      return row ? copy(row) : null;
    },
    async listInvoices(businessId) {
      return own(state.invoices, businessId).sort((left, right) => left.serialNumber - right.serialNumber).map(copy);
    },
    async saveInvoice(invoice) {
      const current = state.invoices.get(invoice.id);
      if (!current || current.businessId !== invoice.businessId) throw new Error("sales invoice not found");
      // Serial number, kind and lines are fixed at issue.
      const stored: SalesInvoice = copy({ ...invoice, serialNumber: current.serialNumber, kind: current.kind, lines: current.lines });
      state.invoices.set(stored.id, stored);
      return copy(stored);
    },

    async createTaking(taking) {
      if (taking.clientKey && own(state.takings, taking.businessId).some((row) => row.clientKey === taking.clientKey)) throw new DuplicateClientKeyError();
      state.takings.set(taking.id, copy(taking));
      return copy(taking);
    },
    async findTaking(businessId, id) {
      const row = state.takings.get(id);
      return row && row.businessId === businessId ? copy(row) : null;
    },
    async findTakingsByClientKey(businessId, clientKey) {
      const stored = own(state.takings, businessId).filter((row) => belongsToKey(row.clientKey, clientKey));
      return stored.sort((left, right) => Number(left.clientKey!.slice(clientKey.length + 1)) - Number(right.clientKey!.slice(clientKey.length + 1))).map(copy);
    },
    async listTakings(businessId) {
      return own(state.takings, businessId).sort((left, right) => left.takingDate.localeCompare(right.takingDate) || left.createdAt.localeCompare(right.createdAt)).map(copy);
    },
    async saveTaking(taking) {
      const current = state.takings.get(taking.id);
      if (!current || current.businessId !== taking.businessId) throw new Error("taking not found");
      state.takings.set(taking.id, copy(taking));
      return copy(taking);
    },

    async createSettlement(settlement) {
      state.settlements.set(settlement.id, copy(settlement));
      return copy(settlement);
    },
    async findSettlement(businessId, id) {
      const row = state.settlements.get(id);
      return row && row.businessId === businessId ? copy(row) : null;
    },
    async findSettlementByReference(businessId, provider, reference) {
      const row = own(state.settlements, businessId).find((candidate) => candidate.provider === provider && candidate.reference === reference && candidate.voidedAt === null);
      return row ? copy(row) : null;
    },
    async listSettlements(businessId) {
      return own(state.settlements, businessId).sort((left, right) => left.settlementDate.localeCompare(right.settlementDate) || left.createdAt.localeCompare(right.createdAt)).map(copy);
    },
    async saveSettlement(settlement) {
      const current = state.settlements.get(settlement.id);
      if (!current || current.businessId !== settlement.businessId) throw new Error("settlement not found");
      state.settlements.set(settlement.id, copy(settlement));
      return copy(settlement);
    },
  };
  return repository;
}
