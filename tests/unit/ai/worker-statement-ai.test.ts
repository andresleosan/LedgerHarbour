import { afterEach, describe, expect, it, vi } from "vitest";

import { createStatementAi } from "../../../src/modules/ai/statement-ai";
import { StatementAiConfigurationError, StatementAiUnavailableError, type LineProposalRequest } from "../../../src/modules/ai/statement-ai-contract";
import { WorkerStatementAi } from "../../../src/modules/ai/worker-statement-ai";
import { PROPOSAL_WAIT_MS } from "../../../src/modules/worker/contract";
import { readerPrivacyMode } from "../../../src/modules/worker/privacy";
import { createMemoryWorkerJobStore, createWorkerQueue } from "../../../src/modules/worker/queue";

// LH-082: «Por revisar» answered by the local reader through the queue. The line and the names are invented.
const request = (): LineProposalRequest => ({
  line: { date: "2026-11-04", description: "LIBERTY WHARF RENT NOV", amountPence: -95000 },
  ownerText: "the shop rent",
  options: [
    { id: "c1", kind: "category", label: "Fuel" },
    { id: "c3", kind: "category", label: "Rent" },
    { id: "owner", kind: "owner_out", label: "Money you take out" },
  ],
  locale: "en",
});
const scope = { businessId: "business-1" };
const env = (values: Record<string, string> = {}): NodeJS.ProcessEnv => ({ NODE_ENV: "test", ...values });

const answer = { optionId: "c3", reason: "Rent.", ruleText: "LIBERTY WHARF", source: "local" as const, externalPending: false };

function world(environment: NodeJS.ProcessEnv = env()) {
  const store = createMemoryWorkerJobStore();
  const queue = createWorkerQueue(store);
  const ai = new WorkerStatementAi(queue, environment);
  /** The reader says it is there, then takes the next proposal. */
  const online = () => queue.claim({ workerId: "pc-1", kinds: ["line_proposal"], waitMs: 0 });
  const take = () => queue.claim({ workerId: "pc-1", kinds: ["line_proposal"], waitMs: 5_000 });
  return { store, queue, ai, online, take };
}

afterEach(() => {
  vi.useRealTimers();
});

describe("WorkerStatementAi", () => {
  it("fails at once when the reader is offline and queues nothing", async () => {
    const { ai, queue } = world();
    await expect(ai.proposeForLine(request(), scope)).rejects.toMatchObject({ name: "StatementAiUnavailableError", reason: "worker_offline" });
    expect(await queue.claim({ workerId: "pc-1", kinds: ["line_proposal"], waitMs: 0 })).toBeNull();
  });

  it("refuses a question without its business", async () => {
    const { ai, online } = world();
    await online();
    await expect(ai.proposeForLine(request())).rejects.toBeInstanceOf(StatementAiConfigurationError);
  });

  it("returns the reader's choice", async () => {
    const { ai, online, take, queue } = world();
    await online();
    const pending = ai.proposeForLine(request(), scope);
    const job = (await take())!;
    expect(job).toMatchObject({ kind: "line_proposal", businessId: "business-1" });
    expect(job.payload).toEqual({ ...request(), privacy: "local" });
    expect(await queue.complete(job.id, "pc-1", answer)).toBe("ok");
    expect(await pending).toEqual(answer);
  });

  it("sends the privacy mode, hybrid only when asked for", async () => {
    expect(readerPrivacyMode(env())).toBe("local");
    expect(readerPrivacyMode(env({ READER_PRIVACY_MODE: "external" }))).toBe("local");
    expect(readerPrivacyMode(env({ READER_PRIVACY_MODE: "hybrid" }))).toBe("hybrid");
    const { ai, online, take, queue } = world(env({ READER_PRIVACY_MODE: "hybrid" }));
    await online();
    const pending = ai.proposeForLine(request(), scope);
    const job = (await take())!;
    expect(job.payload).toMatchObject({ privacy: "hybrid" });
    await queue.complete(job.id, "pc-1", { ...answer, source: "external", externalPending: true });
    expect(await pending).toMatchObject({ source: "external", externalPending: true });
  });

  it("an option outside the list is refused", async () => {
    const { ai, online, take, queue } = world();
    await online();
    const pending = ai.proposeForLine(request(), scope);
    const job = (await take())!;
    await queue.complete(job.id, "pc-1", { ...answer, optionId: "c99" });
    await expect(pending).rejects.toMatchObject({ reason: "outside_options" });
  });

  it("a reader that does not answer in 40 s gives unavailable", async () => {
    const { ai, online, queue } = world();
    await online();
    vi.useFakeTimers();
    const pending = ai.proposeForLine(request(), scope);
    const failed = expect(pending).rejects.toBeInstanceOf(StatementAiUnavailableError);
    await vi.advanceTimersByTimeAsync(PROPOSAL_WAIT_MS);
    await failed;
    vi.useRealTimers();
    expect(await queue.claim({ workerId: "pc-1", kinds: ["line_proposal"], waitMs: 0 })).toBeNull();
  });

  it("the request waiting in the queue is gone once the job ends", async () => {
    const { ai, online, take, queue, store } = world();
    await online();
    const pending = ai.proposeForLine(request(), scope);
    const job = (await take())!;
    expect((await store.find(job.id))!.payload).not.toBeNull();
    await queue.complete(job.id, "pc-1", answer);
    await pending;
    expect((await store.find(job.id))!.payload).toBeNull();
  });

  it("readStatement is not served here", async () => {
    const { ai } = world();
    await expect(ai.readStatement()).rejects.toMatchObject({ reason: "queued_reader" });
  });

  it("is what STATEMENT_READER=worker gives, and only with a queue", () => {
    const queue = createWorkerQueue(createMemoryWorkerJobStore());
    expect(createStatementAi(env({ STATEMENT_READER: "worker" }), queue)).toBeInstanceOf(WorkerStatementAi);
    expect(createStatementAi(env({ STATEMENT_READER: "worker", AUTH_MODE: "development" }), queue)).toBeInstanceOf(WorkerStatementAi);
    expect(() => createStatementAi(env({ STATEMENT_READER: "worker" }))).toThrow(StatementAiConfigurationError);
  });
});
