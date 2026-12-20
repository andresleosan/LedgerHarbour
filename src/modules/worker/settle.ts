import type { WorkerJobEnd } from "./queue";

/**
 * What the app does when a worker job ends, before the queue marks it done or failed. Throwing keeps the job claimed,
 * so a result is never lost with the app's side half written. Task 6 adds the `statement_read` case.
 */
export const settleWorkerJob: WorkerJobEnd = async () => {};
