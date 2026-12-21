import { describe, expect, it, vi } from "vitest";

import {
  createMemoryWorkerJobStore,
  createWorkerQueue,
  STATEMENT_TTL_MS,
  type WorkerJobEnd,
  type WorkerJobOutcome,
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

  it("other failures retry until the third attempt", async () => {
    const t = setup();
    const job = await t.enqueue();
    for (let i = 0; i < 3; i += 1) {
      await t.claim();
      expect(await t.queue.fail(job.id, "reader-1", "model_unavailable")).toBe("ok");
    }
    expect(t.ends).toEqual([{ ok: false, failure: "attempts" }]);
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
    expect(t.queue.online()).toBe(false);
    await t.claim();
    t.advance(59_000);
    expect(t.queue.online()).toBe(true);
    t.advance(2_000);
    expect(t.queue.online()).toBe(false);
  });

  it("a heartbeat keeps the reader online", async () => {
    const t = setup();
    const job = await t.enqueue();
    await t.claim();
    t.advance(59_000);
    expect(await t.queue.heartbeat(job.id, "reader-1", { page: 2, pages: 5 })).toBe(true);
    expect(await t.store.find(job.id)).toMatchObject({ progressPage: 2, progressPages: 5 });
    t.advance(41_000);
    expect(t.queue.online()).toBe(true);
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
});
