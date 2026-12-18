import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { createTestDatabase } from "../../../src/db/test-database";
import { inventedReading } from "../../../src/modules/ai/fake-statement-ai";
import { createMemoryStatementReadingRepository, createPostgresStatementReadingRepository, type StatementReadingRecord, type StatementReadingRepository } from "../../../src/modules/bank/reading-repository";
import type { BusinessId } from "../../../src/modules/tenancy/types";
import { createBankWorld, type BankMode, type BankWorld } from "../../helpers/bank/world";

// LH-080: the statement readings waiting as proposals, the same on memory and PGlite. Invented statement.
describe.each<BankMode>(["memory", "postgres"])("statement readings repository (%s)", (mode) => {
  let database: Awaited<ReturnType<typeof createTestDatabase>> | undefined;
  beforeAll(async () => {
    if (mode === "postgres") database = await createTestDatabase();
  }, 60_000);
  afterAll(async () => {
    await database?.close();
  });

  const setup = async (): Promise<{ w: BankWorld; repository: StatementReadingRepository; record: (sha: string, status?: StatementReadingRecord["status"]) => StatementReadingRecord }> => {
    const w = await createBankWorld(mode, database);
    const repository = database ? createPostgresStatementReadingRepository(database.db) : createMemoryStatementReadingRepository();
    const now = new Date().toISOString();
    const record = (sha: string, status: StatementReadingRecord["status"] = "reading"): StatementReadingRecord => ({
      id: crypto.randomUUID(), businessId: w.businessId, documentId: "", sha256: sha.repeat(64).slice(0, 64), status, attempts: 0, reading: null, accountNumberEncrypted: null, corrections: [], failure: null,
      moneyAccountId: null, statementPeriodId: null, createdBy: w.actorId, startedAt: now, createdAt: now, updatedAt: now,
    });
    return { w, repository, record };
  };
  const pdf = async (w: BankWorld, name: string) => (await w.documents.create({
    id: `statement-${crypto.randomUUID()}`, businessId: w.businessId, uploaderId: w.actorId, privateObjectKey: `private/${name}`, originalFileName: `${name}.pdf`, originalMimeType: "application/pdf",
    originalSizeBytes: 8, checksum: `sum-${crypto.randomUUID()}`, status: "uploaded", createdAt: new Date().toISOString(),
  })).id;

  it("keeps a reading with what was copied and its corrections, finds it by business only, and finds the live one of a file", async () => {
    const { w, repository, record } = await setup();
    const someoneElse = "business-of-someone-else" as BusinessId;
    const created = await repository.create({ ...record("a"), documentId: await pdf(w, "november") });
    expect(await repository.find(someoneElse, created.id)).toBeNull();
    const ready = await repository.update({ ...created, status: "ready", attempts: 1, reading: inventedReading(), accountNumberEncrypted: "v1:sealed", corrections: [{ page: 2, line: 1, field: "amount", from: "98,10", to: "98.10", by: w.actorId, at: created.createdAt }] }, created);
    expect(ready).not.toBeNull();
    expect(await repository.find(w.businessId, created.id)).toEqual(ready);
    expect((await repository.findLiveByHash(w.businessId, created.sha256))?.id).toBe(created.id);
    expect(await repository.findLiveByHash(someoneElse, created.sha256)).toBeNull();
  });

  it("refuses a second live reading of the same file, and allows one again after a failure or a discard", async () => {
    const { w, repository, record } = await setup();
    const first = await repository.create({ ...record("b"), documentId: await pdf(w, "first") });
    await expect(repository.create({ ...record("b"), documentId: await pdf(w, "second") })).rejects.toThrow();
    expect(await repository.update({ ...first, status: "failed", attempts: 3, failure: "refusal" }, first)).not.toBeNull();
    expect(await repository.findLiveByHash(w.businessId, first.sha256)).toBeNull();
    const again = await repository.create({ ...record("b"), documentId: await pdf(w, "third") });
    expect((await repository.findLiveByHash(w.businessId, first.sha256))?.id).toBe(again.id);
  });

  it("saves only over the status and attempts the writer read: one claim wins, and a late answer cannot revive a discarded reading", async () => {
    const { w, repository, record } = await setup();
    const reading = await repository.create({ ...record("c"), attempts: 1, documentId: await pdf(w, "claimed") });
    const claims = await Promise.all([1, 2].map(() => repository.update({ ...reading, attempts: 2 }, reading)));
    expect(claims.filter((claim) => claim !== null)).toHaveLength(1);
    const claimed = claims.find((claim) => claim !== null)!;
    expect(await repository.update({ ...reading, status: "ready", reading: inventedReading() }, reading)).toBeNull();
    const discarded = await repository.update({ ...claimed, status: "discarded" }, claimed);
    expect(await repository.update({ ...claimed, status: "ready", reading: inventedReading() }, claimed)).toBeNull();
    expect(await repository.find(w.businessId, reading.id)).toEqual(discarded);
    expect(await repository.update({ ...claimed, businessId: "business-of-someone-else" as BusinessId, status: "reading" }, discarded!)).toBeNull();
    // A writer that read an older version (same status and attempts, earlier updated_at) saves nothing.
    const later = new Date(Date.parse(discarded!.updatedAt) + 1000).toISOString();
    const moved = await repository.update({ ...discarded!, failure: "first", updatedAt: later }, discarded!);
    expect(moved).not.toBeNull();
    expect(await repository.update({ ...discarded!, failure: "second" }, discarded!)).toBeNull();
    expect((await repository.findLatestByHash(w.businessId, reading.sha256))?.failure).toBe("first");
  });
});
