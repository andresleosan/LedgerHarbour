import PDFDocument from "pdfkit";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { createTestDatabase } from "../../../src/db/test-database";
import { FakeStatementAi } from "../../../src/modules/ai/fake-statement-ai";
import { StatementAiUnavailableError } from "../../../src/modules/ai/statement-ai-contract";
import { createMemoryStatementReadingRepository, createPostgresStatementReadingRepository, type StatementReadingRepository } from "../../../src/modules/bank/reading-repository";
import { forgetRunningStatementReads, getStatementReading, startStatementReading, type StatementPdfDependencies } from "../../../src/modules/bank/statement-pdf";
import { validateUpload } from "../../../src/modules/documents/file-validation";
import type { StorageAdapter } from "../../../src/modules/documents/storage-adapter";
import { InMemoryRateLimiter } from "../../../src/modules/security/rate-limit";
import { createBankWorld, type BankMode, type BankWorld } from "../../helpers/bank/world";

// LH-080: reading a statement PDF in the background with the fake reader. The statement is invented.
class MemoryStorage implements StorageAdapter {
  readonly values = new Map<string, Uint8Array>();
  async put(input: { objectKey: string; data: Uint8Array }) { this.values.set(input.objectKey, input.data.slice()); return { objectKey: input.objectKey, sizeBytes: input.data.byteLength }; }
  async get(objectKey: string) {
    const data = this.values.get(objectKey);
    if (!data) throw new Error("missing object");
    return new ReadableStream<Uint8Array>({ start(controller) { controller.enqueue(data.slice()); controller.close(); } });
  }
}

async function statementPdf(pages: number, name = "november.pdf") {
  const pdf = new PDFDocument({ size: "A4" });
  const chunks: Uint8Array[] = [];
  const done = new Promise<void>((resolve) => pdf.on("end", () => resolve()));
  pdf.on("data", (chunk: Uint8Array) => { chunks.push(chunk); });
  for (let page = 1; page <= pages; page += 1) {
    if (page > 1) pdf.addPage();
    pdf.text(`Invented statement ${name}, page ${page}`);
  }
  pdf.end();
  await done;
  const data = new Uint8Array(Buffer.concat(chunks));
  return validateUpload({ name, mimeType: "application/pdf", sizeBytes: data.byteLength, data });
}

describe.each<BankMode>(["memory", "postgres"])("reading a statement pdf (%s)", (mode) => {
  let database: Awaited<ReturnType<typeof createTestDatabase>> | undefined;
  beforeAll(async () => {
    if (mode === "postgres") database = await createTestDatabase();
  }, 60_000);
  afterAll(async () => {
    await database?.close();
  });
  beforeEach(() => forgetRunningStatementReads());

  const setup = async (options: { ai?: FakeStatementAi | null; reads?: number } = {}) => {
    const w: BankWorld = await createBankWorld(mode, database);
    const ai = options.ai === undefined ? new FakeStatementAi() : options.ai;
    const readings: StatementReadingRepository = database ? createPostgresStatementReadingRepository(database.db) : createMemoryStatementReadingRepository();
    const tasks: Array<() => Promise<void>> = [];
    const dependencies: StatementPdfDependencies = {
      ...w.dependencies, ai, readings, documentRepository: w.documents, storage: new MemoryStorage(),
      readLimiter: new InMemoryRateLimiter({ maxRequests: options.reads ?? 10, windowMs: 86_400_000 }),
      background: (work) => { tasks.push(work); },
    };
    /** Runs the reads the requests left behind, as the server does once it has answered. */
    const settle = async () => { await Promise.all(tasks.splice(0).map((task) => task())); };
    return { w, ai, readings, dependencies, settle, tasks };
  };

  it("reads after the request answers, keeps the account number only encrypted and audits the line count only", async () => {
    const { w, ai, readings, dependencies, settle } = await setup();
    const upload = await statementPdf(2);
    const started = await startStatementReading(w.businessId, upload, w.identity, dependencies);
    expect(started).toMatchObject({ status: "reading", proposal: null, failure: null });
    expect(ai!.readSizes).toEqual([]);
    await settle();
    expect(ai!.readSizes).toEqual([upload.originalSizeBytes]);

    const ready = await getStatementReading(w.businessId, started.id, w.identity, dependencies);
    expect(ready).toMatchObject({ status: "ready", proposal: { bankName: "Banco Ejemplo", accountNumberMasked: "***********821", periodStart: "2026-11-01", periodEnd: "2026-11-30", ok: true } });
    expect(ready.proposal!.rows).toHaveLength(3);
    expect(JSON.stringify(ready)).not.toContain("40001234567821");

    const stored = (await readings.find(w.businessId, started.id))!;
    expect(stored.reading!.accountNumber).toBe("");
    expect(stored.accountNumberEncrypted).toMatch(/^v1:/);
    expect(JSON.stringify(stored)).not.toContain("40001234567821");
    expect(await w.documents.findById(stored.documentId)).toMatchObject({ documentType: "bank_statement", originalMimeType: "application/pdf" });

    const read = (await w.tenancy.listAuditEvents(w.businessId)).filter((event) => event.type === "statement_read");
    expect(read.map((event) => event.metadata)).toEqual([{ lines: 3 }]);

    // The same file again is not read again.
    expect((await startStatementReading(w.businessId, upload, w.identity, dependencies)).id).toBe(started.id);
    await settle();
    expect(ai!.readSizes).toHaveLength(1);
  });

  it("refuses before any read or stored file: no reader, not a pdf, more than 20 pages", async () => {
    const off = await setup({ ai: null });
    await expect(startStatementReading(off.w.businessId, await statementPdf(1), off.w.identity, off.dependencies)).rejects.toMatchObject({ code: "READER_OFF" });
    const { w, ai, dependencies } = await setup();
    const photo = { ...(await statementPdf(1)), originalFileName: "november.png", originalMimeType: "image/png", format: "png" as const };
    await expect(startStatementReading(w.businessId, photo, w.identity, dependencies)).rejects.toMatchObject({ code: "DOCUMENT_NOT_PDF" });
    await expect(startStatementReading(w.businessId, await statementPdf(21), w.identity, dependencies)).rejects.toMatchObject({ code: "PDF_PAGES" });
    expect(ai!.readSizes).toEqual([]);
    expect(await w.documents.listByBusinessId(w.businessId)).toEqual([]);
  });

  it("starts again a read the server stopped, counting each attempt, and gives up after three or at the daily limit", async () => {
    const tries = await setup();
    const reading = await startStatementReading(tries.w.businessId, await statementPdf(1), tries.w.identity, tries.dependencies);
    for (const attempts of [2, 3]) {
      forgetRunningStatementReads();
      tries.tasks.splice(0);
      await getStatementReading(tries.w.businessId, reading.id, tries.w.identity, tries.dependencies);
      expect((await tries.readings.find(tries.w.businessId, reading.id))!.attempts).toBe(attempts);
    }
    forgetRunningStatementReads();
    expect(await getStatementReading(tries.w.businessId, reading.id, tries.w.identity, tries.dependencies)).toMatchObject({ status: "failed", failure: "attempts" });
    expect(tries.ai!.readSizes).toEqual([]);

    const limited = await setup({ reads: 1 });
    const first = await startStatementReading(limited.w.businessId, await statementPdf(1), limited.w.identity, limited.dependencies);
    forgetRunningStatementReads();
    expect(await getStatementReading(limited.w.businessId, first.id, limited.w.identity, limited.dependencies)).toMatchObject({ status: "failed", failure: "limit" });
    await expect(startStatementReading(limited.w.businessId, await statementPdf(1, "december.pdf"), limited.w.identity, limited.dependencies)).rejects.toMatchObject({ code: "READING_LIMIT" });
  });

  it("keeps only the latest attempt's answer, so a late one cannot overwrite it", async () => {
    const { w, ai, readings, dependencies, tasks } = await setup();
    const reading = await startStatementReading(w.businessId, await statementPdf(1), w.identity, dependencies);
    const [late] = tasks.splice(0);
    forgetRunningStatementReads();
    await getStatementReading(w.businessId, reading.id, w.identity, dependencies);
    // The first attempt answers after the second was claimed: nothing is saved from it.
    await late();
    expect((await readings.find(w.businessId, reading.id))).toMatchObject({ status: "reading", attempts: 2, reading: null });
    // While the second attempt runs, a look does not start a third.
    await getStatementReading(w.businessId, reading.id, w.identity, dependencies);
    expect((await readings.find(w.businessId, reading.id))!.attempts).toBe(2);
    await Promise.all(tasks.splice(0).map((task) => task()));
    expect(await getStatementReading(w.businessId, reading.id, w.identity, dependencies)).toMatchObject({ status: "ready" });
    expect(ai!.readSizes).toHaveLength(2);
  });

  it("leaves a refused read failed with a fixed code, and the same file can be read again with its stored copy", async () => {
    const refusing = new FakeStatementAi(undefined, () => { throw new StatementAiUnavailableError("refusal"); });
    const { w, readings, dependencies, settle } = await setup({ ai: refusing });
    const upload = await statementPdf(1);
    const first = await startStatementReading(w.businessId, upload, w.identity, dependencies);
    await settle();
    expect(await getStatementReading(w.businessId, first.id, w.identity, dependencies)).toMatchObject({ status: "failed", failure: "refused", proposal: null });
    const again = await startStatementReading(w.businessId, upload, w.identity, { ...dependencies, ai: new FakeStatementAi() });
    expect(again.id).not.toBe(first.id);
    expect((await readings.find(w.businessId, again.id))!.documentId).toBe((await readings.find(w.businessId, first.id))!.documentId);
    expect((await w.tenancy.listAuditEvents(w.businessId)).some((event) => event.type === "statement_read")).toBe(false);
  });
});
