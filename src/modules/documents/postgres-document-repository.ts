import { and, eq, inArray, isNull, notLike, sql, type SQL } from "drizzle-orm";

import type { Database } from "../../db/client";
import { databaseForOperation, transactionWithDatabase } from "../../db/transaction-scope";
import { documents } from "../../db/schema";
import {
  DOCUMENT_ERROR_CODES,
  DocumentError,
  REMOVED_KEY_PREFIX,
  type Document,
  type OtherDocumentType,
  type DocumentRepository,
} from "./document-service";
import type { BusinessId } from "../tenancy/types";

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

function constraintName(error: unknown): string {
  if (!isRecord(error)) return "";
  if (typeof error.constraint === "string") return error.constraint;
  if (typeof error.constraint_name === "string") return error.constraint_name;
  if (typeof error.detail === "string") return error.detail;
  const causeName = constraintName(error.cause);
  if (causeName) return causeName;
  return typeof error.message === "string" ? error.message : "";
}

function isDomainError(error: unknown): error is DocumentError {
  return error instanceof DocumentError;
}

function mapDatabaseError(error: unknown): DocumentError | null {
  if (isDomainError(error)) return error;
  const code = driverCode(error);
  if (!code) return null;
  const constraint = constraintName(error);
  if (code === "23505" && constraint === "documents_business_checksum_unique") {
    return new DocumentError(DOCUMENT_ERROR_CODES.DUPLICATE_CHECKSUM);
  }
  if (code === "23503" || code === "23505" || code === "23514" || code === "23523") {
    return new DocumentError(DOCUMENT_ERROR_CODES.STORAGE_FAILURE);
  }
  return new DocumentError(DOCUMENT_ERROR_CODES.STORAGE_FAILURE);
}

function preserveOrMap(error: unknown): never {
  if (error instanceof DocumentError) throw error;
  const mapped = mapDatabaseError(error);
  if (mapped) throw mapped;
  throw new DocumentError(DOCUMENT_ERROR_CODES.STORAGE_FAILURE);
}

function mapDocument(row: typeof documents.$inferSelect): Document {
  return {
    id: row.id,
    businessId: id<BusinessId>(row.businessId),
    uploaderId: id(row.uploaderId),
    privateObjectKey: row.privateObjectKey,
    originalFileName: row.originalFileName,
    originalMimeType: row.originalMimeType,
    originalSizeBytes: row.originalSizeBytes,
    checksum: row.checksum ?? "",
    status: row.status,
    createdAt: row.createdAt.toISOString(),
    // Only present on a stored paper that is not a purchase document, so other documents keep their shape.
    ...(row.documentType === null ? {} : { documentType: row.documentType as OtherDocumentType }),
    ...(row.documentYear === null ? {} : { documentYear: row.documentYear }),
  };
}

/** A paper the owner took away is not there, for any question or change. */
const here = notLike(documents.privateObjectKey, `${REMOVED_KEY_PREFIX}%`);

function createRepository(database: Database): DocumentRepository {
  const list = async (matching: SQL | undefined): Promise<Document[]> => {
    try {
      return (await databaseForOperation(database).select().from(documents).where(and(matching, here))).map(mapDocument);
    } catch (error) {
      return preserveOrMap(error);
    }
  };
  const repository: DocumentRepository = {
    async transaction<T>(operation: () => Promise<T>): Promise<T> {
      try {
        return await transactionWithDatabase(database, operation);
      } catch (error) {
        return preserveOrMap(error);
      }
    },

    async create(document) {
      const db = databaseForOperation(database);
      try {
        if (document.checksum) {
          const duplicate = await db.select({ id: documents.id }).from(documents).where(and(
            eq(documents.businessId, document.businessId),
            eq(documents.checksum, document.checksum),
          )).limit(1);
          if (duplicate.length > 0) throw new DocumentError(DOCUMENT_ERROR_CODES.DUPLICATE_CHECKSUM);
        }
        const [row] = await db.insert(documents).values({
          id: document.id,
          businessId: document.businessId,
          uploaderId: document.uploaderId,
          privateObjectKey: document.privateObjectKey,
          originalFileName: document.originalFileName,
          originalMimeType: document.originalMimeType,
          originalSizeBytes: document.originalSizeBytes,
          checksum: document.checksum || null,
          status: document.status,
          documentType: document.documentType ?? null,
          documentYear: document.documentYear ?? null,
          createdAt: new Date(document.createdAt),
          updatedAt: new Date(document.createdAt),
        }).returning();
        if (!row) throw new DocumentError(DOCUMENT_ERROR_CODES.STORAGE_FAILURE);
        return mapDocument(row);
      } catch (error) {
        return preserveOrMap(error);
      }
    },

    async findById(documentId) {
      const db = databaseForOperation(database);
      try {
        const [row] = await db.select().from(documents).where(and(eq(documents.id, documentId), here)).limit(1);
        return row ? mapDocument(row) : null;
      } catch (error) {
        return preserveOrMap(error);
      }
    },

    async findByChecksum(businessId, checksum) {
      const db = databaseForOperation(database);
      try {
        const [row] = await db.select().from(documents).where(and(
          eq(documents.businessId, businessId),
          eq(documents.checksum, checksum),
          here,
        )).limit(1);
        return row ? mapDocument(row) : null;
      } catch (error) {
        return preserveOrMap(error);
      }
    },

    async replaceFailedUpload(documentId, replacement) {
      const db = databaseForOperation(database);
      try {
        const [row] = await db.update(documents).set({
          privateObjectKey: replacement.privateObjectKey,
          originalFileName: replacement.originalFileName,
          originalMimeType: replacement.originalMimeType,
          originalSizeBytes: replacement.originalSizeBytes,
          status: "uploaded",
          updatedAt: new Date(),
        }).where(and(eq(documents.id, documentId), eq(documents.status, "failed"), here)).returning();
        return row ? mapDocument(row) : null;
      } catch (error) {
        return preserveOrMap(error);
      }
    },

    async getStatus(documentId) {
      const document = await repository.findById(documentId);
      return document?.status ?? null;
    },

    async setStatus(documentId, status) {
      const db = databaseForOperation(database);
      try {
        const [row] = await db.update(documents).set({ status, updatedAt: new Date() }).where(and(eq(documents.id, documentId), here)).returning();
        return row ? mapDocument(row) : null;
      } catch (error) {
        return preserveOrMap(error);
      }
    },

    async setStatusIf(documentId, from, to) {
      const db = databaseForOperation(database);
      try {
        const [row] = await db.update(documents).set({ status: to, updatedAt: new Date() })
          .where(and(eq(documents.id, documentId), eq(documents.status, from), here)).returning();
        return row ? mapDocument(row) : null;
      } catch (error) {
        return preserveOrMap(error);
      }
    },

    async remove(documentId) {
      try {
        const rows = await databaseForOperation(database).update(documents)
          .set({ privateObjectKey: sql`${REMOVED_KEY_PREFIX} || ${documents.privateObjectKey}`, checksum: null, updatedAt: new Date() })
          .where(and(eq(documents.id, documentId), here)).returning({ id: documents.id });
        return rows.length > 0;
      } catch (error) {
        return preserveOrMap(error);
      }
    },

    async setDocumentType(documentId, type, year) {
      const db = databaseForOperation(database);
      try {
        const [row] = await db.update(documents).set({ documentType: type, documentYear: year, status: "uploaded", updatedAt: new Date() })
          .where(and(eq(documents.id, documentId), isNull(documents.documentType), here)).returning();
        return row ? mapDocument(row) : null;
      } catch (error) {
        return preserveOrMap(error);
      }
    },

    async clearDocumentType(documentId, type) {
      try {
        const [row] = await databaseForOperation(database).update(documents).set({ documentType: null, documentYear: null, status: "uploaded", updatedAt: new Date() })
          .where(and(eq(documents.id, documentId), eq(documents.documentType, type), here)).returning();
        return row ? mapDocument(row) : null;
      } catch (error) {
        return preserveOrMap(error);
      }
    },

    listByBusinessId: (businessId) => list(eq(documents.businessId, businessId)),

    listByIds: async (businessId, documentIds) =>
      documentIds.length === 0 ? [] : list(and(eq(documents.businessId, businessId), inArray(documents.id, [...documentIds]))),

    listByChecksums: async (businessId, checksums) =>
      checksums.length === 0 ? [] : list(and(eq(documents.businessId, businessId), inArray(documents.checksum, [...checksums]))),
  };
  return repository;
}

export function createPostgresDocumentRepository(database: Database): DocumentRepository {
  return createRepository(database);
}
