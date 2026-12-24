import { execFile } from "node:child_process";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { createMemoryStatementReadingRepository } from "../../../src/modules/bank/reading-repository";
import { createDocumentRepository, type Document } from "../../../src/modules/documents/document-service";
import type { StorageAdapter } from "../../../src/modules/documents/storage-adapter";
import type { PersistenceContext } from "../../../src/modules/persistence/repository-factory";
import { WORKER_MAX_RESULT_BYTES } from "../../../src/modules/worker/contract";
import { imageMagickCommand } from "../../../src/modules/worker/input";
import { createMemoryWorkerJobStore, createWorkerQueue, type WorkerQueue } from "../../../src/modules/worker/queue";
import { READER_PRIVACY_KEY } from "../../../src/modules/worker/privacy";
import { readerScope } from "../../../src/modules/worker/private-names";
import type { BusinessId, UserId } from "../../../src/modules/tenancy/types";

// LH-082: the local reader's routes, called as handlers with the queue in memory. Every document is invented.
const holder: { context: Partial<PersistenceContext> | null } = { context: null };
vi.mock("../../../src/modules/persistence/repository-factory", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  getPersistenceContext: () => holder.context,
}));

import { GET as pingGet } from "../../../src/app/api/worker/v1/ping/route";
import { POST as claimPost } from "../../../src/app/api/worker/v1/claim/route";
import { GET as inputGet } from "../../../src/app/api/worker/v1/jobs/[jobId]/input/route";
import { POST as heartbeatPost } from "../../../src/app/api/worker/v1/jobs/[jobId]/heartbeat/route";
import { POST as resultPost } from "../../../src/app/api/worker/v1/jobs/[jobId]/result/route";

class MemoryStorage implements StorageAdapter {
  readonly values = new Map<string, Uint8Array>();
  async put(input: { objectKey: string; data: Uint8Array }) { this.values.set(input.objectKey, input.data.slice()); return { objectKey: input.objectKey, sizeBytes: input.data.byteLength }; }
  async get(objectKey: string) {
    const data = this.values.get(objectKey);
    if (!data) throw new Error("missing object");
    return new ReadableStream<Uint8Array>({ start(controller) { controller.enqueue(data.slice()); controller.close(); } });
  }
}

const token = randomBytes(32).toString("base64url");
const host = "reader.example.ts.net:9480";
const businessId = "biz-worker-routes" as BusinessId;
const pdf = new TextEncoder().encode("%PDF-1.4\n% invented statement, page 1\n%%EOF\n");

let queue: WorkerQueue;
let storage: MemoryStorage;
let readings: ReturnType<typeof createMemoryStatementReadingRepository>;
let documents: ReturnType<typeof createDocumentRepository>;

beforeEach(() => {
  vi.stubEnv("WORKER_TOKEN_SHA256", createHash("sha256").update(token).digest("hex"));
  vi.stubEnv("WORKER_HOST", host);
  queue = createWorkerQueue(createMemoryWorkerJobStore());
  storage = new MemoryStorage();
  readings = createMemoryStatementReadingRepository();
  documents = createDocumentRepository();
  holder.context = { workerQueue: queue, storage, statementReadingRepository: readings, documentRepository: documents };
});
afterEach(() => {
  vi.unstubAllEnvs();
});

const headers = (extra: Record<string, string> = {}) => ({ host, authorization: `Bearer ${token}`, "content-type": "application/json", ...extra });
const url = (path: string) => `http://${host}/api/worker/v1/${path}`;
const params = (jobId: string) => ({ params: Promise.resolve({ jobId }) });
const claim = (body: unknown, extra?: Record<string, string>) => claimPost(new Request(url("claim"), { method: "POST", headers: headers(extra), body: JSON.stringify(body) }));
const claimAs = (workerId: string, kinds: string[] = ["line_proposal", "invoice_read", "statement_read"]) => claim({ contractVersion: 1, workerId, kinds, waitMs: 0 });
const input = (jobId: string, workerId: string) => inputGet(new Request(url(`jobs/${jobId}/input`), { headers: headers({ "x-worker-id": workerId }) }), params(jobId));
const heartbeat = (jobId: string, workerId: string, body: unknown = {}) =>
  heartbeatPost(new Request(url(`jobs/${jobId}/heartbeat`), { method: "POST", headers: headers({ "x-worker-id": workerId }), body: JSON.stringify(body) }), params(jobId));
const result = (jobId: string, workerId: string, body: unknown) =>
  resultPost(new Request(url(`jobs/${jobId}/result`), { method: "POST", headers: headers({ "x-worker-id": workerId }), body: typeof body === "string" ? body : JSON.stringify(body) }), params(jobId));

async function storeDocument(mimeType: string, data: Uint8Array, owner: BusinessId = businessId): Promise<Document> {
  const id = randomUUID();
  await storage.put({ objectKey: `key-${id}`, data });
  return documents.create({
    id, businessId: owner, uploaderId: "user-1" as UserId, privateObjectKey: `key-${id}`, originalFileName: "invented", originalMimeType: mimeType,
    originalSizeBytes: data.byteLength, checksum: createHash("sha256").update(data).digest("hex"), status: "uploaded", createdAt: new Date().toISOString(),
  });
}

async function queueStatement() {
  const document = await storeDocument("application/pdf", pdf);
  const at = new Date().toISOString();
  const reading = await readings.create({
    id: randomUUID(), businessId, documentId: document.id, sha256: document.checksum, status: "reading", attempts: 0, reading: null, accountNumberEncrypted: null,
    corrections: [], failure: null, moneyAccountId: null, statementPeriodId: null, createdBy: "user-1" as UserId, startedAt: null, createdAt: at, updatedAt: at,
  });
  return queue.enqueue({ businessId, kind: "statement_read", subjectId: reading.id, ttlMs: 86_400_000 });
}

const proposal = {
  line: { date: "2026-08-01", description: "CARD PAYMENT INVENTED", amountPence: -1240 },
  ownerText: "",
  options: [{ id: "c3", kind: "category", label: "Rent" }],
  locale: "en",
  privacy: "local",
};

describe("worker routes", () => {
  it("every route answers 404 when the reader is not configured", async () => {
    const job = await queueStatement();
    vi.stubEnv("WORKER_TOKEN_SHA256", "");
    const answers = [
      await pingGet(new Request(url("ping"), { headers: headers() })),
      await claimAs("pc-test"),
      await input(job.id, "pc-test"),
      await heartbeat(job.id, "pc-test"),
      await result(job.id, "pc-test", { ok: false, failure: "internal" }),
    ];
    expect(answers.map((answer) => answer.status)).toEqual([404, 404, 404, 404, 404]);
    expect((await queue.activeFor("statement_read", job.subjectId))?.status).toBe("queued");
  });

  it("every route answers 404 by another host and 401 with another token", async () => {
    const job = await queueStatement();
    const otherHost = { host: "ledgerharbour.example.com" };
    expect((await pingGet(new Request(url("ping"), { headers: headers(otherHost) }))).status).toBe(404);
    expect((await claim({ contractVersion: 1, workerId: "pc-test", kinds: ["statement_read"], waitMs: 0 }, otherHost)).status).toBe(404);
    const wrong = { authorization: `Bearer ${randomBytes(32).toString("base64url")}` };
    expect((await pingGet(new Request(url("ping"), { headers: headers(wrong) }))).status).toBe(401);
    expect((await claim({ contractVersion: 1, workerId: "pc-test", kinds: ["statement_read"], waitMs: 0 }, wrong)).status).toBe(401);
    expect((await queue.activeFor("statement_read", job.subjectId))?.status).toBe("queued");
  });

  it("ping answers the contract version, never cached", async () => {
    const answer = await pingGet(new Request(url("ping"), { headers: headers() }));
    expect(answer.status).toBe(200);
    expect(answer.headers.get("cache-control")).toBe("no-store");
    expect(await answer.json()).toEqual({ contractVersion: 1 });
  });

  it("claim hands over a statement job and input returns its pdf", async () => {
    const job = await queueStatement();
    const claimed = await claimAs("pc-test");
    expect(claimed.status).toBe(200);
    expect(claimed.headers.get("cache-control")).toBe("no-store");
    expect(await claimed.json()).toEqual({ job: { id: job.id, kind: "statement_read", attempt: 1, leaseMs: 120_000, input: { mimeType: "application/pdf" } } });
    const file = await input(job.id, "pc-test");
    expect(file.status).toBe(200);
    expect(file.headers.get("content-type")).toBe("application/pdf");
    expect(file.headers.get("cache-control")).toBe("no-store");
    expect(Buffer.from(await file.arrayBuffer()).equals(Buffer.from(pdf))).toBe(true);
  });

  it("claim answers no job when the queue is empty", async () => {
    const answer = await claimAs("pc-test");
    expect(await answer.json()).toEqual({ job: null });
  });

  it("every claim answer names the optional fields this app accepts, in a header and never in the body", async () => {
    const empty = await claimAs("pc-test");
    const job = await queueStatement();
    const withJob = await claimAs("pc-test");
    const document = await storeDocument("application/pdf", pdf, "biz-other" as BusinessId);
    await queue.enqueue({ businessId, kind: "invoice_read", subjectId: document.id, ttlMs: 30_000 });
    const refused = await claimAs("pc-test");
    for (const answer of [empty, withJob, refused]) {
      expect(answer.headers.get("x-reader-accepts")).toBe("agreement,checks,paper,independentReading,textEvidence,crossCheck,several_invoices");
      expect(answer.headers.get("cache-control")).toBe("no-store");
      // Readers already installed refuse any other body key.
      expect(Object.keys(await answer.json())).toEqual(["job"]);
    }
    expect(job.id).toBeTruthy();
  });

  it("a proposal travels inside the claim and has no file", async () => {
    const job = await queue.enqueue({ businessId, kind: "line_proposal", subjectId: randomUUID(), payload: proposal, ttlMs: 40_000 });
    const claimed = await (await claimAs("pc-test")).json();
    expect(claimed.job).toEqual({ id: job.id, kind: "line_proposal", attempt: 1, leaseMs: 120_000, input: proposal });
    expect((await input(job.id, "pc-test")).status).toBe(404);
    const done = await result(job.id, "pc-test", { ok: true, output: { optionId: "c3", reason: "Rent.", ruleText: "LIBERTY WHARF", source: "local", externalPending: false } });
    expect(done.status).toBe(200);
    expect(await done.json()).toEqual({});
    expect(await queue.activeFor("line_proposal", job.subjectId)).toBeNull();
  });

  it("an automatic proposal hands the reader its input only, never the app's notes (LH-082)", async () => {
    const movementId = randomUUID();
    const notes = { movementId, actorId: "invented-user", updatedAt: "2026-02-03T00:00:00.000Z", categories: { c3: "invented-heading" } };
    const job = await queue.enqueue({ businessId, kind: "line_proposal", subjectId: `auto:${movementId}`, payload: { input: proposal, auto: notes }, ttlMs: 40_000 });
    const claimed = await (await claimAs("pc-test")).json();
    expect(claimed.job).toEqual({ id: job.id, kind: "line_proposal", attempt: 1, leaseMs: 120_000, input: proposal });
    expect(JSON.stringify(claimed)).not.toContain("invented-heading");
    // Ends cleanly whatever happens to the line: the movement does not exist here, so nothing is filed.
    const done = await result(job.id, "pc-test", { ok: true, output: { optionId: "c3", reason: "Rent.", ruleText: "", source: "table", externalPending: false, agreement: "table" } });
    expect(done.status).toBe(200);
    expect(await queue.activeFor("line_proposal", job.subjectId)).toBeNull();
  });

  const hybrid = { ...proposal, privacy: "hybrid", scope: "0123456789abcdef", privateNames: ["Invented Person"] };
  const chosen = (value: string) => ({ listFacts: async () => [{ key: READER_PRIVACY_KEY, value, effectiveFrom: "2026-01-01", createdAt: "2026-01-01T00:00:00.000Z" }] }) as unknown as PersistenceContext["profileRepository"];
  it.each<[string, "hybrid" | "local", PersistenceContext["profileRepository"] | undefined, string]>([
    ["the business still says hybrid", "hybrid", chosen("hybrid"), "true"],
    ["the business went back to local", "local", chosen("local"), "true"],
    ["the server no longer allows hybrid", "local", chosen("hybrid"), ""],
    ["its choice cannot be read", "local", { listFacts: async () => { throw new Error("database down"); } } as unknown as PersistenceContext["profileRepository"], "true"],
  ])("a proposal queued as hybrid goes out as the privacy says when it is handed over: %s (LH-082)", async (_name, privacy, profileRepository, allowed) => {
    vi.stubEnv("READER_HYBRID_ALLOWED", allowed);
    holder.context = { ...holder.context, profileRepository };
    for (const auto of [false, true]) {
      const payload = auto ? { input: hybrid, auto: { movementId: "movement-9", actorId: "user-1", updatedAt: "2026-08-01T00:00:00.000Z", categories: { c3: "heading-1" } } } : hybrid;
      await queue.enqueue({ businessId, kind: "line_proposal", subjectId: auto ? "auto:movement-9" : randomUUID(), payload, ttlMs: 40_000 });
      // Without the scope and the names when local: the reader has no use for them, and nothing to tell the business by.
      expect((await (await claimAs("pc-test")).json()).job.input).toEqual(privacy === "hybrid" ? hybrid : proposal);
    }
  });

  it("a proposal queued as local stays local, whatever the business chose since", async () => {
    vi.stubEnv("READER_HYBRID_ALLOWED", "true");
    holder.context = { ...holder.context, profileRepository: chosen("hybrid") };
    await queue.enqueue({ businessId, kind: "line_proposal", subjectId: randomUUID(), payload: proposal, ttlMs: 40_000 });
    expect((await (await claimAs("pc-test")).json()).job.input).toEqual(proposal);
  });

  describe.each(["invoice_read", "statement_read"] as const)("privacy of an %s (LH-082)", (kind) => {
    const plain = { mimeType: "application/pdf" };
    const names = ["Quayside Kitchen", "brannoc tull", "Odile Penhallow"];
    const people = {
      tenancyRepository: {
        findBusiness: async () => ({ name: "Quayside Kitchen" }),
        listMemberships: async () => [{ userId: "user-1", isActive: true }],
        findUserById: async () => ({ email: "brannoc.tull@example.test" }),
      },
      purchasesRepository: { listContacts: async () => ["Odile Penhallow", "Netflix", "Jersey Electricity"].map((name) => ({ name, isActive: true, mergedIntoId: null })) },
    } as unknown as Partial<PersistenceContext>;
    const enqueue = async () => {
      // Fresh, because the same file cannot be uploaded twice.
      documents = createDocumentRepository();
      readings = createMemoryStatementReadingRepository();
      holder.context = { ...holder.context, documentRepository: documents, statementReadingRepository: readings };
      return kind === "statement_read" ? queueStatement() : queue.enqueue({ businessId, kind, subjectId: (await storeDocument("application/pdf", pdf)).id, ttlMs: 30_000 });
    };
    const take = async (supports?: string) => {
      const answer = await claim({ contractVersion: 1, workerId: "pc-test", kinds: [kind], waitMs: 0 }, supports === undefined ? {} : { "X-Reader-Supports": supports });
      expect(answer.status).toBe(200);
      return (await answer.json()).job.input;
    };
    beforeEach(() => {
      vi.stubEnv("READER_HYBRID_ALLOWED", "true");
      holder.context = { ...holder.context, ...people, profileRepository: chosen("hybrid") };
    });

    it("in hybrid carries the scope and the names of people, never those of shops, and stores none of it", async () => {
      const job = await enqueue();
      expect(await take("future_thing, Document_Privacy")).toEqual({ ...plain, privacy: "hybrid", scope: readerScope(businessId), privateNames: names });
      expect(JSON.stringify(await queue.activeFor(kind, job.subjectId))).not.toMatch(/Quayside|brannoc|Penhallow|hybrid/);
    });

    it("carries up to 500 names, and stays local when there are more", async () => {
      const letters = "abcdefghijklmnopqrstuvwxyz";
      const contacts = (count: number) => ({ listContacts: async () => Array.from({ length: count }, (_, i) => ({ name: `Odile Tull${letters[i % 26]}${letters[Math.floor(i / 26)]}`, isActive: true, mergedIntoId: null })) }) as unknown as PersistenceContext["purchasesRepository"];
      holder.context = { ...holder.context, purchasesRepository: contacts(498) };
      await enqueue();
      expect((await take("document_privacy")).privateNames).toHaveLength(500);
      holder.context = { ...holder.context, purchasesRepository: contacts(499) };
      await enqueue();
      expect(await take("document_privacy")).toEqual(plain);
    });

    it("an older reader, which would refuse the new fields, gets none", async () => {
      for (const supports of [undefined, "", "future_thing"]) {
        await enqueue();
        expect(await take(supports)).toEqual(plain);
      }
    });

    it("a business back on local after the job was queued sends nothing", async () => {
      await enqueue();
      holder.context = { ...holder.context, profileRepository: chosen("local") };
      expect(await take("document_privacy")).toEqual(plain);
    });

    it("a server that does not allow hybrid sends nothing", async () => {
      vi.stubEnv("READER_HYBRID_ALLOWED", "");
      await enqueue();
      expect(await take("document_privacy")).toEqual(plain);
    });

    it("when the choice or any of the names cannot be read, the document is still read, as local, and nothing is logged", async () => {
      const down = async () => { throw new Error("database down: Odile Penhallow"); };
      const lines: string[] = [];
      const spies = (["info", "warn", "log", "error"] as const).map((level) => vi.spyOn(console, level).mockImplementation((...args: unknown[]) => { lines.push(args.map(String).join(" ")); }));
      try {
        const context = holder.context;
        for (const broken of [
          { profileRepository: { listFacts: down } },
          { purchasesRepository: { listContacts: down } },
          { tenancyRepository: { ...people.tenancyRepository, listMemberships: down } },
        ]) {
          holder.context = { ...context, ...broken } as unknown as Partial<PersistenceContext>;
          await enqueue();
          expect(await take("document_privacy")).toEqual(plain);
        }
      } finally {
        for (const spy of spies) spy.mockRestore();
      }
      expect(lines.join("\n")).not.toContain("Penhallow");
    });
  });

  it("input refuses a worker that does not hold the job", async () => {
    const job = await queueStatement();
    await claimAs("pc-test");
    const other = await input(job.id, "pc-other");
    expect(other.status).toBe(409);
    expect(await other.json()).toEqual({ error: { code: "LEASE_LOST" } });
    expect((await input(randomUUID(), "pc-test")).status).toBe(409);
    expect((await input("not-a-job-id", "pc-test")).status).toBe(400);
  });

  it("an invoice whose document is gone ends without spending its attempts", async () => {
    const document = await storeDocument("application/pdf", pdf);
    const job = await queue.enqueue({ businessId, kind: "invoice_read", subjectId: document.id, ttlMs: 30_000 });
    expect((await (await claimAs("pc-test")).json()).job.input).toEqual({ mimeType: "application/pdf" });
    storage.values.clear();
    // Storage failing is an internal error: the job stays held and the reader's own failure decides.
    expect((await input(job.id, "pc-test")).status).toBe(500);
  });

  it("an invoice of another business is never handed over", async () => {
    const document = await storeDocument("application/pdf", pdf, "biz-other" as BusinessId);
    const job = await queue.enqueue({ businessId, kind: "invoice_read", subjectId: document.id, ttlMs: 30_000 });
    expect(await (await claimAs("pc-test")).json()).toEqual({ job: null });
    expect(await queue.activeFor("invoice_read", job.subjectId)).toBeNull();
  });

  it("a heartbeat renews the lease and a lost one answers 409", async () => {
    const job = await queueStatement();
    await claimAs("pc-test");
    const renewed = await heartbeat(job.id, "pc-test", { progress: { page: 3, pages: 12 } });
    expect(renewed.status).toBe(200);
    expect(await renewed.json()).toEqual({ leaseMs: 120_000 });
    expect(await queue.activeFor("statement_read", job.subjectId)).toMatchObject({ progressPage: 3, progressPages: 12 });
    expect((await heartbeat(job.id, "pc-other")).status).toBe(409);
    expect((await heartbeat(job.id, "pc-test", { progress: { page: 21, pages: 21 } })).status).toBe(400);
  });

  it("an invalid result answers 422 and returns the job to the queue", async () => {
    const job = await queueStatement();
    await claimAs("pc-test");
    const answer = await result(job.id, "pc-test", { ok: true, output: {} });
    expect(answer.status).toBe(422);
    expect(await answer.json()).toEqual({ error: { code: "INVALID_OUTPUT" } });
    expect(await queue.activeFor("statement_read", job.subjectId)).toMatchObject({ status: "queued", attempts: 1 });
  });

  it("the file goes with its fingerprint, and a result that names another file is read again (LH-082)", async () => {
    const job = await queueStatement();
    await claimAs("pc-test");
    const file = await input(job.id, "pc-test");
    expect(file.headers.get("x-content-sha256")).toBe(createHash("sha256").update(new Uint8Array(await file.arrayBuffer())).digest("hex"));
    const other = await resultPost(new Request(url(`jobs/${job.id}/result`), { method: "POST", headers: headers({ "x-worker-id": "pc-test", "x-input-sha256": "0".repeat(64) }), body: JSON.stringify({ ok: true, output: {} }) }), params(job.id));
    expect(other.status).toBe(422);
    expect(await queue.activeFor("statement_read", job.subjectId)).toMatchObject({ status: "queued", attempts: 1 });
  });

  it("a stored file that is not what was uploaded is never handed over (LH-082)", async () => {
    const job = await queueStatement();
    for (const key of storage.values.keys()) storage.values.set(key, new TextEncoder().encode("%PDF-1.4 another paper"));
    await claimAs("pc-test");
    expect((await input(job.id, "pc-test")).status).toBe(422);
    expect(await queue.activeFor("statement_read", job.subjectId)).toBeNull();
  });

  it("a failure from the reader is recorded", async () => {
    const job = await queueStatement();
    await claimAs("pc-test");
    expect((await result(job.id, "pc-test", { ok: false, failure: "unreadable" })).status).toBe(200);
    expect(await queue.activeFor("statement_read", job.subjectId)).toBeNull();
    expect((await result(job.id, "pc-test", { ok: false, failure: "not-a-failure" })).status).toBe(400);
  });

  it("an old contract version answers 426", async () => {
    const answer = await claim({ contractVersion: 0, workerId: "pc-test", kinds: ["statement_read"], waitMs: 0 });
    expect(answer.status).toBe(426);
    expect((await claim({ contractVersion: 2, workerId: "pc-test", kinds: ["statement_read"], waitMs: 0, extra: true })).status).toBe(426);
    expect((await claim({ workerId: "pc-test", kinds: ["statement_read"], waitMs: 0 })).status).toBe(400);
    expect((await claim({ contractVersion: 1, workerId: "PC Test", kinds: ["statement_read"], waitMs: 0 })).status).toBe(400);
    expect((await claim({ contractVersion: 1, workerId: "pc-test", kinds: ["statement_read"], waitMs: 60_000 })).status).toBe(400);
  });

  it("a result for a lost lease answers 409", async () => {
    const job = await queueStatement();
    await claimAs("pc-test");
    const answer = await result(job.id, "pc-other", { ok: false, failure: "internal" });
    expect(answer.status).toBe(409);
    expect(await answer.json()).toEqual({ error: { code: "LEASE_LOST" } });
    expect((await queue.activeFor("statement_read", job.subjectId))?.status).toBe("claimed");
  });

  it("a result larger than the contract's cap plus its envelope is refused", async () => {
    const job = await queueStatement();
    await claimAs("pc-test");
    const big = JSON.stringify({ ok: true, output: { padding: "x".repeat(WORKER_MAX_RESULT_BYTES + 64 * 1024) } });
    const answer = await result(job.id, "pc-test", big);
    expect(answer.status).toBe(413);
    expect((await queue.activeFor("statement_read", job.subjectId))?.status).toBe("claimed");
  });

  it("logs only the job id, the kind and the status, never the token or the content", async () => {
    const lines: string[] = [];
    const spies = (["info", "warn", "log", "error"] as const).map((level) => vi.spyOn(console, level).mockImplementation((...args: unknown[]) => { lines.push(args.map(String).join(" ")); }));
    try {
      const job = await queue.enqueue({ businessId, kind: "line_proposal", subjectId: randomUUID(), payload: proposal, ttlMs: 40_000 });
      await claimAs("pc-test");
      await result(job.id, "pc-test", { ok: true, output: { optionId: "c3", reason: "Rent paid to INVENTED LANDLORD.", ruleText: "LIBERTY WHARF", source: "local", externalPending: false } });
    } finally {
      for (const spy of spies) spy.mockRestore();
    }
    const all = lines.join("\n");
    expect(all).toContain("worker route");
    for (const secret of [token, "CARD PAYMENT INVENTED", "INVENTED LANDLORD", "LIBERTY WHARF", "Rent"]) expect(all).not.toContain(secret);
  });
});

const run = promisify(execFile);
/** A HEIC photo made on the spot, or null when ImageMagick (with HEIC) is not installed here. */
async function inventedHeic(): Promise<Uint8Array | null> {
  const directory = await mkdtemp(join(tmpdir(), "lh-heic-"));
  try {
    const file = join(directory, "photo.heic");
    await run(imageMagickCommand(), ["-size", "64x48", "xc:white", "-fill", "black", "-draw", "rectangle 4,4 30,20", `heic:${file}`], { timeout: 30_000 });
    return new Uint8Array(await readFile(file));
  } catch {
    return null;
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}
const heic = await inventedHeic();

describe("worker routes with imagemagick", () => {
  it.skipIf(heic === null)("a heic invoice reaches the reader as a jpeg", async () => {
    const document = await storeDocument("image/heic", heic!);
    const job = await queue.enqueue({ businessId, kind: "invoice_read", subjectId: document.id, ttlMs: 30_000 });
    expect((await (await claimAs("pc-test")).json()).job.input).toEqual({ mimeType: "image/jpeg" });
    const file = await input(job.id, "pc-test");
    expect(file.status).toBe(200);
    expect(file.headers.get("content-type")).toBe("image/jpeg");
    const bytes = new Uint8Array(await file.arrayBuffer());
    expect([bytes[0], bytes[1]]).toEqual([0xff, 0xd8]);
  });
});
