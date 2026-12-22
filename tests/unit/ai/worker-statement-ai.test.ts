import { afterEach, describe, expect, it, vi } from "vitest";

import { createStatementAi } from "../../../src/modules/ai/statement-ai";
import { StatementAiConfigurationError, StatementAiUnavailableError, type LineProposalRequest } from "../../../src/modules/ai/statement-ai-contract";
import { WorkerStatementAi } from "../../../src/modules/ai/worker-statement-ai";
import { PROPOSAL_WAIT_MS, lineProposalInputSchema } from "../../../src/modules/worker/contract";
import { readerScope } from "../../../src/modules/worker/private-names";
import type { PrivacyMode } from "../../../src/modules/worker/contract";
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

function world(privacy: PrivacyMode = "local") {
  const store = createMemoryWorkerJobStore();
  const queue = createWorkerQueue(store);
  const businesses: string[] = [];
  const ai = new WorkerStatementAi(queue, async (businessId) => {
    businesses.push(businessId);
    return privacy;
  });
  /** The reader says it is there, then takes the next proposal. */
  const online = () => queue.claim({ workerId: "pc-1", kinds: ["line_proposal"], waitMs: 0 });
  const take = () => queue.claim({ workerId: "pc-1", kinds: ["line_proposal"], waitMs: 5_000 });
  return { store, queue, ai, online, take, businesses };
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

  it("sends the business's privacy mode", async () => {
    const { ai, online, take, queue, businesses } = world("hybrid");
    await online();
    const pending = ai.proposeForLine(request(), scope);
    const job = (await take())!;
    expect(job.payload).toMatchObject({ privacy: "hybrid" });
    expect(businesses).toEqual(["business-1"]);
    await queue.complete(job.id, "pc-1", { ...answer, source: "external", externalPending: true });
    expect(await pending).toMatchObject({ source: "external", externalPending: true });
  });

  it("in hybrid, sends an opaque scope of the business and its private names; in local, neither", async () => {
    const queue = createWorkerQueue(createMemoryWorkerJobStore());
    const ai = new WorkerStatementAi(queue, async () => "hybrid", async () => ["Harbourlight Teas", "Odile Penhallow", "x", "y".repeat(121)]);
    await queue.claim({ workerId: "pc-1", kinds: ["line_proposal"], waitMs: 0 });
    const pending = ai.proposeForLine(request(), scope);
    const job = (await queue.claim({ workerId: "pc-1", kinds: ["line_proposal"], waitMs: 5_000 }))!;
    expect(job.payload).toMatchObject({ privacy: "hybrid", scope: readerScope("business-1"), privateNames: ["Harbourlight Teas", "Odile Penhallow"] });
    expect(JSON.stringify(job.payload)).not.toContain("business-1");
    expect(lineProposalInputSchema.safeParse(job.payload).success).toBe(true);
    await queue.complete(job.id, "pc-1", answer);
    await pending;

    const names = vi.fn(async () => ["Odile Penhallow"]);
    const local = new WorkerStatementAi(queue, async () => "local", names);
    const second = local.proposeForLine(request(), scope);
    const localJob = (await queue.claim({ workerId: "pc-1", kinds: ["line_proposal"], waitMs: 5_000 }))!;
    expect(localJob.payload).toEqual({ ...request(), privacy: "local" });
    expect(names).not.toHaveBeenCalled();
    await queue.complete(localJob.id, "pc-1", answer);
    await second;
  });

  it("asks nothing when the options do not fit the contract, instead of leaving some out", async () => {
    const { ai, online, queue } = world();
    await online();
    const options = (count: number): LineProposalRequest["options"] => Array.from({ length: count }, (_, index) => ({ id: `c${index + 1}`, kind: "category", label: `Invented ${index + 1}` }));
    const full = await ai.inputFor({ ...request(), options: options(200) }, scope);
    expect(full.options).toHaveLength(200);
    expect(lineProposalInputSchema.safeParse(full).success).toBe(true);
    // The limit is the contract's own: one more is refused there too.
    expect(lineProposalInputSchema.safeParse({ ...full, options: options(201) }).success).toBe(false);
    await expect(ai.proposeForLine({ ...request(), options: options(201) }, scope)).rejects.toMatchObject({ name: "StatementAiUnavailableError", reason: "too_many_options" });
    expect(await queue.claim({ workerId: "pc-1", kinds: ["line_proposal"], waitMs: 0 })).toBeNull();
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
