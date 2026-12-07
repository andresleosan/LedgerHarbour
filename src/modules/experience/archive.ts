import type { Document, DocumentRepository } from "../documents/document-service";
import type { StorageAdapter } from "../documents/storage-adapter";
import type { LedgerStore } from "../ledger/contract";
import { formatPence } from "../accounting/money";
import { toCsv } from "../shared/csv";
import type { OnboardingRepository } from "../tenancy/business-service";
import type { BusinessId, UserId } from "../tenancy/types";
import { requireAccess } from "./access";
import { createZip, type ZipFile } from "./zip";

export interface ArchiveDependencies {
  tenancy: OnboardingRepository;
  documents: Pick<DocumentRepository, "listByBusinessId">;
  storage: Pick<StorageAdapter, "get">;
  ledger: Pick<LedgerStore, "listEntries">;
  now?: () => Date;
}

async function readAll(stream: ReadableStream<Uint8Array>): Promise<Uint8Array> {
  const reader = stream.getReader();
  const chunks: Uint8Array[] = [];
  for (let next = await reader.read(); !next.done; next = await reader.read()) chunks.push(next.value);
  return new Uint8Array(Buffer.concat(chunks));
}

/** A file name safe inside an archive: no folders, no control characters, never empty. */
function safeName(name: string): string {
  const cleaned = name.replace(/[\\/:*?"<>|\u0000-\u001f]/g, "_").replace(/\.{2,}/g, "_").replace(/^\./, "_").trim().slice(0, 120);
  return cleaned || "file";
}


/**
 * CTL-4: the whole archive of a business, for the owner: every document as it was stored, an index of them,
 * every ledger entry, and the activity log. A document whose file cannot be read is named in `NOT-READ.txt`, not left out silently.
 */
export async function buildBusinessArchive(businessId: BusinessId, actorId: UserId, deps: ArchiveDependencies): Promise<{ bytes: Uint8Array; filename: string; documentCount: number; unreadable: number }> {
  await requireAccess(businessId, actorId, deps.tenancy, "manage_general_admin");
  const documents: Document[] = (await deps.documents.listByBusinessId(businessId)).slice().sort((left, right) => left.createdAt.localeCompare(right.createdAt) || left.id.localeCompare(right.id));
  const files: ZipFile[] = [];
  const unreadable: Document[] = [];
  for (const document of documents) {
    try {
      files.push({ name: `documents/${document.id}-${safeName(document.originalFileName)}`, data: await readAll(await deps.storage.get(document.privateObjectKey)) });
    } catch {
      unreadable.push(document);
    }
  }
  files.push({
    name: "documents.csv",
    data: Buffer.from(toCsv([
      ["document", "file name", "kind", "status", "uploaded", "checksum", "bytes", "kept in archive"],
      ...documents.map((document) => [document.id, document.originalFileName, document.documentType ?? "purchase", document.status, document.createdAt, document.checksum, String(document.originalSizeBytes), unreadable.includes(document) ? "no" : "yes"]),
    ]), "utf8"),
  });
  const entries = await deps.ledger.listEntries(businessId, {});
  files.push({
    name: "ledger.csv",
    data: Buffer.from(toCsv([
      ["entry", "date", "source", "source id", "narrative", "version", "account", "debit", "credit"],
      ...entries.flatMap((entry) => entry.lines.map((line) => [entry.id, entry.date, entry.sourceKind, entry.sourceId, entry.narrative, String(entry.version), line.account, formatPence(line.debitPence), formatPence(line.creditPence)])),
    ]), "utf8"),
  });
  const events = await deps.tenancy.listAuditEvents(businessId);
  files.push({ name: "activity.csv", data: Buffer.from(toCsv([["when", "who", "what"], ...events.map((event) => [event.createdAt, event.actorId, event.type])]), "utf8") });
  if (unreadable.length > 0) files.push({ name: "NOT-READ.txt", data: Buffer.from(`These documents could not be read from storage and are not in this archive:\n${unreadable.map((document) => `${document.id} ${document.originalFileName}`).join("\n")}\n`, "utf8") });

  const today = (deps.now ?? (() => new Date()))().toISOString().slice(0, 10);
  await deps.tenancy.transaction((transaction) => transaction.appendAuditEvent({ businessId, actorId, type: "archive_downloaded", entityId: businessId, metadata: { documents: documents.length, unreadable: unreadable.length } }));
  return { bytes: createZip(files), filename: `ledgerharbour-archive-${today}.zip`, documentCount: documents.length, unreadable: unreadable.length };
}
