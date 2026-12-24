import { randomUUID } from "node:crypto";

import { and, asc, desc, eq, isNotNull, isNull, ne, sql } from "drizzle-orm";

import type { Database } from "../../db/client";
import { groupedBy, readTogether } from "../../db/read-once";
import { databaseForOperation, transactionWithDatabase } from "../../db/transaction-scope";
import { invoiceCodings, invoices } from "../../db/schema";
import type { GstTreatment } from "../gst/contract";
import { copyCodingLine, type InvoiceCodingLine, type InvoiceCodingRepository } from "./invoice-coding-repository";
import { INVOICE_ERROR_CODES, InvoiceError } from "./invoice-service";

function preserveOrMap(error: unknown): never {
  if (error instanceof InvoiceError) throw error;
  throw new InvoiceError(INVOICE_ERROR_CODES.REPOSITORY_CONFLICT);
}

type CodingRow = { headingId: string; amount: string; gstTreatment: string | null; gstAmount: string | null; isAsset: boolean };

/** A stored row as a line; the GST fields are left off while they are null, as the memory store does. */
function lineOf(row: CodingRow): InvoiceCodingLine {
  return copyCodingLine({
    headingId: row.headingId,
    amount: row.amount,
    ...(row.gstTreatment === null ? {} : { gstTreatment: row.gstTreatment as GstTreatment }),
    ...(row.gstAmount === null ? {} : { gstAmount: row.gstAmount }),
    isAsset: row.isAsset,
  });
}

// Same characters as String.prototype.trim for the whitespace a typed name can carry.
const TRIMMED = " \t\n\r ";

export function createPostgresInvoiceCodingRepository(database: Database): InvoiceCodingRepository {
  return {
    async transaction<T>(operation: () => Promise<T>): Promise<T> {
      try {
        return await transactionWithDatabase(database, operation);
      } catch (error) {
        return preserveOrMap(error);
      }
    },

    async list(businessId, invoiceId) {
      const db = databaseForOperation(database);
      try {
        const all = await readTogether(database, `codings:${businessId}`, async () => groupedBy(
          await database.select({ invoiceId: invoiceCodings.invoiceId, headingId: invoiceCodings.headingId, amount: invoiceCodings.amount, gstTreatment: invoiceCodings.gstTreatment, gstAmount: invoiceCodings.gstAmount, isAsset: invoiceCodings.isAsset }).from(invoiceCodings)
            .where(eq(invoiceCodings.businessId, businessId)).orderBy(asc(invoiceCodings.sortOrder)),
          (row) => row.invoiceId,
        ));
        if (all) return (all.get(invoiceId) ?? []).map(lineOf);
        const rows = await db.select({ headingId: invoiceCodings.headingId, amount: invoiceCodings.amount, gstTreatment: invoiceCodings.gstTreatment, gstAmount: invoiceCodings.gstAmount, isAsset: invoiceCodings.isAsset }).from(invoiceCodings)
          .where(and(eq(invoiceCodings.businessId, businessId), eq(invoiceCodings.invoiceId, invoiceId)))
          .orderBy(asc(invoiceCodings.sortOrder));
        return rows.map(lineOf);
      } catch (error) {
        return preserveOrMap(error);
      }
    },

    async replace(businessId, invoiceId, lines, now) {
      try {
        // Its own transaction unless the caller already opened one, so a failed insert never leaves the lines deleted.
        return await transactionWithDatabase(database, async () => {
          const db = databaseForOperation(database);
          await db.delete(invoiceCodings).where(and(eq(invoiceCodings.businessId, businessId), eq(invoiceCodings.invoiceId, invoiceId)));
          if (lines.length === 0) return [];
          const at = new Date(now);
          const rows = await db.insert(invoiceCodings).values(lines.map((line, index) => ({
            id: randomUUID(),
            businessId,
            invoiceId,
            headingId: line.headingId,
            amount: line.amount,
            gstTreatment: line.gstTreatment ?? null,
            gstAmount: line.gstAmount ?? null,
            isAsset: line.isAsset ?? false,
            sortOrder: index,
            createdAt: at,
            updatedAt: at,
          }))).returning({ headingId: invoiceCodings.headingId, amount: invoiceCodings.amount, gstTreatment: invoiceCodings.gstTreatment, gstAmount: invoiceCodings.gstAmount, isAsset: invoiceCodings.isAsset, sortOrder: invoiceCodings.sortOrder });
          return rows.sort((left, right) => left.sortOrder - right.sortOrder).map(lineOf);
        });
      } catch (error) {
        return preserveOrMap(error);
      }
    },

    async findSupplierHeading(businessId, supplier, excludeInvoiceId) {
      const db = databaseForOperation(database);
      try {
        const byPerson = sql<boolean>`(${invoices.reviewState} = 'approved' and coalesce(${invoices.confidenceData}->>'approvedBy', '') <> 'reader')`;
        const bySupplier = await readTogether(database, `supplier headings:${businessId}`, async () => groupedBy(
          await database.select({ id: invoices.id, supplier: sql<string>`lower(btrim(${invoices.supplier}, ${TRIMMED}))`, headingId: sql<string>`min(${invoiceCodings.headingId})`, approvedByPerson: byPerson }).from(invoices)
            .innerJoin(invoiceCodings, and(eq(invoiceCodings.businessId, invoices.businessId), eq(invoiceCodings.invoiceId, invoices.id)))
            .where(and(eq(invoices.businessId, businessId), isNull(invoices.voidedAt), isNotNull(invoices.supplier)))
            .groupBy(invoices.id, invoices.updatedAt)
            .having(sql`count(*) = 1`)
            .orderBy(desc(byPerson), desc(invoices.updatedAt), desc(invoices.id)),
          (known) => known.supplier,
        ));
        if (bySupplier) {
          const found = (bySupplier.get(supplier) ?? []).find((known) => known.id !== excludeInvoiceId);
          return found ? { headingId: found.headingId, approvedByPerson: found.approvedByPerson } : null;
        }
        const [row] = await db.select({ headingId: sql<string>`min(${invoiceCodings.headingId})`, approvedByPerson: byPerson }).from(invoices)
          .innerJoin(invoiceCodings, and(eq(invoiceCodings.businessId, invoices.businessId), eq(invoiceCodings.invoiceId, invoices.id)))
          .where(and(
            eq(invoices.businessId, businessId),
            ne(invoices.id, excludeInvoiceId),
            isNull(invoices.voidedAt),
            sql`lower(btrim(${invoices.supplier}, ${TRIMMED})) = ${supplier}`,
          ))
          .groupBy(invoices.id, invoices.updatedAt)
          .having(sql`count(*) = 1`)
          .orderBy(desc(byPerson), desc(invoices.updatedAt), desc(invoices.id))
          .limit(1);
        return row ?? null;
      } catch (error) {
        return preserveOrMap(error);
      }
    },
  };
}
