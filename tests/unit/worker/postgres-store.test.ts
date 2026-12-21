import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { createTestDatabase } from "../../../src/db/test-database";
import type { Database } from "../../../src/db/client";
import { createPostgresWorkerJobStore } from "../../../src/modules/worker/postgres-store";
import { WorkerJobConflictError } from "../../../src/modules/worker/queue";
import { makeJob, storeSuite } from "./store-suite";

// LH-082: the queue in PostgreSQL keeps the same contract as the memory store. Invented business and jobs.
let database: Awaited<ReturnType<typeof createTestDatabase>> | undefined;

beforeAll(async () => {
  database = await createTestDatabase();
  await database.execute("INSERT INTO businesses (id, name, normalized_search_name, status, is_active) VALUES ('business-test', 'Invented Ltd', 'invented ltd', 'pending', false)");
}, 60_000);

afterAll(async () => {
  await database?.close();
});

const store = () => createPostgresWorkerJobStore(database!.db as unknown as Database);

// Each case starts from an empty queue, like a new memory store (the test role may delete; the app's may not).
storeSuite("pglite", async () => {
  await database!.execute("DELETE FROM worker_jobs");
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
});
