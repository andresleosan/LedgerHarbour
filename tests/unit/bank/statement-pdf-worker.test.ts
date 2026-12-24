import PDFDocument from "pdfkit";
import { beforeEach, describe, expect, it } from "vitest";

import { inventedReading } from "../../../src/modules/ai/fake-statement-ai";
import { createMemoryAccountDetailsRepository } from "../../../src/modules/bank/account-details";
import { createMemoryStatementReadingRepository, type StatementReadingRepository } from "../../../src/modules/bank/reading-repository";
import {
  discardStatementReading, forgetRunningStatementReads, getStatementReading, startStatementReading, settleStatementReading, type StatementPdfDependencies,
} from "../../../src/modules/bank/statement-pdf";
import { validateUpload } from "../../../src/modules/documents/file-validation";
import type { StorageAdapter } from "../../../src/modules/documents/storage-adapter";
import { InMemoryRateLimiter } from "../../../src/modules/security/rate-limit";
import { LEASE_MS, STATEMENT_TTL_MS, type StatementReadingOutput } from "../../../src/modules/worker/contract";
import { createMemoryWorkerJobStore, createWorkerQueue, type WorkerQueue } from "../../../src/modules/worker/queue";
import { createBankWorld } from "../../helpers/bank/world";

// LH-082: a statement PDF read by the local reader through the queue. The statement is invented.
class MemoryStorage implements StorageAdapter {
  readonly values = new Map<string, Uint8Array>();
  async put(input: { objectKey: string; data: Uint8Array }) { this.values.set(input.objectKey, input.data.slice()); return { objectKey: input.objectKey, sizeBytes: input.data.byteLength }; }
  async get(objectKey: string) {
    const data = this.values.get(objectKey);
    if (!data) throw new Error("missing object");
    return new ReadableStream<Uint8Array>({ start(controller) { controller.enqueue(data.slice()); controller.close(); } });
  }
}

async function statementPdf(name = "november.pdf") {
  const pdf = new PDFDocument({ size: "A4" });
  const chunks: Uint8Array[] = [];
  const done = new Promise<void>((resolve) => pdf.on("end", () => resolve()));
  pdf.on("data", (chunk: Uint8Array) => { chunks.push(chunk); });
  pdf.text(`Invented statement ${name}`);
  pdf.end();
  await done;
  const data = new Uint8Array(Buffer.concat(chunks));
  return validateUpload({ name, mimeType: "application/pdf", sizeBytes: data.byteLength, data });
}

const output = (): StatementReadingOutput => ({ ...inventedReading(), warnings: [] });

describe("reading a statement pdf through the local reader's queue", () => {
  beforeEach(() => forgetRunningStatementReads());

  const setup = async (options: { readings?: StatementReadingRepository } = {}) => {
    const w = await createBankWorld("memory");
    let clock = Date.parse("2026-12-01T09:00:00Z");
    const readings = options.readings ?? createMemoryStatementReadingRepository();
    const dependencies: StatementPdfDependencies = {
      ...w.dependencies, ai: null, readings, accountDetails: createMemoryAccountDetailsRepository(), documentRepository: w.documents, storage: new MemoryStorage(),
      readLimiter: new InMemoryRateLimiter({ maxRequests: 10, windowMs: 86_400_000 }),
      background: () => { throw new Error("nothing is read in process"); },
    };
    const queue: WorkerQueue = createWorkerQueue(createMemoryWorkerJobStore(), {
      now: () => new Date(clock),
      onEnd: (job, outcome) => settleStatementReading(job, outcome, dependencies),
    });
    dependencies.workerQueue = queue;
    const advance = (ms: number) => { clock += ms; };
    const take = () => queue.claim({ workerId: "pc-1", kinds: ["statement_read"], waitMs: 0 });
    const start = async (upload?: Awaited<ReturnType<typeof statementPdf>>) => startStatementReading(w.businessId, upload ?? (await statementPdf()), w.identity, dependencies);
    const look = (id: string) => getStatementReading(w.businessId, id, w.identity, dependencies);
    return { w, readings, dependencies, queue, advance, take, start, look };
  };

  it("an upload queues a job and reads nothing in process", async () => {
    const { readings, queue, start, w } = await setup();
    const started = await start();
    expect(started).toMatchObject({ status: "reading", proposal: null, progress: { state: "queued", page: null, pages: null, readerOnline: false } });
    expect(await readings.find(w.businessId, started.id)).toMatchObject({ attempts: 0, startedAt: null });
    expect(await queue.activeFor("statement_read", started.id)).toMatchObject({ status: "queued", businessId: w.businessId, payload: null });
  });

  it("the reading is ready when the reader delivers", async () => {
    const { w, take, start, look, queue, readings } = await setup();
    const started = await start();
    const job = (await take())!;
    expect(await queue.complete(job.id, "pc-1", { ...output(), warnings: [{ page: 2, line: 1, code: "readers_disagree" }] })).toBe("ok");
    const ready = await look(started.id);
    expect(ready).toMatchObject({ status: "ready", progress: null, proposal: { accountNumberMasked: "***********821", ok: true } });
    expect(ready.proposal!.warnings).toEqual([{ page: 2, line: 2, code: "readers_disagree" }]);
    expect(JSON.stringify(ready)).not.toContain("40001234567821");
    expect(await readings.find(w.businessId, started.id)).toMatchObject({ attempts: 1 });
    const audit = (await w.tenancy.listAuditEvents(w.businessId)).filter((event) => event.type === "statement_read");
    expect(audit.map((event) => [event.metadata, event.actorId])).toEqual([[{ lines: 3, by: "reader" }, (await readings.find(w.businessId, started.id))!.createdBy]]);
  });

  it("a discarded reading is not revived by a late result", async () => {
    const { w, take, start, look, queue, dependencies } = await setup();
    const started = await start();
    const job = (await take())!;
    await discardStatementReading(w.businessId, started.id, w.identity, dependencies);
    expect(await queue.complete(job.id, "pc-1", output())).toBe("lease_lost");
    expect(await look(started.id)).toMatchObject({ status: "discarded", proposal: null });
  });

  it("a reader that never comes fails the reading as reader_offline after a day", async () => {
    const { start, look, advance } = await setup();
    const started = await start();
    advance(STATEMENT_TTL_MS + 1);
    expect(await look(started.id)).toMatchObject({ status: "failed", failure: "reader_offline", progress: null });
  });

  it("a statement the reader cannot make out fails as unreadable, with its own words (LH-082)", async () => {
    const { start, look, take, queue } = await setup();
    const started = await start();
    const job = (await take())!;
    expect(await queue.fail(job.id, "pc-1", "unreadable")).toBe("ok");
    expect(await look(started.id)).toMatchObject({ status: "failed", failure: "unreadable", proposal: null });
  });

  it("three lost leases fail the reading with attempts", async () => {
    const { start, look, advance, take, readings, w } = await setup();
    const started = await start();
    for (let attempt = 1; attempt <= 3; attempt += 1) {
      expect(await take()).toMatchObject({ attempts: attempt });
      advance(LEASE_MS + 1);
      await look(started.id);
    }
    expect(await look(started.id)).toMatchObject({ status: "failed", failure: "attempts" });
    expect(await readings.find(w.businessId, started.id)).toMatchObject({ attempts: 3 });
  });

  it("a wait in the queue spends no attempt", async () => {
    const { start, look, advance, readings, w, queue } = await setup();
    const started = await start();
    advance(STATEMENT_TTL_MS / 2);
    expect(await look(started.id)).toMatchObject({ status: "reading", progress: { state: "queued" } });
    expect(await readings.find(w.businessId, started.id)).toMatchObject({ attempts: 0 });
    expect(await queue.activeFor("statement_read", started.id)).toMatchObject({ attempts: 0 });
  });

  it("progress follows the heartbeat", async () => {
    const { start, look, take, queue } = await setup();
    const started = await start();
    const job = (await take())!;
    expect(await queue.heartbeat(job.id, "pc-1", { page: 3, pages: 12 })).toBe(true);
    expect((await look(started.id)).progress).toEqual({ state: "reading", page: 3, pages: 12, readerOnline: true });
  });

  it("the same file uploaded twice queues one job", async () => {
    const { start, queue, take } = await setup();
    const upload = await statementPdf();
    const first = await start(upload);
    const second = await start(upload);
    expect(second.id).toBe(first.id);
    expect(await take()).toMatchObject({ subjectId: first.id });
    expect(await take()).toBeNull();
    expect(await queue.activeFor("statement_read", first.id)).toMatchObject({ status: "claimed" });
  });

  it("a reading left without a job is queued again when the owner looks", async () => {
    const { start, look, queue } = await setup();
    const started = await start();
    await queue.cancel("statement_read", started.id);
    expect(await queue.activeFor("statement_read", started.id)).toBeNull();
    expect(await look(started.id)).toMatchObject({ status: "reading", progress: { state: "queued" } });
    expect(await queue.activeFor("statement_read", started.id)).toMatchObject({ status: "queued" });
  });

  it("a result whose saving fails is not lost", async () => {
    const inner = createMemoryStatementReadingRepository();
    let failNext = false;
    const flaky: StatementReadingRepository = {
      ...inner,
      create: (reading) => inner.create(reading),
      find: (businessId, id) => inner.find(businessId, id),
      listReady: (businessId) => inner.listReady(businessId),
      findLiveByHash: (businessId, sha) => inner.findLiveByHash(businessId, sha),
      findLatestByHash: (businessId, sha) => inner.findLatestByHash(businessId, sha),
      update: async (next, expected) => {
        if (failNext) {
          failNext = false;
          throw new Error("database down");
        }
        return inner.update(next, expected);
      },
    };
    const { start, look, take, queue } = await setup({ readings: flaky });
    const started = await start();
    const job = (await take())!;
    failNext = true;
    await expect(queue.complete(job.id, "pc-1", output())).rejects.toThrow("database down");
    expect(await queue.activeFor("statement_read", started.id)).toMatchObject({ status: "claimed", id: job.id });
    expect(await queue.complete(job.id, "pc-1", output())).toBe("ok");
    expect(await look(started.id)).toMatchObject({ status: "ready" });
  });

  it("a warning on a corrected line goes away, and warnings never stop a reading that ties", async () => {
    const { w, start, take, queue, dependencies } = await setup();
    const started = await start();
    const job = (await take())!;
    await queue.complete(job.id, "pc-1", { ...output(), warnings: [{ page: 1, line: 0, code: "not_in_document" }, { page: 2, line: null, code: "balance_mismatch" }] });
    const { correctStatementReading } = await import("../../../src/modules/bank/statement-pdf");
    const corrected = await correctStatementReading(w.businessId, started.id, { page: 1, line: 1, field: "description", value: "ISLAND FUEL" }, w.identity, dependencies);
    expect(corrected.proposal).toMatchObject({ ok: true, warnings: [{ page: 2, line: null, code: "balance_mismatch" }] });
  });
});
