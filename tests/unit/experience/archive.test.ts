import { randomUUID } from "node:crypto";
import { inflateRawSync } from "node:zlib";

import { describe, expect, it } from "vitest";

import { buildBusinessArchive } from "../../../src/modules/experience/archive";
import { assertMayPurge, isUnderRetention, retainedUntil, retentionYears } from "../../../src/modules/experience/retention";
import { createZip } from "../../../src/modules/experience/zip";
import { createMemoryLedgerStore } from "../../../src/modules/ledger/memory-ledger-store";
import { createInMemoryOnboardingRepository } from "../../../src/modules/tenancy/business-service";
import type { Document } from "../../../src/modules/documents/document-service";
import { createApprovedBusiness } from "../../helpers/business-fixtures";

/** Reads the central directory of a stored (uncompressed) ZIP: name to bytes. */
function readZip(bytes: Uint8Array): Map<string, Uint8Array> {
  const view = Buffer.from(bytes);
  const end = view.length - 22;
  expect(view.readUInt32LE(end)).toBe(0x06054b50);
  const count = view.readUInt16LE(end + 10);
  let cursor = view.readUInt32LE(end + 16);
  const files = new Map<string, Uint8Array>();
  for (let index = 0; index < count; index += 1) {
    expect(view.readUInt32LE(cursor)).toBe(0x02014b50);
    const size = view.readUInt32LE(cursor + 24);
    const nameLength = view.readUInt16LE(cursor + 28);
    const local = view.readUInt32LE(cursor + 42);
    const name = view.subarray(cursor + 46, cursor + 46 + nameLength).toString("utf8");
    const dataStart = local + 30 + view.readUInt16LE(local + 26) + view.readUInt16LE(local + 28);
    const method = view.readUInt16LE(local + 8);
    const raw = view.subarray(dataStart, dataStart + size);
    files.set(name, new Uint8Array(method === 0 ? raw : inflateRawSync(raw)));
    cursor += 46 + nameLength;
  }
  return files;
}

describe("zip", () => {
  it("writes files that read back byte for byte, with UTF-8 names", () => {
    const files = [{ name: "a/one.txt", data: new Uint8Array([1, 2, 3]) }, { name: "año.csv", data: Buffer.from("x,y\r\n1,2\r\n") }, { name: "empty", data: new Uint8Array() }];
    const read = readZip(createZip(files));
    expect([...read.keys()]).toEqual(["a/one.txt", "año.csv", "empty"]);
    expect([...read.get("a/one.txt")!]).toEqual([1, 2, 3]);
    expect(Buffer.from(read.get("año.csv")!).toString()).toBe("x,y\r\n1,2\r\n");
  });
});

describe("retention (CTL-4)", () => {
  it("keeps a record ten years from its creation, the years coming from the rule register", async () => {
    expect(await retentionYears("2026-12-07")).toBe(10);
    expect(await retainedUntil("2026-12-07T10:00:00.000Z", "2026-12-07")).toBe("2036-12-07");
    expect(await retainedUntil("2024-02-29T10:00:00.000Z", "2026-12-07")).toBe("2034-03-01");
    expect(await isUnderRetention("2026-12-07T10:00:00.000Z", "2036-12-06")).toBe(true);
    expect(await isUnderRetention("2026-12-07T10:00:00.000Z", "2036-12-07")).toBe(false);
    await expect(assertMayPurge("2020-01-01T00:00:00.000Z", "2029-12-31")).rejects.toMatchObject({ code: "RETENTION_ACTIVE" });
    await expect(assertMayPurge("2020-01-01T00:00:00.000Z", "2030-01-01")).resolves.toBeUndefined();
  });
});

describe("business archive (CTL-4)", () => {
  async function world() {
    const tenancy = createInMemoryOnboardingRepository();
    const identity = { providerUserId: `arch-${randomUUID().slice(0, 8)}`, email: `arch-${randomUUID().slice(0, 8)}@example.test`, displayName: "Owner", emailVerified: true };
    const business = await createApprovedBusiness(tenancy, `Archive ${randomUUID().slice(0, 6)}`, identity);
    const ownerId = await tenancy.upsertUser(identity);
    const document = (id: string, name: string, extra: Partial<Document> = {}): Document => ({ id, businessId: business.id, uploaderId: ownerId, privateObjectKey: `key-${id}`, originalFileName: name, originalMimeType: "application/pdf", originalSizeBytes: 3, checksum: id.padEnd(64, "0"), status: "approved", createdAt: "2026-03-01T00:00:00.000Z", ...extra });
    return { tenancy, businessId: business.id, ownerId, document };
  }

  it("contains every document of the business, including the ones the document list hides, and says which it could not read", async () => {
    const { tenancy, businessId, ownerId, document } = await world();
    const documents = [document("d1", "invoice.pdf"), document("d2", "../../loan agreement.pdf", { documentType: "loan_agreement" as never, documentYear: 2026 }), document("d3", "lost.pdf")];
    const objects = new Map([["key-d1", new Uint8Array([1, 1, 1])], ["key-d2", new Uint8Array([2, 2, 2])]]);
    const archive = await buildBusinessArchive(businessId, ownerId, {
      tenancy,
      documents: { listByBusinessId: async () => documents },
      storage: { get: async (key) => { const bytes = objects.get(key); if (!bytes) throw new Error("gone"); return new ReadableStream({ start(controller) { controller.enqueue(bytes); controller.close(); } }); } },
      ledger: createMemoryLedgerStore(),
      now: () => new Date("2026-12-07T10:00:00Z"),
    });
    expect(archive.filename).toBe("ledgerharbour-archive-2026-12-07.zip");
    expect(archive).toMatchObject({ documentCount: 3, unreadable: 1 });
    const files = readZip(archive.bytes);
    expect([...files.keys()].sort()).toEqual(["NOT-READ.txt", "activity.csv", "documents.csv", "documents/d1-invoice.pdf", "documents/d2-____loan agreement.pdf", "ledger.csv"].sort());
    expect([...files.get("documents/d1-invoice.pdf")!]).toEqual([1, 1, 1]);
    expect(Buffer.from(files.get("documents.csv")!).toString()).toContain("d3");
    expect(Buffer.from(files.get("NOT-READ.txt")!).toString()).toContain("d3 lost.pdf");
    expect((await tenancy.listAuditEvents(businessId)).some((event) => event.type === "archive_downloaded")).toBe(true);
  });

  it("is for the owner only", async () => {
    const { tenancy, businessId, document } = await world();
    const viewer = await tenancy.upsertUser({ providerUserId: `v-${randomUUID().slice(0, 6)}`, email: `v-${randomUUID().slice(0, 6)}@example.test`, displayName: "V", emailVerified: true });
    await tenancy.createMembership({ membershipId: randomUUID(), userId: viewer, businessId, role: "accountant", isActive: true, status: "active" });
    await expect(buildBusinessArchive(businessId, viewer, { tenancy, documents: { listByBusinessId: async () => [document("d1", "a.pdf")] }, storage: { get: async () => new ReadableStream() }, ledger: createMemoryLedgerStore() })).rejects.toMatchObject({ code: "INSUFFICIENT_CAPABILITY" });
  });
});
