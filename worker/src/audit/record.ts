// What one line of the audit history may hold. It is evidence about personal data, never a second store of
// it: every field is a hash, a number, a date, a code from a closed list or a name with a fixed shape. What does
// not fit is left out and counted, so the record says that something was missing.
import { createHash } from "node:crypto";
import { z } from "zod";
import { WORKER_FAILURES, WORKER_JOB_KINDS } from "../contract.ts";
import type { AuditDocument, AuditJob, AuditOutcome, AuditStep } from "../double/types.ts";
import { CODE_KINDS } from "../egress/codes.ts";

export const AUDIT_FORMAT = 1;

const LINE = String.raw`lines(?:\[\d{1,4}\](?:\.(?:description|quantity|net|gst))?)?`;
const PAGE = String.raw`pages(?:\[\d{1,4}\](?:\.(?:openingBalance|closingBalance|lines(?:\[\d{1,4}\](?:\.(?:date|description|amount|balance))?)?))?)?`;
/** The names of the contract's fields and nothing else: a supplier's name is not one of them. */
export const FIELD_NAME = new RegExp(
  "^(?:supplier|supplierGstNumber|invoiceNumber|invoiceDate|dueDate|subtotal|taxAmount|total|currencyReference|document" +
    `|paper(?:\\.(?:kind|payment))?|bankName|accountNumber|periodStart|periodEnd|openingBalance|closingBalance|optionId|${LINE}|${PAGE})$`,
);
/** Model or service: short, and only characters a model's name has. */
const MODEL_NAME = /^[A-Za-z0-9][A-Za-z0-9 ._:+()/-]{0,79}$/;
const CODE = /^[a-z]+(?:_[a-z]+){0,5}$/;
const SHA256 = /^[0-9a-f]{64}$/;

const sha = z.string().regex(SHA256);
const time = z.iso.datetime();
const count = z.int().min(0).max(1_000_000_000);
const fieldNames = z.array(z.string().max(60).regex(FIELD_NAME)).max(400);
const modelName = z.string().regex(MODEL_NAME);
const jobId = z.string().regex(/^[A-Za-z0-9_-]{1,64}$/);
const kind = z.enum(WORKER_JOB_KINDS);
const packet = z.strictObject({ id: z.uuid(), sha256: sha });

const HIDDEN_KINDS = [...CODE_KINDS, "OTRO"] as const;
const stepSchema = z.strictObject({
  step: z.enum(["read", "copy_text", "find_private", "send", "compare", "recheck"]),
  where: z.enum(["local", "external"]),
  by: modelName.nullable(),
  startedAt: time,
  ms: count,
  ok: z.boolean(),
  failure: z.string().max(40).regex(CODE).optional(),
  hidden: z.partialRecord(z.enum(HIDDEN_KINDS), count).optional(),
  packets: z.array(packet).max(400).optional(),
  fields: fieldNames.optional(),
  settled: fieldNames.optional(),
  /** Things of this step that had no place here and were left out. */
  omitted: count.optional(),
});
export type StepRecord = z.infer<typeof stepSchema>;

const settingsSchema = z.strictObject({
  mode: z.enum(["local", "hybrid"]),
  approval: z.enum(["each", "auto"]),
  responder: z.enum(["none", "codex"]),
  responderModel: modelName.nullable(),
  models: z.array(modelName).max(20),
});
/** The settings that decide what may leave this PC and who reads. */
export type AuditSettings = z.infer<typeof settingsSchema>;
const SETTING_NAMES = ["mode", "approval", "responder", "responderModel", "models"] as const;

export const PACKET_REASONS = ["line", "document", "doubtful_local", "withdrawn_local"] as const;

const bodySchema = z.discriminatedUnion("type", [
  z.strictObject({ type: z.literal("start"), settings: settingsSchema, changed: z.array(z.enum(SETTING_NAMES)).nullable() }),
  z.strictObject({ type: z.literal("stop") }),
  z.strictObject({
    type: z.literal("job"),
    jobId,
    kind,
    attempt: z.int().min(1).max(1000),
    privacy: z.enum(["local", "hybrid"]),
    scope: z.string().regex(/^[a-f0-9]{16,64}$/).nullable(),
    document: z.strictObject({ sha256: sha, bytes: count, mimeType: z.enum(["application/pdf", "image/jpeg"]) }).nullable(),
    /** Main local model of this kind of job when it ended. */
    model: modelName.nullable(),
    startedAt: time,
    steps: z.array(stepSchema).max(1000),
    /** Null when the reader stopped before the job ended. */
    outcome: z
      .strictObject({
        result: z.enum(["ok", "failed", "not_delivered"]),
        failure: z.enum(WORKER_FAILURES).nullable(),
        forPerson: fieldNames,
      })
      .nullable(),
    /** Steps, or things about the job, that could not be written down as they came. */
    omitted: count,
  }),
  /** Clean text that left this PC, one for each line of the egress ledger. */
  z.strictObject({
    type: z.literal("packet"),
    packetId: z.uuid(),
    sha256: sha,
    /** When it left; the record itself can be later. */
    leftAt: time,
    reason: z.enum(PACKET_REASONS),
    to: z.enum(["openai", "exchange_folder"]),
    approval: z.enum(["each", "auto"]),
  }),
  /** Written in place of a record that was not valid. */
  z.strictObject({ type: z.literal("incomplete"), of: z.enum(["start", "stop", "job", "packet"]), jobId: jobId.nullable(), kind: kind.nullable() }),
  /** The reader found the end of the history in a bad state and went on from the last good record. */
  z.strictObject({
    type: z.literal("recovered"),
    problem: z.enum(["torn", "damaged", "missing_tail", "head_mismatch"]),
    /** sha256 of the unreadable text, which stays in the file. */
    lost: sha.nullable(),
  }),
]);
export type AuditBody = z.infer<typeof bodySchema>;

const readerSchema = z.strictObject({
  version: z.string().regex(/^[0-9A-Za-z.+-]{1,40}$/),
  /** Commit of the folder the program was started from, when it is a git checkout. */
  commit: z.string().regex(/^[0-9a-f]{40,64}$/).nullable(),
  /** sha256 of the program file itself: says exactly which build ran. */
  program: sha.nullable(),
  contract: z.int(),
});
export type ReaderIdentity = z.infer<typeof readerSchema>;

const envelopeSchema = z.strictObject({
  v: z.literal(AUDIT_FORMAT),
  seq: z.int().min(1),
  at: time,
  workerId: z.string().regex(/^[a-z0-9-]{3,40}$/),
  reader: readerSchema,
  body: bodySchema,
  /** Hash of the record before this one; null in the first. */
  prev: sha.nullable(),
  hash: sha,
});
export type AuditRecord = z.infer<typeof envelopeSchema>;
export const parseRecord = (value: unknown): AuditRecord | null => envelopeSchema.safeParse(value).data ?? null;

/** JSON with its keys in order, so the same record always has the same text and the same hash. */
export function canonical(value: unknown): string {
  if (Array.isArray(value)) return "[" + value.map(canonical).join(",") + "]";
  if (value && typeof value === "object")
    return (
      "{" +
      Object.entries(value)
        .filter(([, item]) => item !== undefined)
        .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
        .map(([key, item]) => JSON.stringify(key) + ":" + canonical(item))
        .join(",") +
      "}"
    );
  return JSON.stringify(value);
}
export const sha256 = (text: string) => createHash("sha256").update(text, "utf8").digest("hex");
export function hashOf(record: Record<string, unknown>) {
  const rest = { ...record };
  delete rest.hash;
  return sha256(canonical(rest));
}

/** The record, or null when any part of it is not allowed. */
export function sealRecord(record: Omit<AuditRecord, "hash">): AuditRecord | null {
  return parseRecord({ ...record, hash: hashOf(record) });
}

/** The allowed names of a list, and how many were not. */
function keepFields(names: readonly string[]) {
  const kept = names.filter((name) => typeof name === "string" && FIELD_NAME.test(name));
  return { kept, dropped: names.length - kept.length };
}

function cleanStep(step: AuditStep): StepRecord | null {
  let omitted = 0;
  const out: Record<string, unknown> = {
    step: step.step,
    where: step.where,
    by: MODEL_NAME.test(step.by) ? step.by : null,
    startedAt: step.startedAt,
    ms: Math.max(0, Math.round(step.ms)),
    ok: step.ok,
  };
  if (out.by === null) omitted++;
  if (step.failure !== undefined) {
    if (step.failure.length <= 40 && CODE.test(step.failure)) out.failure = step.failure;
    else omitted++;
  }
  if (step.hidden) {
    const hidden: Record<string, number> = {};
    for (const [name, amount] of Object.entries(step.hidden)) {
      if (!amount) continue;
      // An unknown kind still counts as something hidden; its name is not written.
      const known = (HIDDEN_KINDS as readonly string[]).includes(name) ? name : "OTRO";
      hidden[known] = (hidden[known] ?? 0) + amount;
    }
    out.hidden = hidden;
  }
  if (step.packets) {
    const kept = step.packets.map(({ id, sha256 }) => packet.safeParse({ id, sha256 }).data).filter((p) => p !== undefined);
    omitted += step.packets.length - kept.length;
    out.packets = kept;
  }
  for (const key of ["fields", "settled"] as const) {
    const names = step[key];
    if (!names) continue;
    const { kept, dropped } = keepFields(names);
    omitted += dropped;
    out[key] = kept;
  }
  if (omitted) out.omitted = omitted;
  return stepSchema.safeParse(out).data ?? null;
}

const safe = <T>(schema: z.ZodType<T>, value: unknown): T | null => schema.safeParse(value).data ?? null;
/** The body as it may be written; anything else becomes an "incomplete" that only says what it was. */
export function checkBody(body: AuditBody): AuditBody {
  const checked = bodySchema.safeParse(body);
  if (checked.success) return checked.data;
  const raw = body as { type: "start" | "stop" | "job" | "packet"; jobId?: unknown; kind?: unknown };
  return { type: "incomplete", of: raw.type, jobId: safe(jobId, raw.jobId), kind: safe(kind, raw.kind) };
}

export function jobBody(job: AuditJob, startedAt: string, file: AuditDocument | null, steps: readonly AuditStep[], outcome: AuditOutcome | null, model: string | null = null): AuditBody {
  let omitted = 0;
  const kept: StepRecord[] = [];
  for (const step of steps) {
    const clean = cleanStep(step);
    if (clean) kept.push(clean);
    else omitted++;
  }
  const person = keepFields(outcome?.forPerson ?? []);
  omitted += person.dropped;
  return checkBody({
    type: "job",
    jobId: job.jobId,
    kind: job.kind,
    attempt: job.attempt,
    privacy: job.privacy,
    scope: job.scope,
    document: file && ({ sha256: file.sha256, bytes: file.bytes, mimeType: file.mimeType } as Extract<AuditBody, { type: "job" }>["document"]),
    model: model && shortName(model),
    startedAt,
    steps: kept,
    outcome: outcome && { result: outcome.result, failure: outcome.failure, forPerson: person.kept },
    omitted,
  });
}

/** A model's name as it may be written: only the characters allowed, and short. */
export const shortName = (text: string) => text.replace(/[^A-Za-z0-9 ._:+()/-]/g, "").replace(/^[^A-Za-z0-9]+/, "").slice(0, 80) || "sin-nombre";
export function cleanSettings(settings: AuditSettings): AuditSettings {
  return {
    ...settings,
    responderModel: settings.responderModel === null ? null : shortName(settings.responderModel),
    models: [...new Set(settings.models.map(shortName))].slice(0, 20),
  };
}
export const changedSettings = (before: AuditSettings, after: AuditSettings) =>
  SETTING_NAMES.filter((name) => canonical(before[name]) !== canonical(after[name]));
