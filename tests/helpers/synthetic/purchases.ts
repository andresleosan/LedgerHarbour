import { randomUUID } from "node:crypto";

import { importHeadings, listHeadings, type TemplateHeadingInput } from "../../../src/modules/accounting/heading-service";
import { createTestDatabase } from "../../../src/db/test-database";
import { FakeOcrProvider, type FakeOcrProviderOptions } from "../../../src/modules/invoices/fake-ocr-provider";
import { createMemoryLedgerStore } from "../../../src/modules/ledger/memory-ledger-store";
import { createInvoiceFromOcr, type Invoice, type InvoiceDependencies } from "../../../src/modules/invoices/invoice-service";
import type { DocumentId } from "../../../src/modules/invoices/ocr-provider";
import { defaultProfile, type ProfileAt, type ProfileReader } from "../../../src/modules/profile/contract";
import { createPersistenceContext, type PersistenceContext } from "../../../src/modules/persistence/repository-factory";
import type { Allocation, AllocationReader } from "../../../src/modules/registry/contract";
import type { BusinessId, UserId } from "../../../src/modules/tenancy/types";
import { syntheticBusiness } from "../synthetic-books";

export type PersistenceModeName = "memory" | "postgres";

const HEADINGS: TemplateHeadingInput[] = [
  { position: 1, templateValue: "Fuel", valueType: "text", group: "expenses", order: 1, blockedReason: null },
  { position: 2, templateValue: "Rent", valueType: "text", group: "expenses", order: 2, blockedReason: null },
  { position: 3, templateValue: "Phone", valueType: "text", group: "expenses", order: 3, blockedReason: null },
];

/** A hand-written allocation reader: the bank workstream's real one is never imported. */
export class FakeAllocations implements AllocationReader {
  readonly rows: Allocation[] = [];
  add(allocation: Omit<Allocation, "id">): Allocation {
    const row = { id: randomUUID(), ...allocation };
    this.rows.push(row);
    return row;
  }
  async forItem(_businessId: BusinessId, source: string, itemId: string) {
    return this.rows.filter((row) => row.source === source && row.itemId === itemId);
  }
  async forMovement(_businessId: BusinessId, movementId: string) {
    return this.rows.filter((row) => row.movementId === movementId);
  }
}

export interface PurchasesFixture {
  mode: PersistenceModeName;
  context: PersistenceContext;
  deps: InvoiceDependencies;
  businessId: BusinessId;
  ownerId: UserId;
  yearId: string;
  bankAccountId: string;
  headings: { fuel: string; rent: string; phone: string };
  allocations: FakeAllocations;
  /** Switches the fake profile reader to a business registered for GST from the start of 2026. */
  setRegistered(registered: boolean): void;
  /** Locks a date range in the ledger the services check. */
  lock(from: string, to: string): Promise<void>;
  /** Stores a document and reads it with the fake provider; each call is a new document. */
  read(reading?: FakeOcrProviderOptions["reading"], fileName?: string): Promise<Invoice>;
  close(): Promise<void>;
}

/** Synthetic S1 books with the purchases services wired to the chosen persistence mode. */
export async function purchasesFixture(mode: PersistenceModeName): Promise<PurchasesFixture> {
  const database = mode === "postgres" ? await createTestDatabase() : null;
  const context = database ? createPersistenceContext({ mode: "postgres", database: database.db }) : createPersistenceContext({ mode: "memory" });
  const business = await syntheticBusiness("S1", context);
  const headingDeps = { tenancyRepository: context.tenancyRepository, headings: context.headingRepository };
  await importHeadings(business.businessId, HEADINGS, business.ownerId, headingDeps);
  const [fuel, rent, phone] = await listHeadings(business.businessId, business.ownerId, headingDeps);

  let profile: ProfileAt = defaultProfile();
  const profileReader: ProfileReader = { profileAt: async () => profile };
  const allocations = new FakeAllocations();
  // The PostgreSQL ledger store is Task 2's stub: its isLocked asks the pool, not the open transaction, and
  // stalls a single-connection PGlite inside an approval. The invoice services only use the lock check, so a memory store stands in.
  const ledger = createMemoryLedgerStore();
  const deps: InvoiceDependencies = {
    tenancyRepository: context.tenancyRepository,
    documentRepository: context.documentRepository,
    invoices: context.invoiceRepository,
    codings: context.invoiceCodingRepository,
    headings: context.headingRepository,
    money: context.moneyRepository,
    ledger,
    transaction: context.transaction,
    purchases: context.purchasesRepository,
    profileReader,
  };

  return {
    mode,
    context,
    deps,
    businessId: business.businessId,
    ownerId: business.ownerId,
    yearId: business.yearId,
    bankAccountId: business.bankAccountId,
    headings: { fuel: fuel.id, rent: rent.id, phone: phone.id },
    allocations,
    setRegistered(registered) {
      profile = registered ? { ...defaultProfile(), code: "S2", gst: { registered: true, scheme: "invoice", frequency: "quarterly", customsApproved: false } } : defaultProfile();
    },
    async lock(from, to) {
      await ledger.lock(business.businessId, { from, to, kind: "month", reason: "Closed" }, business.ownerId);
    },
    async read(reading, fileName = "invoice.pdf") {
      const id = randomUUID();
      await context.documentRepository.create({
        id, businessId: business.businessId, uploaderId: business.ownerId, privateObjectKey: `private/${id}`, originalFileName: fileName,
        originalMimeType: "application/pdf", originalSizeBytes: 4, checksum: `checksum-${id}`, status: "needs_review", createdAt: "2026-01-01T00:00:00.000Z",
      });
      const result = await new FakeOcrProvider({ reading }).extract({ documentId: id, fileName, mimeType: "application/pdf", data: new Uint8Array([1]) });
      return createInvoiceFromOcr(business.businessId, id as DocumentId, result, deps);
    },
    async close() {
      await database?.close();
    },
  };
}
