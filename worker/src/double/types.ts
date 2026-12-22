// Shapes shared by the pieces of the double reading: two local models read each invoice, one after the other
// (they do not fit on the card together), a small fast one pairs the two readings, and everything is written
// down, without any content, for a data protection audit.
import type { InvoiceReading, PrivacyMode, WorkerFailure, WorkerJobKind } from "../contract.ts";
import type { LlmClient } from "../types.ts";

// ----------------------------------------------------------------- models

export type ReaderRole = "first" | "second";
/** The two local readers. Only one is on the card at a time. */
export interface ReaderPair {
  nameOf(role: ReaderRole): string;
  /** The one already loaded goes first: it saves a change of model per document. */
  order(): readonly [ReaderRole, ReaderRole];
  /**
   * Loads that model (the other one leaves the card first) and works with it. Throws LlmError("model_unavailable")
   * when it does not load; the other one can still be used.
   */
  use<T>(role: ReaderRole, work: (llm: LlmClient) => Promise<T>, signal?: AbortSignal): Promise<T>;
}

/** Two texts that may say the same with other words, spelling or order. */
export interface MatchQuestion {
  /** Header texts to compare: field name and what each reader copied. */
  fields: { field: string; a: string; b: string }[];
  /** Descriptions of the lines each reader copied, in order. */
  linesA: string[];
  linesB: string[];
}
export interface MatchAnswer {
  /** Fields whose two texts name the same thing. */
  same: string[];
  /** For each line of A, the index of its line in B, or null. No index twice. */
  lines: (number | null)[];
}
/** The small, fast local model. It only pairs texts: it never reads the paper, and amounts and dates are compared by code. */
export interface Matcher {
  readonly name: string;
  /** Null when it is not available: the pairs stay as code left them. */
  match(question: MatchQuestion, signal?: AbortSignal): Promise<MatchAnswer | null>;
}

// ------------------------------------------------------------------ audit

export type AuditStepKind =
  /** A model read the document. */
  | "read"
  /** A model copied the text of a photo. */
  | "copy_text"
  /** A model looked for private data; `hidden` says how many of each kind. */
  | "find_private"
  /** Clean text left this PC; `packets` names it in the egress ledger. */
  | "send"
  /** The readings were paired and compared. */
  | "compare"
  /** One test on the fields that differed. */
  | "recheck";
/** One thing done with a document. Never any of its content: names of fields, kinds, counts and hashes only. */
export interface AuditStep {
  step: AuditStepKind;
  where: "local" | "external";
  /** Name of the model or service, or "program" for code. */
  by: string;
  startedAt: string;
  ms: number;
  ok: boolean;
  failure?: string;
  /** Kinds of private data hidden (PERSONA, CUENTA…) and how many different values of each. */
  hidden?: Record<string, number>;
  packets?: { id: string; sha256: string }[];
  /** Field names this step was about, as in the contract's warnings. */
  fields?: string[];
  /** compare and recheck: the fields it left settled. */
  settled?: string[];
}
export interface AuditOutcome {
  result: "ok" | "failed" | "not_delivered";
  failure: WorkerFailure | null;
  /** Fields left for the person to choose. */
  forPerson: string[];
}
/** What was done with one job. The steps are kept until `close`, which writes the record; neither throws nor waits. */
export interface JobAudit {
  step(step: AuditStep): void;
  close(outcome: AuditOutcome): void;
}
export interface AuditJob {
  jobId: string;
  kind: WorkerJobKind;
  attempt: number;
  privacy: PrivacyMode;
  /** The app's opaque code of the business; null when it did not send one. */
  scope: string | null;
}
export interface AuditDocument {
  sha256: string;
  bytes: number;
  mimeType: string;
}
export interface AuditTrail {
  open(job: AuditJob): JobAudit & { document(file: AuditDocument): void };
}

// ---------------------------------------------------------------- reading

/** Fields the person has to choose, from the reading that is about to be delivered. */
export const fieldsForPerson = (reading: Pick<InvoiceReading, "crossCheck">) => (reading.crossCheck?.choices ?? []).map((choice) => choice.field);
