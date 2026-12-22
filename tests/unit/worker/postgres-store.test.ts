import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { createTestDatabase } from "../../../src/db/test-database";
import type { Database } from "../../../src/db/client";
import { createPostgresWorkerJobStore } from "../../../src/modules/worker/postgres-store";
import { createWorkerQueue, createWorkerQueueState, PROPOSAL_WAIT_MS, WorkerJobConflictError } from "../../../src/modules/worker/queue";
import { makeJob, storeSuite } from "./store-suite";

// LH-082: the queue in PostgreSQL keeps the same contract as the memory store. Invented business and jobs.
let database: Awaited<ReturnType<typeof createTestDatabase>> | undefined;

beforeAll(async () => {
  database = await createTestDatabase();
  await database.execute("INSERT INTO businesses (id, name, normalized_search_name, status, is_active) VALUES ('business-test', 'Invented Ltd', 'invented ltd', 'pending', false), ('business-other', 'Invented Two Ltd', 'invented two ltd', 'pending', false)");
}, 60_000);

afterAll(async () => {
  await database?.close();
});

const store = () => createPostgresWorkerJobStore(database!.db as unknown as Database);

// Each case starts from an empty queue, like a new memory store (the test role may delete; the app's may not).
storeSuite("pglite", async () => {
  await database!.execute("DELETE FROM worker_jobs");
  await database!.execute("DELETE FROM worker_readers");
  return store();
});

describe("worker job store: pglite only", () => {
  it("says a second active job is a conflict", async () => {
    await store().insert(makeJob({ subjectId: "conflict" }));
    await expect(store().insert(makeJob({ subjectId: "conflict" }))).rejects.toBeInstanceOf(WorkerJobConflictError);
  });

  it("a payload cannot stay on an ended job", async () => {
    const job = await store().insert(makeJob({ kind: "line_proposal", payload: { line: "invented" } }));
    await expect(database!.execute(`UPDATE worker_jobs SET status = 'done' WHERE id = '${job.id}'`)).rejects.toThrow(/worker_jobs_payload_check/);
    expect(await store().update({ ...job, status: "done", payload: null, updatedAt: new Date(Date.parse(job.updatedAt) + 1).toISOString() }, job)).toMatchObject({ status: "done", payload: null });
  });

  it("an answer cannot be kept on a job that is not a finished line proposal", async () => {
    const job = await store().insert(makeJob({ kind: "statement_read" }));
    await expect(database!.execute(`UPDATE worker_jobs SET status = 'done', result = '{"x":1}' WHERE id = '${job.id}'`)).rejects.toThrow(/worker_jobs_result_check/);
  });
});

describe("two app processes over PostgreSQL (review M4)", () => {
  it("see the same reader and hand a proposal's answer from the process that heard it to the one that waits", async () => {
    await database!.execute("DELETE FROM worker_jobs");
    await database!.execute("DELETE FROM worker_readers");
    // Each queue has its own memory, as two processes have; they share only the database.
    const a = createWorkerQueue(store(), { state: createWorkerQueueState(), waitPollMs: 20 });
    const b = createWorkerQueue(store(), { state: createWorkerQueueState(), waitPollMs: 20 });
    expect(await b.online()).toBe(false);
    const job = await b.enqueue({ businessId: "business-test", kind: "line_proposal", subjectId: "line-pg", payload: { note: "made up" }, ttlMs: PROPOSAL_WAIT_MS });
    const waiting = b.waitFor(job.id, 10_000);
    expect((await a.claim({ workerId: "reader-1", kinds: ["line_proposal"], waitMs: 0 }))?.id).toBe(job.id);
    expect(await b.online()).toBe(true);
    const answer = { optionId: "heading-1", reason: "Invented reason", ruleText: "", source: "local", externalPending: false };
    expect(await a.complete(job.id, "reader-1", answer)).toBe("ok");
    expect(await waiting).toEqual({ ok: true, output: answer });
    expect(await store().find(job.id)).toMatchObject({ status: "done", payload: null, result: null });
  });
});
