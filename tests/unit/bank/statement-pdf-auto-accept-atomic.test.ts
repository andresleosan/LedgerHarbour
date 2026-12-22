import PDFDocument from "pdfkit";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { createTestDatabase } from "../../../src/db/test-database";
import type { MoneyRepository } from "../../../src/modules/accounting/money-repository";
import { importStatement } from "../../../src/modules/accounting/statement-import-service";
import { inventedReading } from "../../../src/modules/ai/fake-statement-ai";
import { createMemoryAccountDetailsRepository, createPostgresAccountDetailsRepository } from "../../../src/modules/bank/account-details";
import { createMemoryStatementReadingRepository, createPostgresStatementReadingRepository } from "../../../src/modules/bank/reading-repository";
import {
  confirmStatementReading, correctStatementReading, getStatementReading, settleStatementReading, startStatementReading, type StatementPdfDependencies,
} from "../../../src/modules/bank/statement-pdf";
import { validateUpload } from "../../../src/modules/documents/file-validation";
import type { StorageAdapter } from "../../../src/modules/documents/storage-adapter";
import type { StoredFact } from "../../../src/modules/profile/repository";
import { overrideEventHandlers } from "../../../src/modules/registry/contract";
import { encryptIdentifier } from "../../../src/modules/security/identifier-crypto";
import { InMemoryRateLimiter } from "../../../src/modules/security/rate-limit";
import { READER_AUTO_ACCEPT_KEY } from "../../../src/modules/worker/auto-accept";
import { createMemoryWorkerJobStore, createWorkerQueue } from "../../../src/modules/worker/queue";
import { createBankWorld, type BankMode } from "../../helpers/bank/world";
import { interrupted, refusingAudit } from "../../helpers/interruptions";

// LH-082 (AUT-4): an automatic statement goes in whole, with its audit, and only while every condition still holds at the
// moment of the write. The statement, the bank and the numbers are invented.
const NUMBER = "40001234567821";

function storage(): StorageAdapter {
  const values = new Map<string, Uint8Array>();
  return {
    async put(input: { objectKey: string; data: Uint8Array }) { values.set(input.objectKey, input.data.slice()); return { objectKey: input.objectKey, sizeBytes: input.data.byteLength }; },
    async get(objectKey: string) { return new Blob([values.get(objectKey)!.slice()]).stream(); },
  } as unknown as StorageAdapter;
}

async function statementPdf() {
  const pdf = new PDFDocument({ size: "A4" });
  const chunks: Uint8Array[] = [];
  const done = new Promise<void>((resolve) => pdf.on("end", () => resolve()));
  pdf.on("data", (chunk: Uint8Array) => { chunks.push(chunk); });
  pdf.text("Invented statement");
  pdf.end();
  await done;
  const data = new Uint8Array(Buffer.concat(chunks));
  return validateUpload({ name: "november.pdf", mimeType: "application/pdf", sizeBytes: data.byteLength, data });
}

describe.each<BankMode>(["memory", "postgres"])("an automatic statement, whole or not at all (LH-082, %s)", (mode) => {
  let database: Awaited<ReturnType<typeof createTestDatabase>> | undefined;
  beforeAll(async () => {
    if (mode === "postgres") database = await createTestDatabase();
  }, 120_000);
  afterAll(async () => {
    await database?.close();
  });
  beforeEach(() => {
    overrideEventHandlers([]);
    vi.spyOn(console, "warn").mockImplementation(() => {});
  });

  async function setup() {
    const w = await createBankWorld(mode, database);
    const accountDetails = database ? createPostgresAccountDetailsRepository(database.db) : createMemoryAccountDetailsRepository();
    // The account has the statement's number but no bank name yet.
    await accountDetails.set(w.businessId, { accountId: w.bankId, bankName: null, accountNumberEncrypted: encryptIdentifier(NUMBER) });
    const setting = { mode: "on" };
    const deps: StatementPdfDependencies = {
      ...w.dependencies, ai: null, accountDetails, readings: database ? createPostgresStatementReadingRepository(database.db) : createMemoryStatementReadingRepository(),
      documentRepository: w.documents, storage: storage(), readLimiter: new InMemoryRateLimiter({ maxRequests: 10, windowMs: 86_400_000 }),
      readerSettings: { listFacts: async () => [{ key: READER_AUTO_ACCEPT_KEY, value: setting.mode, effectiveFrom: "2026-01-01", createdAt: "2026-01-01T00:00:00.000Z" } as StoredFact] },
    };
    const settling: { deps: StatementPdfDependencies } = { deps };
    const queue = createWorkerQueue(createMemoryWorkerJobStore(), { onEnd: (job, outcome) => settleStatementReading(job, outcome, settling.deps) });
    deps.workerQueue = queue;
    const started = await startStatementReading(w.businessId, await statementPdf(), w.identity, deps);
    const settle = async () => {
      const job = (await queue.claim({ workerId: "pc-1", kinds: ["statement_read"], waitMs: 0 }))!;
      expect(await queue.complete(job.id, "pc-1", { ...inventedReading(), warnings: [], textEvidence: true })).toBe("ok");
      return getStatementReading(w.businessId, started.id, w.identity, deps);
    };
    const meanwhile = (action: () => Promise<unknown>) => { settling.deps = { ...deps, money: interrupted<MoneyRepository>(w.dependencies.money!, "transaction", action) }; };
    const lines = () => w.dependencies.money!.listMovements(w.businessId, w.yearId, w.bankId);
    const nothingWritten = async () => {
      expect(await lines()).toEqual([]);
      expect(await w.bank.listStatementPeriods(w.businessId, w.bankId)).toEqual([]);
      expect((await w.tenancy.listAuditEvents(w.businessId)).filter((event) => event.type === "statement_reading_confirmed")).toEqual([]);
      expect((await accountDetails.list(w.businessId)).find((entry) => entry.accountId === w.bankId)?.bankName ?? null).toBeNull();
    };
    return { w, deps, setting, settling, accountDetails, readingId: started.id, settle, meanwhile, lines, nothingWritten };
  }

  it("goes in with the bank's name, its evidence and its audit", async () => {
    const s = await setup();
    expect(await s.settle()).toMatchObject({ status: "confirmed", confirmedBy: "reader" });
    expect(await s.lines()).toHaveLength(3);
    expect((await s.w.bank.listStatementPeriods(s.w.businessId, s.w.bankId))[0].documentId).not.toBeNull();
    expect((await s.accountDetails.list(s.w.businessId)).find((entry) => entry.accountId === s.w.bankId)?.bankName).toBeTruthy();
  });

  it("waits, with nothing written, when its audit cannot be written", async () => {
    const s = await setup();
    s.settling.deps = { ...s.deps, tenancyRepository: refusingAudit(s.w.tenancy, "statement_reading_confirmed") };
    expect(await s.settle()).toMatchObject({ status: "ready" });
    await s.nothingWritten();
    // The person can still confirm it.
    expect(await confirmStatementReading(s.w.businessId, s.readingId, { accountId: s.w.bankId }, s.w.identity, s.deps)).toMatchObject({ imported: 3 });
  });

  it("waits when the setting is turned off, or the account loses the statement's number, while it settles", async () => {
    const off = await setup();
    off.meanwhile(async () => { off.setting.mode = "off"; });
    expect(await off.settle()).toMatchObject({ status: "ready", failure: null });
    await off.nothingWritten();

    const moved = await setup();
    moved.meanwhile(() => moved.accountDetails.set(moved.w.businessId, { accountId: moved.w.bankId, bankName: null, accountNumberEncrypted: encryptIdentifier("99998888777766") }));
    expect(await moved.settle()).toMatchObject({ status: "ready" });
    await moved.nothingWritten();
  });

  it("leaves the account's bank name alone when a period is locked while it settles", async () => {
    const s = await setup();
    s.meanwhile(() => s.w.ledger.lock(s.w.businessId, { from: "2026-11-01", to: "2026-11-10", kind: "month", reason: "Early November filed" }, s.w.actorId));
    expect(await s.settle()).toMatchObject({ status: "ready", failure: "period_locked" });
    await s.nothingWritten();
  });

  it("leaves a reading the person has just corrected for the person", async () => {
    const s = await setup();
    let corrected = false;
    s.settling.deps = {
      ...s.deps,
      readerSettings: {
        listFacts: async (businessId) => {
          if (!corrected) {
            corrected = true;
            await correctStatementReading(s.w.businessId, s.readingId, { page: 1, line: 1, field: "description", value: "Invented correction" }, s.w.identity, s.deps);
          }
          return s.deps.readerSettings!.listFacts(businessId);
        },
      },
    };
    expect(await s.settle()).toMatchObject({ status: "ready", corrections: [{ to: "Invented correction" }] });
    await s.nothingWritten();
  });

  it("waits for the person when some of its lines are already in the books, instead of leaving them out silently", async () => {
    const s = await setup();
    // One of the statement's lines came in before from a CSV.
    await importStatement(s.w.businessId, { accountId: s.w.bankId, csv: "Date,Description,Amount\n2026-11-03,Invented overlap,-62.30" }, s.w.identity, s.w.dependencies);
    expect(await s.settle()).toMatchObject({ status: "ready", failure: "already_in_books" });
    expect(await s.lines()).toHaveLength(1);
    // The person confirms it as before: the line already there is not added twice, and they are told how many went in.
    expect(await confirmStatementReading(s.w.businessId, s.readingId, { accountId: s.w.bankId }, s.w.identity, s.deps)).toMatchObject({ imported: 2 });
    expect(await getStatementReading(s.w.businessId, s.readingId, s.w.identity, s.deps)).toMatchObject({ status: "confirmed", failure: null });
    expect(await s.lines()).toHaveLength(3);
  });

  it("holds the business's books before looking for duplicates, so two overlapping imports cannot both add a line", async () => {
    const s = await setup();
    const calls: string[] = [];
    const money = new Proxy(s.w.dependencies.money!, {
      get(object, property) {
        const value = Reflect.get(object, property, object) as unknown;
        if (typeof value !== "function") return value;
        return (...args: unknown[]) => { calls.push(String(property)); return value.apply(object, args); };
      },
    });
    await importStatement(s.w.businessId, { accountId: s.w.bankId, csv: "Date,Description,Amount\n2026-11-03,Invented line,-1.00" }, s.w.identity, { ...s.w.dependencies, money });
    expect(calls.slice(0, 2)).toEqual(["transaction", "lockYears"]);
  });
});
