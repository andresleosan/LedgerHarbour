import { randomUUID } from "node:crypto";

import { describe, expect, it } from "vitest";

import type { WorkerJob, WorkerJobStore } from "@/modules/worker/queue";
import type { WorkerJobKind } from "@/modules/worker/contract";

const T0 = Date.parse("2026-12-01T09:00:00.000Z");
const at = (ms: number) => new Date(T0 + ms);
let counter = 0;

export function makeJob(overrides: Partial<WorkerJob> & { kind?: WorkerJobKind } = {}): WorkerJob {
  counter += 1;
  return {
    id: `job-${counter}-${Math.random().toString(36).slice(2, 8)}`,
    businessId: "business-test",
    kind: "statement_read",
    subjectId: `subject-${counter}`,
    status: "queued",
    attempts: 0,
    payload: null,
    failure: null,
    workerId: null,
    leaseUntil: null,
    progressPage: null,
    progressPages: null,
    createdAt: at(0).toISOString(),
    updatedAt: at(0).toISOString(),
    expiresAt: at(86_400_000).toISOString(),
    ...overrides,
  };
}

/** The store contract, shared by the memory store and the PostgreSQL one (task 4). */
export function storeSuite(name: string, create: () => WorkerJobStore | Promise<WorkerJobStore>) {
  describe(`worker job store: ${name}`, () => {
    it("claims by priority, then by age", async () => {
      const store = await create();
      const statement = await store.insert(makeJob({ kind: "statement_read" }));
      const oldInvoice = await store.insert(makeJob({ kind: "invoice_read", createdAt: at(1_000).toISOString() }));
      const newInvoice = await store.insert(makeJob({ kind: "invoice_read", createdAt: at(2_000).toISOString() }));
      const proposal = await store.insert(makeJob({ kind: "line_proposal", createdAt: at(3_000).toISOString() }));
      const kinds = ["line_proposal", "invoice_read", "statement_read"] as const;
      const order = [];
      for (let i = 0; i < 5; i += 1) order.push((await store.claimNext(kinds, "reader-1", at(10_000), 120_000))?.id ?? null);
      expect(order).toEqual([proposal.id, oldInvoice.id, newInvoice.id, statement.id, null]);
    });

    it("takes automatic line proposals last, after a person's proposal and every reading, even when older (LH-082)", async () => {
      const store = await create();
      const automatic = await store.insert(makeJob({ kind: "line_proposal", subjectId: "auto:movement-old" }));
      const statement = await store.insert(makeJob({ kind: "statement_read", createdAt: at(1_000).toISOString() }));
      const invoice = await store.insert(makeJob({ kind: "invoice_read", createdAt: at(2_000).toISOString() }));
      const person = await store.insert(makeJob({ kind: "line_proposal", createdAt: at(3_000).toISOString() }));
      const kinds = ["line_proposal", "invoice_read", "statement_read"] as const;
      // Counted the same way: a person's question has no automatic one ahead of it.
      expect((await store.countAhead(at(10_000))).get(person.id)).toBe(0);
      expect((await store.countAhead(at(10_000))).get(automatic.id)).toBe(3);
      const order = [];
      for (let i = 0; i < 5; i += 1) order.push((await store.claimNext(kinds, "reader-1", at(10_000), 120_000))?.id ?? null);
      expect(order).toEqual([person.id, invoice.id, statement.id, automatic.id, null]);
    });

    it("claims only the kinds asked for and never an expired job", async () => {
      const store = await create();
      await store.insert(makeJob({ kind: "line_proposal" }));
      await store.insert(makeJob({ kind: "statement_read", expiresAt: at(5_000).toISOString() }));
      expect(await store.claimNext(["statement_read"], "reader-1", at(6_000), 120_000)).toBeNull();
    });

    it("counts an attempt and sets the lease on claim", async () => {
      const store = await create();
      const job = await store.insert(makeJob());
      const claimed = await store.claimNext(["statement_read"], "reader-1", at(1_000), 120_000);
      expect(claimed).toMatchObject({ id: job.id, status: "claimed", attempts: 1, workerId: "reader-1", leaseUntil: at(121_000).toISOString() });
      expect((await store.find(job.id))?.attempts).toBe(1);
    });

    it("two claims at once take different jobs", async () => {
      const store = await create();
      await store.insert(makeJob());
      await store.insert(makeJob());
      const [a, b] = await Promise.all([
        store.claimNext(["statement_read"], "reader-1", at(1_000), 120_000),
        store.claimNext(["statement_read"], "reader-2", at(1_000), 120_000),
      ]);
      expect(a && b && a.id !== b.id).toBe(true);
    });

    it("an active job of the same kind and subject cannot be inserted twice", async () => {
      const store = await create();
      const first = await store.insert(makeJob({ subjectId: "same" }));
      await expect(store.insert(makeJob({ subjectId: "same" }))).rejects.toThrow();
      await store.insert(makeJob({ subjectId: "same", kind: "invoice_read" }));
      await store.update({ ...first, status: "done", updatedAt: at(1).toISOString() }, first);
      await store.insert(makeJob({ subjectId: "same" }));
      expect((await store.findActive("statement_read", "same"))?.id).not.toBe(first.id);
    });

    it("updates only when status, attempts and updatedAt still match", async () => {
      const store = await create();
      const job = await store.insert(makeJob());
      const next = { ...job, failure: "x", status: "failed" as const, updatedAt: at(5).toISOString() };
      expect(await store.update(next, { ...job, updatedAt: at(1).toISOString() })).toBeNull();
      expect(await store.update(next, job)).toMatchObject({ status: "failed" });
      expect(await store.update(next, job)).toBeNull();
      expect(await store.findActive("statement_read", job.subjectId)).toBeNull();
    });

    it("refuses an update when another hand holds the job (a different workerId)", async () => {
      const store = await create();
      const job = await store.insert(makeJob());
      const claimed = (await store.claimNext(["statement_read"], "reader-1", at(1_000), 120_000))!;
      const settling = { ...claimed, workerId: "app:settle:one" };
      expect(await store.update(settling, claimed)).toMatchObject({ workerId: "app:settle:one" });
      // Same status, attempts and updatedAt, but the job is no longer the reader's: a second end loses.
      expect(await store.update({ ...claimed, workerId: "app:settle:two" }, claimed)).toBeNull();
      expect((await store.find(job.id))?.workerId).toBe("app:settle:one");
    });

    it("keeps the readers' last signal, never moving it back", async () => {
      const store = await create();
      await store.markSeen("reader-x", at(1_000));
      await store.markSeen("reader-y", at(3_000));
      await store.markSeen("reader-x", at(2_000));
      const last = await store.lastSeen();
      expect(last && last.getTime() >= at(3_000).getTime()).toBe(true);
    });

    it("keeps a proposal's answer on its ended job until it is dropped", async () => {
      const store = await create();
      const job = await store.insert(makeJob({ kind: "line_proposal", payload: { note: "invented" } }));
      const ended = await store.update({ ...job, status: "done", payload: null, result: { optionId: "o-1" }, updatedAt: at(10).toISOString() }, job);
      expect(ended?.result).toEqual({ optionId: "o-1" });
      expect((await store.find(job.id))?.result).toEqual({ optionId: "o-1" });
      await store.dropResults(at(10), at(10));
      expect((await store.find(job.id))?.result).toEqual({ optionId: "o-1" });
      await store.dropResults(at(11), at(0));
      expect((await store.find(job.id))?.result ?? null).toBeNull();
    });

    it("keeps an automatic proposal's answer longer, lists it for its business only, and forgets it when told", async () => {
      const store = await create();
      const job = await store.insert(makeJob({ kind: "line_proposal", subjectId: "auto:line-1", payload: { note: "invented" } }));
      const person = await store.insert(makeJob({ kind: "line_proposal", subjectId: "line-2" }));
      await store.update({ ...job, status: "done", payload: null, result: { note: "answer" }, updatedAt: at(10).toISOString() }, job);
      await store.dropResults(at(1_000), at(10));
      expect(await store.autoProposals(job.businessId)).toEqual([{ subjectId: "auto:line-1", status: "done", attempts: 0, result: { note: "answer" }, updatedAt: at(10).toISOString() }]);
      expect(await store.autoProposals(randomUUID())).toEqual([]);
      await store.forgetAutoProposals(job.businessId, [person.subjectId, "auto:line-1"]);
      // Emptied, but still there: a line is asked about once.
      expect((await store.autoProposals(job.businessId)).map((item) => item.result)).toEqual([null]);
    });

    it("counts the jobs taken before a queued one, and nothing else", async () => {
      const store = await create();
      await store.insert(makeJob({ kind: "statement_read" }));
      await store.claimNext(["statement_read"], "reader-1", at(1_000), 120_000);
      const olderInvoice = await store.insert(makeJob({ kind: "invoice_read", createdAt: at(2_000).toISOString() }));
      const mine = await store.insert(makeJob({ kind: "invoice_read", createdAt: at(3_000).toISOString() }));
      await store.insert(makeJob({ kind: "line_proposal", createdAt: at(4_000).toISOString() }));
      await store.insert(makeJob({ kind: "invoice_read", createdAt: at(5_000).toISOString() }));
      await store.insert(makeJob({ kind: "statement_read", createdAt: at(1_500).toISOString() }));
      await store.insert(makeJob({ kind: "invoice_read", createdAt: at(1_800).toISOString(), expiresAt: at(9_000).toISOString() }));
      // The claimed statement, the older invoice and the proposal (it jumps the line); not the later invoice, the
      // queued statement or the expired invoice.
      expect((await store.countAhead(at(10_000))).get(mine.id)).toBe(3);
      expect((await store.countAhead(at(10_000))).get(olderInvoice.id)).toBe(2);
      // A lease that ran out no longer counts.
      expect((await store.countAhead(at(200_000))).get(mine.id)).toBe(2);
    });

    it("gives each business its turn, and a statement that has waited half an hour goes with the invoices (LH-082)", async () => {
      const store = await create();
      const invoice = (businessId: string, ms: number) => store.insert(makeJob({ kind: "invoice_read", businessId, createdAt: at(ms).toISOString() }));
      const batch = [await invoice("business-test", 1), await invoice("business-test", 2), await invoice("business-test", 3)];
      const other = [await invoice("business-other", 10), await invoice("business-other", 11)];
      const statement = await store.insert(makeJob({ kind: "statement_read", businessId: "business-other", createdAt: at(12).toISOString() }));
      const ahead = await store.countAhead(at(1_000));
      expect([...batch, ...other, statement].map((job) => ahead.get(job.id))).toEqual([0, 2, 4, 1, 3, 5]);
      const take = async (ms: number) => (await store.claimNext(["invoice_read", "statement_read"], "reader-1", at(ms), 120_000))?.id;
      expect([await take(1_000), await take(2_000), await take(3_000)]).toEqual([batch[0].id, other[0].id, batch[1].id]);
      const later = await invoice("business-other", 20 * 60_000);
      expect([await take(31 * 60_000), await take(32 * 60_000), await take(33 * 60_000), await take(34 * 60_000)]).toEqual([other[1].id, batch[2].id, statement.id, later.id]);
    });

    it("does not hand over a job before the time it waits until", async () => {
      const store = await create();
      const job = await store.insert(makeJob({ leaseUntil: at(30_000).toISOString() }));
      expect(await store.claimNext(["statement_read"], "reader-1", at(29_000), 120_000)).toBeNull();
      expect((await store.countAhead(at(29_000))).get(job.id)).toBe(0);
      expect((await store.claimNext(["statement_read"], "reader-1", at(30_000), 120_000))?.id).toBe(job.id);
    });

    it("names what one business still has waiting or being read, of one kind, and nothing else", async () => {
      const store = await create();
      const taken = await store.insert(makeJob({ kind: "line_proposal" }));
      await store.claimNext(["line_proposal"], "reader-1", at(0), 120_000);
      const queued = await store.insert(makeJob({ kind: "line_proposal" }));
      await store.insert(makeJob({ kind: "line_proposal", expiresAt: at(10).toISOString() }));
      await store.insert(makeJob({ kind: "line_proposal", businessId: "business-other" }));
      await store.insert(makeJob({ kind: "invoice_read" }));
      expect((await store.activeSubjects("line_proposal", "business-test", at(1_000))).sort()).toEqual([taken.subjectId, queued.subjectId].sort());
    });

    it("lists claimed jobs whose lease ran out and active jobs past expiresAt", async () => {
      const store = await create();
      const leased = await store.insert(makeJob());
      const old = await store.insert(makeJob({ createdAt: at(1).toISOString(), expiresAt: at(10_000).toISOString() }));
      await store.insert(makeJob({ kind: "invoice_read" }));
      await store.claimNext(["statement_read"], "reader-1", at(0), 120_000);
      expect(await store.listStale(at(5_000))).toEqual([]);
      const ids = (await store.listStale(at(130_000))).map((job) => job.id).sort();
      expect(ids).toEqual([leased.id, old.id].sort());
    });
  });
}
