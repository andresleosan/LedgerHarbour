import { randomUUID } from "node:crypto";

import {
  defaultOnboardingRepository,
  resolveOnboardingActor,
  type OnboardingActor,
  type OnboardingRepository,
} from "../tenancy/business-service";
import { BusinessLifecycleError, LIFECYCLE_ERROR_CODES, requireBusinessOperational } from "../tenancy/business-lifecycle-service";
import { AUTHORIZATION_ERROR_CODES, AuthorizationError } from "../permissions/authorize";
import { createTenantContext } from "../tenancy/tenant-context";
import type { BusinessId, UserId } from "../tenancy/types";
import { createStorageAdapter } from "./storage-factory";
import type { StorageAdapter } from "./storage-adapter";
import type { ValidatedUpload } from "./file-validation";
import type { JobRepository } from "../jobs/job-service";
import type { DocumentId } from "../invoices/ocr-provider";
import type { RateLimiter } from "../security/rate-limit";

export const DOCUMENT_ERROR_CODES = {
  INACTIVE_BUSINESS: "INACTIVE_BUSINESS",
  BUSINESS_NOT_FOUND: "BUSINESS_NOT_FOUND",
  BUSINESS_ACCESS_DENIED: "BUSINESS_ACCESS_DENIED",
  DOCUMENT_NOT_FOUND: "DOCUMENT_NOT_FOUND",
  DUPLICATE_CHECKSUM: "DOCUMENT_DUPLICATE_CHECKSUM",
  STORAGE_FAILURE: "DOCUMENT_STORAGE_FAILURE",
  /** Its invoice was approved, or it is being read: what it is cannot change now. */
  IN_USE: "DOCUMENT_IN_USE",
} as const;

export type DocumentErrorCode = (typeof DOCUMENT_ERROR_CODES)[keyof typeof DOCUMENT_ERROR_CODES];

const publicMessages: Record<DocumentErrorCode, string> = {
  INACTIVE_BUSINESS: "This business is inactive.",
  BUSINESS_NOT_FOUND: "Business not found.",
  BUSINESS_ACCESS_DENIED: "Business access denied.",
  DOCUMENT_NOT_FOUND: "Document not found.",
  DOCUMENT_DUPLICATE_CHECKSUM: "This document has already been uploaded.",
  DOCUMENT_STORAGE_FAILURE: "The document could not be stored.",
  DOCUMENT_IN_USE: "This document is already in use and cannot be changed.",
};

export class DocumentError extends Error {
  readonly name = "DocumentError";

  constructor(readonly code: DocumentErrorCode) {
    super(publicMessages[code]);
  }
}

/**
 * In development every route bundle has its own copy of this module while the in-memory
 * repository is shared through globalThis, so its errors can fail `instanceof DocumentError`.
 */
export function asDocumentError(error: unknown): DocumentError | null {
  if (error instanceof DocumentError) return error;
  const candidate = error as { name?: unknown; code?: unknown } | null;
  if (candidate?.name === "DocumentError" && typeof candidate.code === "string" && Object.hasOwn(publicMessages, candidate.code)) {
    return new DocumentError(candidate.code as DocumentErrorCode);
  }
  return null;
}

/** A stored paper that is not a purchase invoice (EVI-5). It is kept with a type and a year and never read. */
export const OTHER_DOCUMENT_TYPES = ["loan", "asset_purchase", "licence", "payroll", "prior_accounts", "other", "bank_statement"] as const;
export type OtherDocumentType = (typeof OTHER_DOCUMENT_TYPES)[number];

export interface Document {
  id: string;
  businessId: BusinessId;
  uploaderId: UserId;
  privateObjectKey: string;
  originalFileName: string;
  originalMimeType: string;
  originalSizeBytes: number;
  checksum: string;
  status: "uploaded" | "processing" | "needs_review" | "approved" | "failed";
  createdAt: string;
  /** Absent on a purchase document. */
  documentType?: OtherDocumentType;
  documentYear?: number;
}

export interface SafeDocumentDto extends Omit<Document, "privateObjectKey"> {}

export interface CreateDocumentInput {
  businessId: BusinessId;
  upload: ValidatedUpload;
  /** Marks the upload as another kind of paper (loan agreement, licence…) that is stored and not read. */
  other?: { type: OtherDocumentType; year: number };
}

export type ReplacementUpload = Pick<Document, "privateObjectKey" | "originalFileName" | "originalMimeType" | "originalSizeBytes">;

/**
 * What the owner took away («Borrar este papel») is kept ten years like every document (CTL-4), but it is nobody's any more:
 * its key gets this mark, so no road leads to the file, and its fingerprint goes, so the same file can be uploaded again.
 * Only the repositories know of it: whatever they are asked for, a paper taken away is not there.
 */
export const REMOVED_KEY_PREFIX = "removed/";

export interface DocumentRepository {
  transaction<T>(operation: () => Promise<T>): Promise<T>;
  create(document: Document): Promise<Document>;
  findByChecksum?(businessId: BusinessId, checksum: string): Promise<Document | null>;
  /** Points a failed document at a new upload and resets it to "uploaded"; null when it is no longer failed. */
  replaceFailedUpload?(documentId: string, replacement: ReplacementUpload): Promise<Document | null>;
  findById(documentId: string): Promise<Document | null>;
  getStatus(documentId: string): Promise<Document["status"] | null>;
  setStatus(documentId: string, status: Document["status"]): Promise<Document | null>;
  /** LH-082: moves the document from `from` to `to` in one step; null (and nothing changed) when it is not in `from`. */
  setStatusIf(documentId: string, from: Document["status"], to: Document["status"]): Promise<Document | null>;
  /** Takes the paper away: from here on nothing finds it, and nothing written about it later brings it back. False when it was not there. */
  remove(documentId: string): Promise<boolean>;
  /** Turns a purchase document into another kind of paper, stored and not read; null when it already was one. */
  setDocumentType?(documentId: string, type: OtherDocumentType, year: number): Promise<Document | null>;
  /** Turns a paper of `type` back into a purchase document that was never read; null when it is not one. */
  clearDocumentType?(documentId: string, type: OtherDocumentType): Promise<Document | null>;
  listByBusinessId(businessId: BusinessId): Promise<Document[]>;
  /** Those of the business among these ids. */
  listByIds(businessId: BusinessId, documentIds: readonly string[]): Promise<Document[]>;
  /** Those of the business with one of these fingerprints. */
  listByChecksums(businessId: BusinessId, checksums: readonly string[]): Promise<Document[]>;
}

export interface InMemoryDocumentRepository extends DocumentRepository {
  readonly documents: Map<string, Document>;
  failNextCreate: boolean;
}

class MemoryDocumentRepository implements InMemoryDocumentRepository {
  readonly documents = new Map<string, Document>();
  failNextCreate = false;
  private writeTail: Promise<void> = Promise.resolve();

  private live(documentId: string): Document | undefined {
    const document = this.documents.get(documentId);
    return document?.privateObjectKey.startsWith(REMOVED_KEY_PREFIX) ? undefined : document;
  }

  async remove(documentId: string): Promise<boolean> {
    const document = this.live(documentId);
    if (!document) return false;
    this.documents.set(documentId, { ...document, privateObjectKey: `${REMOVED_KEY_PREFIX}${document.privateObjectKey}`, checksum: "" });
    return true;
  }

  async transaction<T>(operation: () => Promise<T>): Promise<T> {
    const previous = this.writeTail;
    let release!: () => void;
    this.writeTail = new Promise<void>((resolve) => { release = resolve; });
    await previous;
    try {
      return await operation();
    } finally {
      release();
    }
  }

  async create(document: Document): Promise<Document> {
    if (this.failNextCreate) {
      this.failNextCreate = false;
      throw new Error("development document repository failure");
    }
    if (this.documents.has(document.id)) throw new Error("document conflict");
    if ([...this.documents.values()].some((candidate) =>
      candidate.businessId === document.businessId && candidate.checksum === document.checksum,
    )) throw new DocumentError(DOCUMENT_ERROR_CODES.DUPLICATE_CHECKSUM);
    this.documents.set(document.id, { ...document });
    return { ...document };
  }

  async findById(documentId: string): Promise<Document | null> {
    const document = this.live(documentId);
    return document ? { ...document } : null;
  }

  async findByChecksum(businessId: BusinessId, checksum: string): Promise<Document | null> {
    const document = (await this.listByBusinessId(businessId)).find((candidate) => candidate.checksum === checksum);
    return document ? { ...document } : null;
  }

  async replaceFailedUpload(documentId: string, replacement: ReplacementUpload): Promise<Document | null> {
    const document = this.live(documentId);
    if (document?.status !== "failed") return null;
    const updated = { ...document, ...replacement, status: "uploaded" as const };
    this.documents.set(documentId, updated);
    return { ...updated };
  }

  async getStatus(documentId: string): Promise<Document["status"] | null> {
    return (await this.findById(documentId))?.status ?? null;
  }

  async setStatus(documentId: string, status: Document["status"]): Promise<Document | null> {
    const document = this.live(documentId);
    if (!document) return null;
    const updated = { ...document, status };
    this.documents.set(documentId, updated);
    return { ...updated };
  }

  async setStatusIf(documentId: string, from: Document["status"], to: Document["status"]): Promise<Document | null> {
    const document = this.live(documentId);
    if (document?.status !== from) return null;
    const updated = { ...document, status: to };
    this.documents.set(documentId, updated);
    return { ...updated };
  }

  async setDocumentType(documentId: string, type: OtherDocumentType, year: number): Promise<Document | null> {
    const document = this.live(documentId);
    if (!document || document.documentType !== undefined) return null;
    const updated = { ...document, documentType: type, documentYear: year, status: "uploaded" as const };
    this.documents.set(documentId, updated);
    return { ...updated };
  }

  async clearDocumentType(documentId: string, type: OtherDocumentType): Promise<Document | null> {
    const document = this.live(documentId);
    if (document?.documentType !== type) return null;
    const updated: Document = { ...document, status: "uploaded" };
    delete updated.documentType;
    delete updated.documentYear;
    this.documents.set(documentId, updated);
    return { ...updated };
  }

  async listByBusinessId(businessId: BusinessId): Promise<Document[]> {
    return [...this.documents!.values()]
      .filter((document) => document.businessId === businessId && !document.privateObjectKey.startsWith(REMOVED_KEY_PREFIX))
      .map((document) => ({ ...document }));
  }

  async listByIds(businessId: BusinessId, documentIds: readonly string[]): Promise<Document[]> {
    return (await this.listByBusinessId(businessId)).filter((document) => documentIds.includes(document.id));
  }

  async listByChecksums(businessId: BusinessId, checksums: readonly string[]): Promise<Document[]> {
    return (await this.listByBusinessId(businessId)).filter((document) => checksums.includes(document.checksum));
  }
}

export function createDocumentRepository(): InMemoryDocumentRepository {
  return new MemoryDocumentRepository();
}

const DOCUMENT_REPOSITORY_KEY = Symbol.for("ledgerharbour.task7.inMemoryDocumentRepository");
const DOCUMENT_STORAGE_KEY = Symbol.for("ledgerharbour.task7.localPrivateStorage");
type GlobalState = typeof globalThis & { [key: symbol]: unknown };

function isDocumentRepository(value: unknown): value is DocumentRepository {
  const candidate = value as Partial<DocumentRepository>;
  return Boolean(candidate && typeof candidate.create === "function" && typeof candidate.findById === "function" && typeof candidate.getStatus === "function" && typeof candidate.setStatus === "function" && typeof candidate.listByBusinessId === "function");
}

export function defaultDocumentRepository(): DocumentRepository {
  const state = globalThis as GlobalState;
  if (isDocumentRepository(state[DOCUMENT_REPOSITORY_KEY])) return state[DOCUMENT_REPOSITORY_KEY];
   const repository = createDocumentRepository();
  Object.defineProperty(state, DOCUMENT_REPOSITORY_KEY, { configurable: false, enumerable: false, writable: false, value: repository });
  return repository;
}

function isStorageAdapter(value: unknown): value is StorageAdapter {
  const candidate = value as Partial<StorageAdapter>;
  return Boolean(candidate && typeof candidate.put === "function" && typeof candidate.get === "function");
}

export function defaultStorage(): StorageAdapter {
  const state = globalThis as GlobalState;
  const existing = state[DOCUMENT_STORAGE_KEY];
  if (isStorageAdapter(existing)) return existing;
  const storage = createStorageAdapter();
  Object.defineProperty(state, DOCUMENT_STORAGE_KEY, { configurable: false, enumerable: false, writable: false, value: storage });
  return storage;
}

export interface DocumentDependencies {
  tenancyRepository?: OnboardingRepository;
  documentRepository?: DocumentRepository;
  storage?: StorageAdapter;
  jobs?: JobRepository;
  /** How many papers a business may store in a day; without it there is no limit. */
  dailyLimiter?: RateLimiter;
}

/** The business reached its papers of the day; `resetAt` in milliseconds. */
export class BusinessDailyLimitError extends Error {
  readonly name = "BusinessDailyLimitError";
  constructor(readonly resetAt: number) {
    super("Too many documents today.");
  }
}

export function mapBoundaryError(error: unknown): DocumentError {
  if (error instanceof BusinessLifecycleError) {
    if (error.code === LIFECYCLE_ERROR_CODES.INACTIVE_BUSINESS) return new DocumentError(DOCUMENT_ERROR_CODES.INACTIVE_BUSINESS);
    if (error.code === LIFECYCLE_ERROR_CODES.BUSINESS_NOT_FOUND) return new DocumentError(DOCUMENT_ERROR_CODES.BUSINESS_NOT_FOUND);
  }
  if (error instanceof AuthorizationError) return new DocumentError(DOCUMENT_ERROR_CODES.BUSINESS_ACCESS_DENIED);
  return new DocumentError(DOCUMENT_ERROR_CODES.STORAGE_FAILURE);
}

async function requireActiveMembership(
  tenancyRepository: OnboardingRepository,
  actorId: UserId,
  businessId: BusinessId,
): Promise<void> {
  const membership = await createTenantContext(tenancyRepository).getMembership(actorId, businessId);
  if (membership?.status !== "active" || !membership.isActive) {
    throw new AuthorizationError(AUTHORIZATION_ERROR_CODES.BUSINESS_ACCESS_DENIED, "Business access denied");
  }
}

export function toSafeDocument(document: Document): SafeDocumentDto {
  const safe = { ...document };
  Reflect.deleteProperty(safe, "privateObjectKey");
  return safe as SafeDocumentDto;
}

function objectKeyFor(businessId: BusinessId, documentId: string): string {
  return `business/${businessId}/documents/${documentId}-${randomUUID()}`;
}

export async function createDocument(
  input: CreateDocumentInput,
  actor: OnboardingActor,
  dependencies: DocumentDependencies = {},
): Promise<Document> {
  const tenancyRepository = dependencies.tenancyRepository ?? defaultOnboardingRepository;
  const repository = dependencies.documentRepository ?? defaultDocumentRepository();
  const storage = dependencies.storage ?? defaultStorage();
  const actorId = await resolveOnboardingActor(tenancyRepository, actor);

  let business;
  try {
    await requireActiveMembership(tenancyRepository, actorId, input.businessId);
    business = await requireBusinessOperational(tenancyRepository, input.businessId);
  } catch (error) {
    throw mapBoundaryError(error);
  }

  const failed = await failedDocumentWithChecksum(repository, business.id, input.upload.checksum);
  if (!failed && input.upload.checksum && await repository.findByChecksum?.(business.id, input.upload.checksum)) throw new DocumentError(DOCUMENT_ERROR_CODES.DUPLICATE_CHECKSUM);
  const quota = await dependencies.dailyLimiter?.limit(business.id);
  if (quota && !quota.success) throw new BusinessDailyLimitError(quota.resetAt);
  const documentId = failed?.id ?? randomUUID();
  const document: Document = {
    id: documentId,
    businessId: business.id,
    uploaderId: actorId,
    privateObjectKey: objectKeyFor(business.id, documentId),
    originalFileName: input.upload.originalFileName,
    originalMimeType: input.upload.originalMimeType,
    originalSizeBytes: input.upload.originalSizeBytes,
    checksum: input.upload.checksum,
    status: "uploaded",
    createdAt: new Date().toISOString(),
    ...(input.other ? { documentType: input.other.type, documentYear: input.other.year } : {}),
  };
  // The file first and the row after it, outside the transaction: sending 10 MB must not hold a database connection, and a
  // row never points at a file that is not there.
  let saved: Document;
  try {
    await storage.put({ objectKey: document.privateObjectKey, data: input.upload.data });
    saved = await repository.transaction(async () => {
      const row = failed ? await replaceUpload(repository, failed, document, actorId, dependencies.jobs) : await repository.create(document);
      // Who and when, never the file's name: a name can say what the paper is.
      await tenancyRepository.transaction((transaction) => transaction.appendAuditEvent({ businessId: business.id, actorId, type: "document_uploaded", entityId: row.id, metadata: {} }));
      return row;
    });
  } catch (error) {
    // Perhaps only the answer to the last write was lost: then the row is there and the upload went well. When nobody can
    // tell, the file stays: a file without a row is waste, a row without its file is a lost paper.
    const row = await repository.findById(documentId).catch(() => undefined);
    if (row?.privateObjectKey !== document.privateObjectKey) {
      if (row !== undefined) {
        try { await storage.delete?.(document.privateObjectKey); } catch { /* cleanup is best effort; public error remains stable */ }
      }
      throw asDocumentError(error) ?? new DocumentError(DOCUMENT_ERROR_CODES.STORAGE_FAILURE);
    }
    saved = row;
  }
  if (failed) {
    try { await storage.delete?.(failed.privateObjectKey); } catch { /* the old object is unreferenced; removal is best effort */ }
  }
  return saved;
}

/** The same file failed to be read before: that document gets the new upload and a fresh reading. */
async function replaceUpload(repository: DocumentRepository, failed: Document, upload: Document, actorId: UserId, jobs?: JobRepository): Promise<Document> {
  const { privateObjectKey, originalFileName, originalMimeType, originalSizeBytes } = upload;
  const replaced = await repository.replaceFailedUpload!(failed.id, { privateObjectKey, originalFileName, originalMimeType, originalSizeBytes });
  if (!replaced) throw new DocumentError(DOCUMENT_ERROR_CODES.DUPLICATE_CHECKSUM);
  await resetReading(failed.id, actorId, jobs);
  if (!upload.documentType || !upload.documentYear) return replaced;
  // Sent now as another kind of paper: it is kept as that.
  const filed = await repository.setDocumentType?.(failed.id, upload.documentType, upload.documentYear);
  if (!filed) throw new DocumentError(DOCUMENT_ERROR_CODES.DUPLICATE_CHECKSUM);
  return filed;
}

async function failedDocumentWithChecksum(repository: DocumentRepository, businessId: BusinessId, checksum: string): Promise<Document | null> {
  if (!checksum || !repository.findByChecksum || !repository.replaceFailedUpload) return null;
  const existing = await repository.findByChecksum(businessId, checksum);
  return existing?.status === "failed" ? existing : null;
}

async function resetReading(documentId: string, actorId: UserId, injectedJobs?: JobRepository): Promise<void> {
  // Loaded lazily: the jobs module depends on this one.
  const jobs = injectedJobs ?? (await import("../jobs/job-service")).resolveDefaultJobRepository();
  const job = await jobs.findByDocumentId(documentId as DocumentId);
  if (!job) return;
  await jobs.update({ ...job, status: "queued", retryCount: 0, errorSummary: null, requestedBy: actorId, updatedAt: new Date().toISOString() });
}

export async function getDocumentForDownload(
  documentId: string,
  actor: OnboardingActor,
  dependencies: DocumentDependencies = {},
): Promise<{ document: Document; stream: ReadableStream<Uint8Array> }> {
  const tenancyRepository = dependencies.tenancyRepository ?? defaultOnboardingRepository;
  const repository = dependencies.documentRepository ?? defaultDocumentRepository();
  const storage = dependencies.storage ?? defaultStorage();
  const actorId = await resolveOnboardingActor(tenancyRepository, actor);
  const document = await repository.findById(documentId);
  if (!document) throw new DocumentError(DOCUMENT_ERROR_CODES.DOCUMENT_NOT_FOUND);
  try {
    await requireActiveMembership(tenancyRepository, actorId, document.businessId);
    await requireBusinessOperational(tenancyRepository, document.businessId);
    return { document, stream: await storage.get(document.privateObjectKey) };
  } catch (error) {
    if (error instanceof DocumentError) throw error;
    throw mapBoundaryError(error);
  }
}
