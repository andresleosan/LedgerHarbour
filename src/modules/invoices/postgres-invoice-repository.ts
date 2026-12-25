import { isApplicationError } from "../accounting/application-error";
import { and, eq, inArray, or, type SQL } from "drizzle-orm";

import type { Database } from "../../db/client";
import { databaseForOperation, transactionWithDatabase } from "../../db/transaction-scope";
import { categories, currencies, invoices } from "../../db/schema";
import { standardCurrencySeeds } from "../../db/seed/default-categories";
import {
  INVOICE_ERROR_CODES,
  InvoiceError,
  READER_CURRENCIES,
  type BeforeApproval,
  type Invoice,
  type InvoiceKind,
  type InvoiceRepository,
  type PaymentStatus,
} from "./invoice-service";
import type { InvoiceDraft } from "./invoice-parser";
import type { BusinessId } from "../tenancy/types";
import type { DocumentId, InvoiceId } from "./ocr-provider";
import { OCR_FIELD_NAMES, type OcrConfidenceData } from "./ocr-provider";
import { crossCheckSchema, invoiceReadingSchema, type CrossCheck, type InvoicePaper, type InvoiceWarning } from "../worker/contract";

function id<T extends string>(value: string): T {
  return value as T;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function driverCode(error: unknown): string | null {
  if (!isRecord(error)) return null;
  if (typeof error.code === "string") return error.code;
  return driverCode(error.cause);
}

function isDomainError(error: unknown): error is InvoiceError {
  return error instanceof InvoiceError;
}

function mapDatabaseError(error: unknown): InvoiceError | null {
  if (isDomainError(error)) return error;
  const code = driverCode(error);
  if (!code) return null;
  if (code === "23503" || code === "23505" || code === "23514" || code === "23523") {
    return new InvoiceError(INVOICE_ERROR_CODES.REPOSITORY_CONFLICT);
  }
  return new InvoiceError(INVOICE_ERROR_CODES.REPOSITORY_CONFLICT);
}

function preserveOrMap(error: unknown): never {
  if (error instanceof InvoiceError || isApplicationError(error)) throw error;
  const mapped = mapDatabaseError(error);
  if (mapped) throw mapped;
  throw new InvoiceError(INVOICE_ERROR_CODES.REPOSITORY_CONFLICT);
}

function confidenceData(value: unknown): OcrConfidenceData {
  if (!isRecord(value)) throw new InvoiceError(INVOICE_ERROR_CODES.REPOSITORY_CONFLICT);
  const result: OcrConfidenceData = {
    supplier: 0,
    invoiceNumber: 0,
    invoiceDate: 0,
    dueDate: 0,
    subtotal: 0,
    taxAmount: 0,
    total: 0,
    currencyReference: 0,
    expenseCategoryReference: 0,
    notes: 0,
  };
  for (const field of OCR_FIELD_NAMES) {
    const fieldValue = value[field];
    if (typeof fieldValue !== "number" || !Number.isFinite(fieldValue) || fieldValue < 0 || fieldValue > 1) {
      throw new InvoiceError(INVOICE_ERROR_CODES.REPOSITORY_CONFLICT);
    }
    result[field] = fieldValue;
  }
  return result;
}

/**
 * LH-082: the local reader's warnings ride in the confidence_data JSON under their own key, so they need no column; a
 * value that is not a list of warnings reads as none.
 */
function readerWarnings(value: unknown): InvoiceWarning[] {
  if (!isRecord(value)) return [];
  const parsed = invoiceReadingSchema.shape.warnings.safeParse(value.readerWarnings);
  return parsed.success ? parsed.data : [];
}

/** LH-082: what the reader saw the paper to be rides there too; anything else reads as not said. */
function readerPaper(value: unknown): InvoicePaper | undefined {
  return isRecord(value) ? invoiceReadingSchema.shape.paper.safeParse(value.readerPaper).data : undefined;
}

/** What the readers did not agree on, there too; a damaged one reads as none. */
function readerCrossCheck(value: unknown): CrossCheck | undefined {
  return isRecord(value) ? crossCheckSchema.safeParse(value.readerCrossCheck).data : undefined;
}

/** How it had been paid before it was taken back to correct, there too. */
function correctedFrom(value: unknown): Pick<Invoice, "correctedFrom"> {
  const kept = isRecord(value) ? value.correctedFrom : undefined;
  if (!isRecord(kept) || (kept.paymentStatus !== "paid" && kept.paymentStatus !== "unpaid" && kept.paymentStatus !== "paid_privately")) return {};
  const text = (field: unknown) => (typeof field === "string" ? field : null);
  return { correctedFrom: { paymentStatus: kept.paymentStatus, paidAccountId: text(kept.paidAccountId), paidOn: text(kept.paidOn), amountDebited: text(kept.amountDebited) } };
}

/** How it stood before its approval, there too, for «Deshacer»; one that cannot be read whole reads as none, and nothing is undone from it. */
function beforeApproval(value: unknown): Pick<Invoice, "beforeApproval"> {
  const kept = isRecord(value) ? value.beforeApproval : undefined;
  if (!isRecord(kept) || !Array.isArray(kept.coding) || (kept.reviewState !== "draft" && kept.reviewState !== "needs_review")) return {};
  try {
    return { beforeApproval: { ...kept, confidenceData: confidenceData(kept.confidenceData) } as BeforeApproval };
  } catch {
    return {};
  }
}

function readerCurrency(value: unknown): Pick<Invoice, "readerCurrency"> {
  const known = isRecord(value) ? READER_CURRENCIES.find((currency) => currency === value.readerCurrency) : undefined;
  return known ? { readerCurrency: known } : {};
}

function dateValue(value: string | null): string | null {
  return value;
}

async function currencyIdFor(database: Database, businessId: string, reference: string | null): Promise<string | null> {
  if (reference === null) return null;
  const find = () => database.select({ id: currencies.id }).from(currencies).where(and(
    eq(currencies.businessId, businessId),
    or(eq(currencies.id, reference), eq(currencies.isoCode, reference)),
  )).limit(1);
  let [row] = await find();
  // Standard currencies are otherwise only seeded when someone opens the currency settings, so a fresh
  // business would refuse its first read invoice. Same deterministic id as that lazy seeding.
  const seed = row ? undefined : standardCurrencySeeds.find((item) => item.isoCode === reference);
  if (seed) {
    await database.insert(currencies).values({ ...seed, id: `currency-${businessId}-${seed.isoCode}`, businessId, isActive: true }).onConflictDoNothing();
    [row] = await find();
  }
  if (!row) throw new InvoiceError(INVOICE_ERROR_CODES.REPOSITORY_CONFLICT);
  return row.id;
}

async function categoryIdFor(database: Database, businessId: string, reference: string | null): Promise<string | null> {
  if (reference === null) return null;
  const [row] = await database.select({ id: categories.id }).from(categories).where(and(
    eq(categories.businessId, businessId),
    eq(categories.id, reference),
  )).limit(1);
  if (!row) throw new InvoiceError(INVOICE_ERROR_CODES.REPOSITORY_CONFLICT);
  return row.id;
}

async function referenceFor(database: Database, businessId: string, currencyId: string | null): Promise<string | null> {
  if (currencyId === null) return null;
  const [row] = await database.select({ id: currencies.id, isoCode: currencies.isoCode }).from(currencies).where(and(
    eq(currencies.businessId, businessId),
    eq(currencies.id, currencyId),
  )).limit(1);
  if (!row) throw new InvoiceError(INVOICE_ERROR_CODES.REPOSITORY_CONFLICT);
  return row.isoCode ?? row.id;
}

async function categoryReferenceFor(database: Database, businessId: string, categoryId: string | null): Promise<string | null> {
  if (categoryId === null) return null;
  const [row] = await database.select({ id: categories.id }).from(categories).where(and(
    eq(categories.businessId, businessId),
    eq(categories.id, categoryId),
  )).limit(1);
  if (!row) throw new InvoiceError(INVOICE_ERROR_CODES.REPOSITORY_CONFLICT);
  return row.id;
}

type InvoiceRow = typeof invoices.$inferSelect;
/** What the row's currency and category are called outside the database; a reference that is gone refuses the row. */
interface References { currency: string | null; category: string | null }

const mapInvoice = async (database: Database, row: InvoiceRow): Promise<Invoice> => invoiceOf(row, {
  currency: await referenceFor(database, row.businessId, row.currencyId),
  category: await categoryReferenceFor(database, row.businessId, row.categoryId),
});

/** Many rows of one business: its currencies and categories are asked for once, not once per invoice. */
async function mapInvoices(database: Database, businessId: string, rows: readonly InvoiceRow[]): Promise<Invoice[]> {
  const coins = rows.some((row) => row.currencyId !== null)
    ? await database.select({ id: currencies.id, isoCode: currencies.isoCode }).from(currencies).where(eq(currencies.businessId, businessId)) : [];
  const kinds = rows.some((row) => row.categoryId !== null)
    ? await database.select({ id: categories.id }).from(categories).where(eq(categories.businessId, businessId)) : [];
  const coin = new Map(coins.map((entry) => [entry.id, entry.isoCode ?? entry.id]));
  const kind = new Set(kinds.map((entry) => entry.id));
  return rows.map((row) => {
    const currency = row.currencyId === null ? null : coin.get(row.currencyId);
    if (currency === undefined || (row.categoryId !== null && !kind.has(row.categoryId))) throw new InvoiceError(INVOICE_ERROR_CODES.REPOSITORY_CONFLICT);
    return invoiceOf(row, { currency, category: row.categoryId });
  });
}

function invoiceOf(row: InvoiceRow, references: References): Invoice {
  return {
    id: id<InvoiceId>(row.id),
    businessId: id<BusinessId>(row.businessId),
    documentId: id<DocumentId>(row.documentId),
    supplier: row.supplier,
    invoiceNumber: row.invoiceNumber,
    invoiceDate: dateValue(row.invoiceDate),
    dueDate: dateValue(row.dueDate),
    subtotal: row.subtotal,
    taxAmount: row.taxAmount,
    total: row.total,
    currencyReference: references.currency,
    expenseCategoryReference: references.category,
    notes: row.notes,
    confidenceData: confidenceData(row.confidenceData),
    ...(readerWarnings(row.confidenceData).length > 0 ? { readerWarnings: readerWarnings(row.confidenceData) } : {}),
    ...(readerPaper(row.confidenceData) ? { readerPaper: readerPaper(row.confidenceData) } : {}),
    ...(readerCrossCheck(row.confidenceData) ? { readerCrossCheck: readerCrossCheck(row.confidenceData) } : {}),
    ...(isRecord(row.confidenceData) && row.confidenceData.readerUnproven === true ? { readerUnproven: true as const } : {}),
    ...readerCurrency(row.confidenceData),
    ...(isRecord(row.confidenceData) && typeof row.confidenceData.readerHeadingId === "string" ? { readerHeadingId: row.confidenceData.readerHeadingId } : {}),
    // LH-082 (AUT-4): the reader's automatic approval rides in the same JSON, so it needs no column either.
    ...(isRecord(row.confidenceData) && row.confidenceData.approvedBy === "reader" ? { approvedBy: "reader" as const } : {}),
    ...beforeApproval(row.confidenceData),
    ...correctedFrom(row.confidenceData),
    ...(isRecord(row.confidenceData) && typeof row.confidenceData.leftLine === "string" ? { leftLine: row.confidenceData.leftLine } : {}),
    reviewState: row.reviewState,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
    kind: row.kind as InvoiceKind,
    paymentStatus: row.paymentStatus as PaymentStatus | null,
    paidAccountId: row.paidAccountId,
    paidOn: row.paidOn,
    amountDebited: row.amountDebited,
    voidedAt: row.voidedAt?.toISOString() ?? null,
    // Set by the purchases workstream; left off while empty so older invoices keep their shape.
    ...(row.contactId === null ? {} : { contactId: row.contactId }),
    ...(row.supplierGstNumber === null ? {} : { supplierGstNumber: row.supplierGstNumber }),
  };
}

async function valuesFor(database: Database, invoice: Invoice) {
  return {
    id: invoice.id,
    businessId: invoice.businessId,
    documentId: invoice.documentId,
    supplier: invoice.supplier,
    invoiceNumber: invoice.invoiceNumber,
    invoiceDate: invoice.invoiceDate,
    dueDate: invoice.dueDate,
    subtotal: invoice.subtotal,
    taxAmount: invoice.taxAmount,
    total: invoice.total,
    currencyId: await currencyIdFor(database, invoice.businessId, invoice.currencyReference),
    categoryId: await categoryIdFor(database, invoice.businessId, invoice.expenseCategoryReference),
    confidenceData: {
      ...invoice.confidenceData,
      ...(invoice.readerWarnings?.length ? { readerWarnings: invoice.readerWarnings } : {}),
      ...(invoice.readerPaper ? { readerPaper: invoice.readerPaper } : {}),
      ...(invoice.readerCrossCheck ? { readerCrossCheck: invoice.readerCrossCheck } : {}),
      ...(invoice.readerUnproven ? { readerUnproven: true } : {}),
      ...(invoice.readerCurrency ? { readerCurrency: invoice.readerCurrency } : {}),
      ...(invoice.readerHeadingId ? { readerHeadingId: invoice.readerHeadingId } : {}),
      ...(invoice.approvedBy === "reader" ? { approvedBy: "reader" } : {}),
      ...(invoice.beforeApproval ? { beforeApproval: invoice.beforeApproval } : {}),
      ...(invoice.correctedFrom ? { correctedFrom: invoice.correctedFrom } : {}),
      ...(invoice.leftLine ? { leftLine: invoice.leftLine } : {}),
    },
    notes: invoice.notes,
    reviewState: invoice.reviewState,
    createdAt: new Date(invoice.createdAt),
    updatedAt: new Date(invoice.updatedAt),
    // Left undefined, the column keeps its default on insert and its value on update.
    kind: invoice.kind,
    paymentStatus: invoice.paymentStatus,
    paidAccountId: invoice.paidAccountId,
    paidOn: invoice.paidOn,
    amountDebited: invoice.amountDebited,
    voidedAt: invoice.voidedAt === undefined ? undefined : invoice.voidedAt === null ? null : new Date(invoice.voidedAt),
    contactId: invoice.contactId,
    supplierGstNumber: invoice.supplierGstNumber,
  };
}

function createRepository(database: Database): InvoiceRepository {
  const list = async (businessId: BusinessId, matching?: SQL): Promise<Invoice[]> => {
    const db = databaseForOperation(database);
    try {
      return await mapInvoices(db, businessId, await db.select().from(invoices).where(and(eq(invoices.businessId, businessId), matching)));
    } catch (error) {
      return preserveOrMap(error);
    }
  };
  const repository: InvoiceRepository = {
    async transaction<T>(operation: () => Promise<T>): Promise<T> {
      try {
        return await transactionWithDatabase(database, operation);
      } catch (error) {
        return preserveOrMap(error);
      }
    },

    async create(invoice) {
      const db = databaseForOperation(database);
      try {
        const [row] = await db.insert(invoices).values(await valuesFor(db, invoice)).returning();
        if (!row) throw new InvoiceError(INVOICE_ERROR_CODES.REPOSITORY_CONFLICT);
        return mapInvoice(db, row);
      } catch (error) {
        return preserveOrMap(error);
      }
    },

    async findById(invoiceId) {
      const db = databaseForOperation(database);
      try {
        const [row] = await db.select().from(invoices).where(eq(invoices.id, invoiceId)).limit(1);
        return row ? mapInvoice(db, row) : null;
      } catch (error) {
        return preserveOrMap(error);
      }
    },

    async findByDocumentId(documentId) {
      const db = databaseForOperation(database);
      try {
        const [row] = await db.select().from(invoices).where(eq(invoices.documentId, documentId)).limit(1);
        return row ? mapInvoice(db, row) : null;
      } catch (error) {
        return preserveOrMap(error);
      }
    },

    async hasCurrencyReference(businessId, reference) {
      const db = databaseForOperation(database);
      try {
        const rows = await db.select({ id: invoices.id }).from(invoices)
          .innerJoin(currencies, eq(invoices.currencyId, currencies.id))
          .where(and(
            eq(invoices.businessId, businessId),
            or(eq(currencies.id, reference), eq(currencies.isoCode, reference)),
          )).limit(1);
        return rows.length > 0;
      } catch (error) {
        return preserveOrMap(error);
      }
    },

    async keepsCurrency(businessId, reference) {
      if (standardCurrencySeeds.some((seed) => seed.isoCode === reference)) return true;
      try {
        const [row] = await databaseForOperation(database).select({ id: currencies.id }).from(currencies)
          .where(and(eq(currencies.businessId, businessId), or(eq(currencies.id, reference), eq(currencies.isoCode, reference)))).limit(1);
        return row !== undefined;
      } catch (error) {
        return preserveOrMap(error);
      }
    },

    async update(invoice) {
      const db = databaseForOperation(database);
      try {
        const [row] = await db.update(invoices).set(await valuesFor(db, invoice)).where(eq(invoices.id, invoice.id)).returning();
        if (!row) throw new InvoiceError(INVOICE_ERROR_CODES.REPOSITORY_CONFLICT);
        return mapInvoice(db, row);
      } catch (error) {
        return preserveOrMap(error);
      }
    },

    async updateIfUnchanged(invoice, expectedReviewState: InvoiceDraft["reviewState"], expectedUpdatedAt) {
      const db = databaseForOperation(database);
      try {
        const [row] = await db.update(invoices).set(await valuesFor(db, invoice)).where(and(
          eq(invoices.id, invoice.id),
          eq(invoices.reviewState, expectedReviewState),
          eq(invoices.updatedAt, new Date(expectedUpdatedAt)),
        )).returning();
        if (!row) throw new InvoiceError(INVOICE_ERROR_CODES.REPOSITORY_CONFLICT);
        return mapInvoice(db, row);
      } catch (error) {
        return preserveOrMap(error);
      }
    },

    listByBusinessId: (businessId) => list(businessId),

    listByDocumentIds: async (businessId, documentIds) => (documentIds.length === 0 ? [] : list(businessId, inArray(invoices.documentId, [...documentIds]))),
  };
  return repository;
}

export function createPostgresInvoiceRepository(database: Database): InvoiceRepository {
  return createRepository(database);
}
