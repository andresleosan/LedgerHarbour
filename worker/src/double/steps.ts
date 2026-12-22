import { LlmError, UnreadableDocumentError } from "../types.ts";
import type { AuditStep, JobAudit } from "./types.ts";

// Writing down what is done with a document, for the audit: what, who, when, how long and how it ended. Never its content.

/** Name of the local model in jobs that only one reads. */
export const LOCAL_MODEL = "local model";
/** What code does by itself. */
export const PROGRAM = "program";
/** The model that only copies the text of photos (see pipelines/independent.ts). */
export const INDEPENDENT = "independent reader";

/** A closed word for why a step failed: an error's own message could carry content. */
export const failureOf = (error: unknown) =>
  error instanceof LlmError ? error.reason : error instanceof UnreadableDocumentError ? "unreadable" : "internal";

type Known = Pick<AuditStep, "step" | "by"> & Partial<Omit<AuditStep, "step" | "by" | "startedAt" | "ms">>;

/** Does the work and writes its step, also when it fails. `more` adds what is only known at the end; it may say it failed. */
export async function recorded<T>(audit: JobAudit | null | undefined, step: Known, work: () => Promise<T>, more?: (result: T) => Partial<AuditStep>): Promise<T> {
  if (!audit) return work();
  const started = Date.now();
  const write = (end: Partial<AuditStep>) =>
    audit.step({ where: "local", ok: true, ...step, ...end, startedAt: new Date(started).toISOString(), ms: Date.now() - started });
  let result: T;
  try {
    result = await work();
  } catch (error) {
    write({ ok: false, failure: failureOf(error) });
    throw error;
  }
  write(more?.(result) ?? {});
  return result;
}
