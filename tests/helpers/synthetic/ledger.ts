import { randomUUID } from "node:crypto";

import type { Database } from "../../../src/db/client";
import { createTestDatabase } from "../../../src/db/test-database";
import { importHeadings, listHeadings, type AccountHeading } from "../../../src/modules/accounting/heading-service";
import type { MoneyDependencies } from "../../../src/modules/accounting/money-service";
import type { InvoiceDependencies } from "../../../src/modules/invoices/invoice-service";
import type { InvoiceId } from "../../../src/modules/invoices/ocr-provider";
import { ledgerDepsFrom, type LedgerDeps } from "../../../src/modules/ledger/ledger-deps";
import { handleLedgerEvent } from "../../../src/modules/ledger/ledger-posting";
import { mapHeading } from "../../../src/modules/ledger/chart-service";
import { createPersistenceContext, type PersistenceContext } from "../../../src/modules/persistence/repository-factory";
import { defaultProfile, type ProfileAt, type ProfileReader } from "../../../src/modules/profile/contract";
import { overrideEventHandlers } from "../../../src/modules/registry/contract";
import type { BusinessId, UserId } from "../../../src/modules/tenancy/types";
import type { AuthIdentity } from "../../../src/modules/auth/auth-provider";
import type { MembershipRole } from "../../../src/modules/permissions/roles";
import { syntheticBusiness, type SyntheticKind } from "../synthetic-books";

export type LedgerMode = "memory" | "postgres";
type TestDb = Awaited<ReturnType<typeof createTestDatabase>>;

const shared: { database: Promise<TestDb> | null } = { database: null };
/** One in-process PostgreSQL per test file: creating it runs every migration. */
export function sharedTestDatabase(): Promise<TestDb> {
  return (shared.database ??= createTestDatabase());
}
export async function closeSharedTestDatabase(): Promise<void> {
  if (shared.database) await (await shared.database).close();
  shared.database = null;
}

const HEADINGS = [
  { position: 1, templateValue: "Fuel", valueType: "text" as const, group: "expenses" as const, order: 1, blockedReason: null },
  { position: 2, templateValue: "Sales", valueType: "text" as const, group: "income" as const, order: 2, blockedReason: null },
  { position: 3, templateValue: "Bank fees", valueType: "text" as const, group: "expenses" as const, order: 3, blockedReason: null },
  { position: 4, templateValue: "Cleaning", valueType: "text" as const, group: "expenses" as const, order: 4, blockedReason: null },
];
const CONFIDENCE = JSON.stringify(Object.fromEntries(["supplier", "invoiceNumber", "invoiceDate", "dueDate", "subtotal", "taxAmount", "total", "currencyReference", "expenseCategoryReference", "notes"].map((field) => [field, 1])));
const AT = "2026-01-01T00:00:00.000Z";

export function registeredProfile(): ProfileReader {
  const registered: ProfileAt = { ...defaultProfile(), code: "S2", gst: { registered: true, scheme: "invoice", frequency: "quarterly", customsApproved: false } };
  return { profileAt: async () => registered };
}

export interface LedgerHarness {
  mode: LedgerMode;
  context: PersistenceContext;
  deps: LedgerDeps;
  today: { value: string };
  businessId: BusinessId;
  ownerId: UserId;
  yearId: string;
  bankAccountId: string;
  cashAccountId: string;
  /** Template headings by name: Fuel, Sales, Bank fees, Cleaning. Fuel, Sales and Bank fees are mapped; Cleaning is not. */
  headings: Record<"fuel" | "sales" | "bankFees" | "cleaning", AccountHeading>;
  invoiceDeps: InvoiceDependencies;
  moneyDeps: MoneyDependencies;
  /** An invoice ready to approve, coded to the given headings (pounds as text). */
  addInvoice(options: { id?: string; date?: string; total?: string; tax?: string | null; lines?: Array<[AccountHeading, string]>; kind?: "invoice" | "credit_note" }): Promise<InvoiceId>;
  /** A person with the role in this business (or none, when `role` is null), as an identity the routes can sign in. */
  addPerson(role: MembershipRole | null): Promise<{ identity: AuthIdentity; userId: UserId }>;
  domainEventFailures(): Promise<number>;
  rows<T>(sqlText: string): Promise<T[]>;
  close(): Promise<void>;
}

/**
 * A synthetic sole-trader business (S1) in the given persistence mode, with the ledger handler installed as the
 * only event handler, so the real services drive the ledger exactly as the registry would.
 */
export async function ledgerHarness(mode: LedgerMode, kind: SyntheticKind = "S1"): Promise<LedgerHarness> {
  const database = mode === "postgres" ? await sharedTestDatabase() : null;
  const context = mode === "postgres" ? createPersistenceContext({ mode: "postgres", database: database!.db as unknown as Database }) : createPersistenceContext({ mode: "memory" });
  const books = await syntheticBusiness(kind, context);
  const today = { value: "2026-12-06" };
  const deps = ledgerDepsFrom(context, () => today.value);
  overrideEventHandlers([async (event) => handleLedgerEvent(deps, event)]);

  const headingDeps = { tenancyRepository: context.tenancyRepository, headings: context.headingRepository };
  await importHeadings(books.businessId, HEADINGS, books.ownerId, headingDeps);
  const listed = await listHeadings(books.businessId, books.ownerId, headingDeps);
  const byName = (name: string) => listed.find((heading) => heading.templateValue === name)!;
  const headings = { fuel: byName("Fuel"), sales: byName("Sales"), bankFees: byName("Bank fees"), cleaning: byName("Cleaning") };
  await mapHeading(books.businessId, headings.fuel.id, "expense.motor_fuel", books.ownerId, deps);
  await mapHeading(books.businessId, headings.sales.id, "income.sales", books.ownerId, deps);
  await mapHeading(books.businessId, headings.bankFees.id, "expense.bank_charges", books.ownerId, deps);

  const currencyId = `gbp-${randomUUID().slice(0, 8)}`;
  if (database) {
    await database.execute(`INSERT INTO currencies (id, business_id, name, iso_code, symbol, decimal_count, is_standard, is_active) VALUES ('${currencyId}', '${books.businessId}', 'Pound', 'GBP', 'GBP', 2, true, true);`);
  }

  const invoiceDeps: InvoiceDependencies = {
    tenancyRepository: context.tenancyRepository,
    documentRepository: context.documentRepository,
    invoices: context.invoiceRepository,
    codings: context.invoiceCodingRepository,
    headings: context.headingRepository,
    money: context.moneyRepository,
    ledger: context.ledgerStore,
    transaction: context.transaction,
  };
  const moneyDeps: MoneyDependencies = {
    tenancyRepository: context.tenancyRepository,
    money: context.moneyRepository,
    headings: context.headingRepository,
    templates: context.templateRepository,
    ledger: context.ledgerStore,
  };

  async function addInvoice(options: Parameters<LedgerHarness["addInvoice"]>[0]): Promise<InvoiceId> {
    const id = options.id ?? `invoice-${randomUUID().slice(0, 8)}`;
    const lines = options.lines ?? [[headings.fuel, options.total ?? "105.00"]];
    const total = options.total ?? lines.reduce((sum, [, amount]) => sum + Math.round(Number(amount) * 100), 0) / 100;
    const totalText = typeof total === "number" ? total.toFixed(2) : total;
    const date = options.date ?? "2026-02-10";
    const tax = options.tax === undefined ? null : options.tax;
    if (database) {
      await database.execute(`
        INSERT INTO documents (id, business_id, uploader_id, private_object_key, original_file_name, original_mime_type, original_size_bytes, status)
        VALUES ('document-${id}', '${books.businessId}', '${books.ownerId}', 'key-${id}', 'invoice.pdf', 'application/pdf', 10, 'needs_review');
        INSERT INTO invoices (id, business_id, document_id, supplier, invoice_number, invoice_date, total, tax_amount, currency_id, confidence_data, review_state, kind)
        VALUES ('${id}', '${books.businessId}', 'document-${id}', 'Acme Ltd', 'INV-${id}', '${date}', ${totalText}, ${tax === null ? "NULL" : tax}, '${currencyId}', '${CONFIDENCE}', 'needs_review', '${options.kind ?? "invoice"}');
      `);
    } else {
      await context.documentRepository.create({ id: `document-${id}`, businessId: books.businessId, uploaderId: books.ownerId, privateObjectKey: `key-${id}`, originalFileName: "invoice.pdf", originalMimeType: "application/pdf", originalSizeBytes: 10, checksum: `sum-${id}`, status: "needs_review", createdAt: AT });
      await context.invoiceRepository.create({
        id: id as InvoiceId,
        businessId: books.businessId,
        documentId: `document-${id}` as never,
        supplier: "Acme Ltd",
        invoiceNumber: `INV-${id}`,
        invoiceDate: date,
        dueDate: null,
        subtotal: null,
        taxAmount: tax,
        total: totalText,
        currencyReference: "GBP",
        expenseCategoryReference: null,
        notes: null,
        confidenceData: JSON.parse(CONFIDENCE),
        reviewState: "needs_review",
        kind: options.kind ?? "invoice",
        createdAt: AT,
        updatedAt: AT,
      });
    }
    await context.invoiceCodingRepository.replace(books.businessId, id as InvoiceId, lines.map(([heading, amount]) => ({ headingId: heading.id, amount })), AT);
    return id as InvoiceId;
  }

  return {
    mode,
    context,
    deps,
    today,
    ...books,
    headings,
    invoiceDeps,
    moneyDeps,
    addInvoice,
    async addPerson(role) {
      const suffix = randomUUID().slice(0, 8);
      const identity: AuthIdentity = { provider: "firebase", providerUserId: `person-${suffix}`, email: `person-${suffix}@example.test`, displayName: `Person ${suffix}`, emailVerified: true };
      const userId = await context.tenancyRepository.upsertUser(identity);
      if (role) await context.tenancyRepository.createMembership({ membershipId: `membership-${suffix}`, userId, businessId: books.businessId, role, isActive: true, status: "active" });
      return { identity, userId };
    },
    async domainEventFailures() {
      return (await context.tenancyRepository.listAuditEvents(books.businessId)).filter((event) => event.type === "domain_event_failed").length;
    },
    async rows<T>(sqlText: string) {
      if (!database) throw new Error("rows() needs PostgreSQL mode");
      return (await database.execute(sqlText) as unknown as Array<{ rows: T[] }>)[0].rows;
    },
    async close() {
      overrideEventHandlers(null);
      await context.close();
    },
  };
}
