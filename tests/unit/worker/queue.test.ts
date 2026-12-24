import { describe, expect, it, vi } from "vitest";

import {
  createMemoryWorkerJobStore,
  createWorkerQueue,
  createWorkerQueueState,
  PROPOSAL_WAIT_MS,
  RESULT_KEEP_MS,
  SETTLE_LEASE_MS,
  STATEMENT_TTL_MS,
  SWEEP_EVERY_MS,
  type WorkerJobEnd,
  type WorkerJobOutcome,
  type WorkerJobStore,
} from "@/modules/worker/queue";
import type { StatementReadingOutput } from "@/modules/worker/contract";

import { storeSuite } from "./store-suite";

storeSuite("memory", createMemoryWorkerJobStore);

const T0 = Date.parse("2026-12-01T09:00:00.000Z");
const reading: StatementReadingOutput = {
  bankName: "Example Bank",
  accountNumber: "00000000",
  periodStart: "2026-11-01",
  periodEnd: "2026-11-30",
  openingBalance: "100.00",
  closingBalance: "90.00",
  pages: [
    {
      page: 1,
      openingBalance: "100.00",
      closingBalance: "90.00",
      lines: [{ date: "02/11/2026", description: "Test shop", amount: "-10.00", balance: "90.00" }],
    },
  ],
  warnings: [],
};

function setup(onEnd?: WorkerJobEnd) {
  let clock = T0;
  const store = createMemoryWorkerJobStore();
  const ends: WorkerJobOutcome[] = [];
  const queue = createWorkerQueue(store, {
    now: () => new Date(clock),
    onEnd:
      onEnd ??
      (async (_job, outcome) => {
        ends.push(outcome);
      }),
  });
  return {
    store,
    queue,
    ends,
    advance(ms: number) {
      clock += ms;
    },
    enqueue(kind: "statement_read" | "line_proposal" | "invoice_read" = "statement_read", subjectId = `s-${Math.random()}`) {
      return queue.enqueue({ businessId: "business-test", kind, subjectId, payload: { note: "made up" }, ttlMs: STATEMENT_TTL_MS });
    },
    claim(workerId = "reader-1") {
      return queue.claim({ workerId, kinds: ["line_proposal", "invoice_read", "statement_read"], waitMs: 0 });
    },
  };
}

describe("worker queue", () => {
  it("claims by priority, then by age", async () => {
    const t = setup();
    await t.enqueue("statement_read");
    t.advance(1_000);
    const proposal = await t.enqueue("line_proposal");
    expect((await t.claim())?.id).toBe(proposal.id);
  });

  it("counts an attempt on claim, not while queued", async () => {
    const t = setup();
    const job = await t.enqueue();
    t.advance(23 * 3_600_000);
    await t.queue.sweep();
    expect((await t.store.find(job.id))?.attempts).toBe(0);
    expect((await t.claim())?.attempts).toBe(1);
  });

  it("an expired lease returns the job to the queue", async () => {
    const t = setup();
    const job = await t.enqueue();
    await t.claim();
    t.advance(121_000);
    await t.queue.sweep();
    expect(await t.store.find(job.id)).toMatchObject({ status: "queued", attempts: 1, workerId: null });
    expect(t.ends).toEqual([]);
  });

  it("the third lost lease ends the job with attempts", async () => {
    const t = setup();
    const job = await t.enqueue();
    for (let i = 0; i < 3; i += 1) {
      expect((await t.claim())?.id).toBe(job.id);
      t.advance(121_000);
      await t.queue.sweep();
    }
    expect(t.ends).toEqual([{ ok: false, failure: "attempts" }]);
    expect(await t.store.find(job.id)).toMatchObject({ status: "failed", failure: "attempts", payload: null });
    expect(await t.claim()).toBeNull();
  });

  it("a job never claimed ends as worker_offline after its ttl", async () => {
    const t = setup();
    const job = await t.enqueue();
    t.advance(STATEMENT_TTL_MS);
    await t.queue.sweep();
    expect(t.ends).toEqual([{ ok: false, failure: "worker_offline" }]);
    expect((await t.store.find(job.id))?.status).toBe("failed");
  });

  it("a claimed job past its ttl ends as expired", async () => {
    const t = setup();
    await t.enqueue();
    t.advance(STATEMENT_TTL_MS - 60_000);
    await t.claim();
    t.advance(60_000);
    await t.queue.sweep();
    expect(t.ends).toEqual([{ ok: false, failure: "expired" }]);
  });

  it("an invalid output counts as a failed attempt", async () => {
    const t = setup();
    const job = await t.enqueue();
    await t.claim();
    expect(await t.queue.complete(job.id, "reader-1", {})).toBe("invalid_output");
    expect(await t.store.find(job.id)).toMatchObject({ status: "queued", attempts: 1 });
    expect(t.ends).toEqual([]);
  });

  it("other failures retry until the third attempt, at once when the answer was wrong and after a while when the PC was", async () => {
    const t = setup();
    const wrong = await t.enqueue();
    await t.claim();
    await t.queue.fail(wrong.id, "reader-1", "cut_off");
    expect((await t.claim())?.id).toBe(wrong.id);
    await t.queue.cancel("statement_read", wrong.subjectId);
    const job = await t.enqueue();
    for (const waitMs of [30_000, 300_000, 0]) {
      expect((await t.claim())?.id).toBe(job.id);
      expect(await t.queue.fail(job.id, "reader-1", "model_unavailable")).toBe("ok");
      if (waitMs === 0) break;
      t.advance(waitMs - 1);
      expect(await t.claim()).toBeNull();
      t.advance(1);
    }
    expect(t.ends).toEqual([{ ok: false, failure: "attempts" }]);
  });

  it("does not make a person who asks wait for a PC in trouble: only what nobody waits for is left for later", async () => {
    const t = setup();
    await t.enqueue("line_proposal", "line-1");
    for (let attempt = 1; attempt <= 3; attempt += 1) await t.queue.fail((await t.claim())!.id, "reader-1", "model_unavailable");
    expect(t.ends).toEqual([{ ok: false, failure: "attempts" }]);
    await t.enqueue("line_proposal", "auto:line-2");
    await t.queue.fail((await t.claim())!.id, "reader-1", "model_unavailable");
    expect(await t.claim()).toBeNull();
  });

  it("refused and unreadable are final", async () => {
    const t = setup();
    const refused = await t.enqueue();
    await t.claim();
    expect(await t.queue.fail(refused.id, "reader-1", "refused")).toBe("ok");
    const unreadable = await t.enqueue();
    await t.claim();
    expect(await t.queue.fail(unreadable.id, "reader-1", "unreadable")).toBe("ok");
    expect(t.ends).toEqual([
      { ok: false, failure: "refused" },
      { ok: false, failure: "unreadable" },
    ]);
    expect((await t.store.find(refused.id))?.attempts).toBe(1);
  });

  it("an answer a little late counts while nobody has given the job back (LH-082)", async () => {
    const t = setup();
    const late = await t.enqueue();
    await t.claim();
    t.advance(121_000);
    expect(await t.queue.complete(late.id, "reader-1", reading)).toBe("ok");
    const lost = await t.enqueue();
    await t.claim();
    t.advance(121_000);
    await t.queue.sweep();
    expect(await t.queue.complete(lost.id, "reader-1", reading)).toBe("lease_lost");
  });

  it("drops from an answer the characters the database refuses instead of losing it (LH-082)", async () => {
    const t = setup();
    const job = await t.enqueue("line_proposal");
    await t.claim();
    const reason = `An invented${String.fromCharCode(0)} reason ${String.fromCharCode(0xd83d)}`;
    expect(await t.queue.complete(job.id, "reader-1", { optionId: "c1", reason, ruleText: "", source: "local", externalPending: false })).toBe("ok");
    expect(t.ends[0]).toMatchObject({ ok: true, output: { reason: "An invented reason \ufffd" } });
  });

  it("a second worker cannot complete a job it does not hold", async () => {
    const t = setup();
    const job = await t.enqueue();
    await t.claim("reader-1");
    expect(await t.queue.complete(job.id, "reader-2", reading)).toBe("lease_lost");
    expect(await t.queue.fail(job.id, "reader-2", "internal")).toBe("lease_lost");
    expect(await t.queue.heartbeat(job.id, "reader-2")).toBe(false);
    expect((await t.store.find(job.id))?.status).toBe("claimed");
  });

  it("held finds a job by its id only while this worker holds its lease", async () => {
    const t = setup();
    const job = await t.enqueue();
    expect(await t.queue.held(job.id, "reader-1")).toBeNull();
    await t.claim("reader-1");
    expect(await t.queue.held(job.id, "reader-1")).toMatchObject({ id: job.id, kind: "statement_read", status: "claimed" });
    expect(await t.queue.held(job.id, "reader-2")).toBeNull();
    expect(await t.queue.held("00000000-0000-0000-0000-000000000000", "reader-1")).toBeNull();
    t.advance(120_000);
    expect(await t.queue.held(job.id, "reader-1")).toBeNull();
    // Taken again and finished: an ended job is held by nobody.
    await t.claim("reader-1");
    expect(await t.queue.complete(job.id, "reader-1", reading)).toBe("ok");
    expect(await t.queue.held(job.id, "reader-1")).toBeNull();
  });

  it("waitFor resolves with the output and the queue keeps none", async () => {
    const t = setup();
    const job = await t.enqueue();
    const waiting = t.queue.waitFor(job.id, 10_000);
    await t.claim();
    expect(await t.queue.complete(job.id, "reader-1", reading)).toBe("ok");
    expect(await waiting).toEqual({ ok: true, output: reading });
    const row = await t.store.find(job.id);
    expect(row).toMatchObject({ status: "done", payload: null, failure: null });
    expect(JSON.stringify(row)).not.toContain("Test shop");
  });

  it("waitFor ends the job as expired on timeout", async () => {
    const t = setup();
    const job = await t.enqueue();
    expect(await t.queue.waitFor(job.id, 5)).toEqual({ ok: false, failure: "expired" });
    expect(t.ends).toEqual([{ ok: false, failure: "expired" }]);
    expect(await t.store.find(job.id)).toMatchObject({ status: "failed", failure: "expired" });
  });

  it("cancel ends the job without calling onEnd", async () => {
    const t = setup();
    const job = await t.enqueue("statement_read", "subject-x");
    const waiting = t.queue.waitFor(job.id, 10_000);
    await t.claim();
    await t.queue.cancel("statement_read", "subject-x");
    expect(await waiting).toEqual({ ok: false, failure: "cancelled" });
    expect(t.ends).toEqual([]);
    expect(await t.queue.activeFor("statement_read", "subject-x")).toBeNull();
    expect(await t.queue.complete(job.id, "reader-1", reading)).toBe("lease_lost");
  });

  it("online is true for 60 s after a claim", async () => {
    const t = setup();
    expect(await t.queue.online()).toBe(false);
    await t.claim();
    t.advance(59_000);
    expect(await t.queue.online()).toBe(true);
    t.advance(2_000);
    expect(await t.queue.online()).toBe(false);
  });

  it("a heartbeat keeps the reader online", async () => {
    const t = setup();
    const job = await t.enqueue();
    await t.claim();
    t.advance(59_000);
    expect(await t.queue.heartbeat(job.id, "reader-1", { page: 2, pages: 5 })).toBe(true);
    expect(await t.store.find(job.id)).toMatchObject({ progressPage: 2, progressPages: 5 });
    t.advance(41_000);
    expect(await t.queue.online()).toBe(true);
    t.advance(60_000);
    await t.queue.sweep();
    expect((await t.store.find(job.id))?.status).toBe("claimed");
  });

  it("a job whose settling throws stays claimed", async () => {
    let broken = true;
    const t = setup(async () => {
      if (broken) throw new Error("settle failed");
    });
    const job = await t.enqueue();
    await t.claim();
    await expect(t.queue.complete(job.id, "reader-1", reading)).rejects.toThrow("settle failed");
    expect((await t.store.find(job.id))?.status).toBe("claimed");
    broken = false;
    expect(await t.queue.complete(job.id, "reader-1", reading)).toBe("ok");
    expect((await t.store.find(job.id))?.status).toBe("done");
  });

  it("an idle claim returns as soon as a job is enqueued", async () => {
    const t = setup();
    const started = Date.now();
    const pending = t.queue.claim({ workerId: "reader-1", kinds: ["statement_read"], waitMs: 25_000 });
    await new Promise((resolve) => setTimeout(resolve, 5));
    const job = await t.enqueue();
    expect((await pending)?.id).toBe(job.id);
    expect(Date.now() - started).toBeLessThan(2_000);
  });

  it("an idle claim gives up after waitMs", async () => {
    vi.useFakeTimers();
    try {
      const t = setup();
      const pending = t.queue.claim({ workerId: "reader-1", kinds: ["statement_read"], waitMs: 12_000 });
      await vi.advanceTimersByTimeAsync(12_001);
      expect(await pending).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it("two claims at once take different jobs", async () => {
    const t = setup();
    await t.enqueue();
    await t.enqueue();
    const [a, b] = await Promise.all([t.claim("reader-1"), t.claim("reader-2")]);
    expect(a && b && a.id !== b.id).toBe(true);
  });

  it("an active job of the same kind and subject cannot be inserted twice", async () => {
    const t = setup();
    await t.enqueue("statement_read", "subject-dup");
    await expect(t.enqueue("statement_read", "subject-dup")).rejects.toThrow();
  });

  it("of an answer and an expiry at the same time, only one end runs onEnd (review M5)", async () => {
    let release: () => void = () => {};
    const ends: WorkerJobOutcome[] = [];
    const t = setup(async (_job, outcome) => {
      ends.push(outcome);
      if (outcome.ok) await new Promise<void>((resolve) => { release = resolve; });
    });
    const job = await t.queue.enqueue({ businessId: "business-test", kind: "statement_read", subjectId: "subject-race", ttlMs: 10_000 });
    await t.claim();
    const completing = t.queue.complete(job.id, "reader-1", reading);
    await vi.waitFor(() => expect(ends).toHaveLength(1));
    // While the answer is being settled the job runs past its time: the sweep and a timed-out wait leave it alone.
    t.advance(11_000);
    await t.queue.sweep();
    expect(await t.queue.waitFor(job.id, 5)).toEqual({ ok: false, failure: "expired" });
    await t.queue.cancel("statement_read", "subject-race");
    release();
    expect(await completing).toBe("ok");
    expect(ends).toEqual([{ ok: true, output: reading }]);
    expect(await t.store.find(job.id)).toMatchObject({ status: "done", failure: null, workerId: "reader-1" });
  });

  it("of an expiry and a late answer, the answer finds the job taken and onEnd runs once (review M5)", async () => {
    let release: () => void = () => {};
    const ends: WorkerJobOutcome[] = [];
    const t = setup(async (_job, outcome) => {
      ends.push(outcome);
      if (!outcome.ok) await new Promise<void>((resolve) => { release = resolve; });
    });
    const job = await t.queue.enqueue({ businessId: "business-test", kind: "statement_read", subjectId: "subject-late", ttlMs: 60_000 });
    await t.claim();
    t.advance(60_000);
    const sweeping = t.queue.sweep();
    await vi.waitFor(() => expect(ends).toHaveLength(1));
    expect(await t.queue.complete(job.id, "reader-1", reading)).toBe("lease_lost");
    release();
    await sweeping;
    expect(ends).toEqual([{ ok: false, failure: "expired" }]);
    expect(await t.store.find(job.id)).toMatchObject({ status: "failed", failure: "expired" });
  });

  it("an end left half way by a process that stopped can be ended again once its settling time runs out", async () => {
    const t = setup(async () => {
      throw new Error("settle failed");
    });
    const job = await t.queue.enqueue({ businessId: "business-test", kind: "statement_read", subjectId: "subject-crash", ttlMs: STATEMENT_TTL_MS });
    // As if a process took the end and stopped: the job carries a settling id the reader cannot have.
    const taken = await t.store.update(
      { ...job, status: "claimed", workerId: "app:settle:gone", leaseUntil: new Date(Date.parse(job.createdAt) + SETTLE_LEASE_MS).toISOString(), updatedAt: new Date(Date.parse(job.createdAt) + 1).toISOString() },
      job,
    );
    expect(taken).not.toBeNull();
    t.advance(SETTLE_LEASE_MS - 1);
    await t.queue.sweep();
    expect((await t.store.find(job.id))?.workerId).toBe("app:settle:gone");
    t.advance(1);
    await t.queue.sweep();
    expect(await t.store.find(job.id)).toMatchObject({ status: "queued", workerId: null });
  });

  it("a claim sweeps at most once every few seconds (review B7)", async () => {
    let clock = Date.parse("2026-12-01T09:00:00.000Z");
    const store = createMemoryWorkerJobStore();
    let sweeps = 0;
    const counted: WorkerJobStore = { ...store, listStale: (at) => { sweeps += 1; return store.listStale(at); } };
    const queue = createWorkerQueue(counted, { now: () => new Date(clock) });
    const claim = () => queue.claim({ workerId: "reader-1", kinds: ["statement_read"], waitMs: 0 });
    await claim();
    await claim();
    clock += SWEEP_EVERY_MS - 1;
    await claim();
    expect(sweeps).toBe(1);
    clock += 1;
    await claim();
    expect(sweeps).toBe(2);
    // Asked for directly (the invoice screen), it always sweeps.
    await queue.sweep();
    expect(sweeps).toBe(3);
  });

  describe("two app processes over one store (review M4)", () => {
    function twoProcesses() {
      let clock = Date.parse("2026-12-01T09:00:00.000Z");
      const store = createMemoryWorkerJobStore();
      const options = { now: () => new Date(clock), waitPollMs: 5 };
      return {
        store,
        // Each with its own memory, as two processes have.
        a: createWorkerQueue(store, { ...options, state: createWorkerQueueState() }),
        b: createWorkerQueue(store, { ...options, state: createWorkerQueueState() }),
        advance(ms: number) {
          clock += ms;
        },
      };
    }
    const proposal = { optionId: "heading-1", reason: "Invented reason", ruleText: "", source: "local" as const, externalPending: false };

    it("the reader heard by one process is online in the other", async () => {
      const p = twoProcesses();
      expect(await p.b.online()).toBe(false);
      await p.a.claim({ workerId: "reader-1", kinds: ["line_proposal"], waitMs: 0 });
      expect(await p.b.online()).toBe(true);
      p.advance(60_000);
      expect(await p.b.online()).toBe(false);
    });

    it("a proposal answered through one process reaches the request waiting in the other, once", async () => {
      const p = twoProcesses();
      const job = await p.b.enqueue({ businessId: "business-test", kind: "line_proposal", subjectId: "line-1", payload: { note: "made up" }, ttlMs: PROPOSAL_WAIT_MS });
      const waiting = p.b.waitFor(job.id, 10_000);
      const claimed = await p.a.claim({ workerId: "reader-1", kinds: ["line_proposal"], waitMs: 0 });
      expect(claimed?.id).toBe(job.id);
      expect(await p.a.complete(job.id, "reader-1", proposal)).toBe("ok");
      const outcome = await waiting;
      expect(outcome.ok).toBe(true);
      expect(outcome.ok && outcome.output).toMatchObject({ optionId: "heading-1", source: "local" });
      // Handed over once: the answer leaves the store.
      expect(await p.store.find(job.id)).toMatchObject({ status: "done", payload: null, result: null });
      expect(await p.b.waitFor(job.id, 10)).toEqual({ ok: false, failure: "missing" });
    });

    it("a wait that times out in one process does not end a job the other one completed", async () => {
      const p = twoProcesses();
      const job = await p.b.enqueue({ businessId: "business-test", kind: "line_proposal", subjectId: "line-2", payload: { note: "made up" }, ttlMs: PROPOSAL_WAIT_MS });
      await p.a.claim({ workerId: "reader-1", kinds: ["line_proposal"], waitMs: 0 });
      expect(await p.a.complete(job.id, "reader-1", proposal)).toBe("ok");
      // B's wait starts after the end: it reads the answer from the store instead of calling the job expired.
      const outcome = await p.b.waitFor(job.id, 5);
      expect(outcome.ok).toBe(true);
      expect((await p.store.find(job.id))?.status).toBe("done");
    });

    it("an answer nobody comes for leaves the store after a short while", async () => {
      const p = twoProcesses();
      const job = await p.b.enqueue({ businessId: "business-test", kind: "line_proposal", subjectId: "line-3", payload: { note: "made up" }, ttlMs: PROPOSAL_WAIT_MS });
      await p.a.claim({ workerId: "reader-1", kinds: ["line_proposal"], waitMs: 0 });
      await p.a.complete(job.id, "reader-1", proposal);
      expect((await p.store.find(job.id))?.result).toMatchObject({ optionId: "heading-1" });
      p.advance(RESULT_KEEP_MS + 1);
      await p.b.sweep();
      expect((await p.store.find(job.id))?.result).toBeNull();
    });

    it("an invoice or statement answer is never kept in the store", async () => {
      const p = twoProcesses();
      const job = await p.b.enqueue({ businessId: "business-test", kind: "statement_read", subjectId: "statement-1", ttlMs: STATEMENT_TTL_MS });
      await p.a.claim({ workerId: "reader-1", kinds: ["statement_read"], waitMs: 0 });
      expect(await p.a.complete(job.id, "reader-1", reading)).toBe("ok");
      const row = await p.store.find(job.id);
      expect(row?.result ?? null).toBeNull();
      expect(JSON.stringify(row)).not.toContain("Test shop");
    });
  });
});
