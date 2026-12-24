import { createCipheriv, createDecipheriv, createHash, randomBytes, randomUUID } from "node:crypto";
import * as fsp from "node:fs/promises";
import { join } from "node:path";
import { z } from "zod";
import {
  invoiceReadingSchema,
  LEASE_MS,
  lineProposalInputSchema,
  lineProposalOutputSchema,
  outputSchemaFor,
  WORKER_FAILURES,
  WORKER_JOB_KINDS,
  type StatementReadingOutput,
  type WorkerFailure,
  type WorkerJobKind,
} from "../contract.ts";
import { dpapiProtector, type Protector } from "../drafts.ts";
import { nodeEgressFs, renameWithRetry } from "../egress/fs.ts";
import type {
  HistoryDetail,
  HistoryEntry,
  HistoryPage,
  HistoryQuery,
  HistoryStore,
  HistorySummary,
} from "./types.ts";

// Encrypted history of finished jobs. It holds client data, so nothing of a record is
// written in clear: DPAPI (slow, it starts PowerShell) seals one random key, once, and
// that key encrypts each record with AES-256-GCM.
//
//   history.key    the key, sealed for this Windows user
//   <id>.lhjob     one record: summary and content encrypted apart, so lists stay quick
//   hidden.jsonl   what the person removed, so registro.log does not bring it back
//                  (only dates and hashes; append-only, safe with two processes)

export const HISTORY_KEY_FILE = "history.key";
export const HISTORY_HIDDEN_FILE = "hidden.jsonl";
export const HISTORY_EXTENSION = ".lhjob";
export const DEFAULT_HISTORY_RETENTION_MS = 90 * 24 * 3600000;
export const HISTORY_PAGE_DEFAULT = 50;
export const HISTORY_PAGE_MAX = 200;

/** Inside the sealed payload: a draft, or anything else DPAPI opens, is never taken for the key. */
const KEY_FORMAT = "lh-history-key";
const AAD = "LedgerHarbour.History.v1";
const MAGIC = Buffer.from("LHJOB01\n", "latin1");
const PREFIX_BYTES = MAGIC.length + 8;
const HEAD_BYTES = 4096;
const NONCE_BYTES = 12;
const TAG_BYTES = 16;
const READ_BATCH = 32;
const TEMP_MAX_AGE_MS = 3600000;
/** A key that could not be opened is not tried again (PowerShell each time) until this passes. */
const KEY_RETRY_MS = 60000;

/**
 * - `missing`: there are records but their key file is gone.
 * - `unusable`: the key file is damaged, or was sealed by another Windows user or computer.
 * - `unavailable`: a new key could not be sealed (no DPAPI).
 * The files are left as they were in every case.
 */
export type HistoryKeyProblem = "missing" | "unusable" | "unavailable";
export class HistoryKeyError extends Error {
  readonly name = "HistoryKeyError";
  readonly reason: HistoryKeyProblem;
  constructor(reason: HistoryKeyProblem, cause?: unknown) {
    super(`The history key is ${reason}`, { cause });
    this.reason = reason;
  }
}

export interface HistoryOptions {
  dir: string;
  protector?: Protector;
  now?: () => Date;
  retentionMs?: number;
  /** registro.log, to list jobs that have no record of their own; `<logFile>.1` is read too. */
  logFile?: string;
}

// ---------------------------------------------------------------- summary

const clean = (value: string | null | undefined) => (value ?? "").replace(/\s+/g, " ").trim();
const pounds = new Intl.NumberFormat("en-GB", { style: "currency", currency: "GBP" });

function withCurrency(total: string, currency: string) {
  if (!total) return null;
  // "£48.00" or "48.00 EUR" already say it.
  return currency && !/[\p{L}\p{Sc}]/u.test(total) ? `${total} ${currency}` : total;
}

function periodOf(start: string, end: string) {
  if (start && end) return `${start} – ${end}`;
  return start ? `desde ${start}` : end ? `hasta ${end}` : "";
}

/** What the list shows of a job. Null when the output (or a proposal's input) is not what the contract defines. */
export function summarize(kind: WorkerJobKind, input: unknown, output: unknown): HistorySummary | null {
  if (kind === "invoice_read") {
    const read = invoiceReadingSchema.safeParse(output);
    if (!read.success) return null;
    const { fields, lines, warnings } = read.data;
    const number = clean(fields.invoiceNumber);
    return {
      title: (clean(fields.supplier) || "Factura sin proveedor") + (number && ` · ${number}`),
      amount: withCurrency(clean(fields.total), clean(fields.currencyReference)),
      rows: lines.length,
      pages: null,
      warnings: warnings.length,
    };
  }
  if (kind === "statement_read") {
    const read = outputSchemaFor(kind).safeParse(output);
    if (!read.success) return null;
    const data = read.data as StatementReadingOutput;
    const period = periodOf(clean(data.periodStart), clean(data.periodEnd));
    return {
      title: (clean(data.bankName) || "Extracto sin banco") + (period && ` · ${period}`),
      amount: clean(data.closingBalance) || null,
      rows: data.pages.reduce((sum, page) => sum + page.lines.length, 0),
      pages: data.pages.length,
      warnings: data.warnings.length,
    };
  }
  const asked = lineProposalInputSchema.safeParse(input);
  if (!asked.success || !lineProposalOutputSchema.safeParse(output).success) return null;
  return {
    title: clean(asked.data.line.description) || "Movimiento sin descripción",
    amount: pounds.format(asked.data.line.amountPence / 100),
    rows: null,
    pages: null,
    warnings: 0,
  };
}

// ------------------------------------------------------------- encryption

function encrypt(key: Buffer, plain: Buffer, aad: string) {
  const nonce = randomBytes(NONCE_BYTES);
  const cipher = createCipheriv("aes-256-gcm", key, nonce, { authTagLength: TAG_BYTES });
  cipher.setAAD(Buffer.from(aad, "utf8"));
  const body = Buffer.concat([cipher.update(plain), cipher.final()]);
  return Buffer.concat([nonce, cipher.getAuthTag(), body]);
}

function decrypt(key: Buffer, sealed: Buffer, aad: string) {
  const tagEnd = NONCE_BYTES + TAG_BYTES;
  const decipher = createDecipheriv("aes-256-gcm", key, sealed.subarray(0, NONCE_BYTES), {
    authTagLength: TAG_BYTES,
  });
  decipher.setAAD(Buffer.from(aad, "utf8"));
  decipher.setAuthTag(sealed.subarray(NONCE_BYTES, tagEnd));
  return Buffer.concat([decipher.update(sealed.subarray(tagEnd)), decipher.final()]);
}

const entryAad = (id: string) => `${AAD}\nentry\n${id}`;
/** The content is tied to its own summary, not only to the id. */
const detailAad = (id: string, entry: Buffer) =>
  `${AAD}\ndetail\n${id}\n${entry.subarray(0, NONCE_BYTES + TAG_BYTES).toString("base64")}`;

const keyFileSchema = z.strictObject({
  format: z.literal(KEY_FORMAT),
  version: z.literal(1),
  sealed: z.base64().min(1),
});
const keyPayloadSchema = z.strictObject({
  format: z.literal(KEY_FORMAT),
  version: z.literal(1),
  key: z.base64().length(44),
});
const entrySchema = z.strictObject({
  jobId: z.string(),
  kind: z.enum(WORKER_JOB_KINDS),
  attempt: z.number(),
  startedAt: z.iso.datetime(),
  finishedAt: z.iso.datetime(),
  ms: z.number(),
  result: z.enum(["ok", "failed", "not_delivered"]),
  failure: z.enum(WORKER_FAILURES).nullable(),
  model: z.string(),
  summary: z
    .strictObject({
      title: z.string(),
      amount: z.string().nullable(),
      rows: z.number().nullable(),
      pages: z.number().nullable(),
      warnings: z.number(),
    })
    .nullable(),
});
const detailSchema = z.strictObject({ input: z.unknown(), output: z.unknown() });
const hiddenSchema = z.union([
  z.strictObject({ hide: z.string() }),
  z.strictObject({ clearedBefore: z.iso.datetime() }),
]);

// ----------------------------------------------------------- registro.log

interface LogJob {
  entry: HistoryEntry;
  /** Failed, and nothing yet says whether the app got the failure. */
  undelivered: boolean;
}
const LOG_EVENT = /"event":"(?:job_started|job_done|job_failed|lease_lost|output_rejected)"/;
const isKind = (value: unknown): value is WorkerJobKind =>
  (WORKER_JOB_KINDS as readonly unknown[]).includes(value);
const isFailure = (value: unknown): value is WorkerFailure =>
  (WORKER_FAILURES as readonly unknown[]).includes(value);
const isAttempt = (value: unknown): value is number => Number.isInteger(value) && (value as number) > 0;

const jobKey = (job: { jobId: string; attempt: number }) => `${job.jobId}\n${job.attempt}`;
const logIdOf = (job: { jobId: string; attempt: number }) =>
  "log-" + createHash("sha256").update(jobKey(job)).digest("hex").slice(0, 32);

/** Jobs in the text of registro.log, oldest lines first. Lines that make no sense are skipped. */
function parseLog(text: string): LogJob[] {
  interface Open {
    kind: unknown;
    attempt: unknown;
    at: number;
    failed: { failure: WorkerFailure | null; at: number } | null;
  }
  const open = new Map<string, Open>();
  const jobs = new Map<string, LogJob>();

  function finish(jobId: string, line: Record<string, unknown>, at: number, result: HistoryEntry["result"], failure: WorkerFailure | null, undelivered = false) {
    const start = open.get(jobId);
    const kind = line.kind ?? start?.kind;
    const attempt = line.attempt ?? start?.attempt;
    if (!isKind(kind) || !isAttempt(attempt)) return;
    const logged = typeof line.ms === "number" && line.ms >= 0 ? line.ms : null;
    const startedAt = start?.at ?? at - (logged ?? 0);
    if (Number.isNaN(new Date(startedAt).getTime())) return;
    const id = logIdOf({ jobId, attempt });
    jobs.set(id, {
      undelivered,
      entry: {
        id,
        jobId,
        kind,
        attempt,
        startedAt: new Date(startedAt).toISOString(),
        finishedAt: new Date(at).toISOString(),
        ms: logged ?? Math.max(0, at - startedAt),
        result,
        failure,
        model: "",
        summary: null,
      },
    });
  }

  for (const raw of text.split("\n")) {
    if (!LOG_EVENT.test(raw)) continue;
    let line: Record<string, unknown>;
    try {
      line = JSON.parse(raw) as Record<string, unknown>;
    } catch {
      continue;
    }
    const { jobId, status } = line;
    const at = typeof line.time === "string" ? Date.parse(line.time) : NaN;
    if (typeof jobId !== "string" || !jobId || Number.isNaN(at)) continue;
    const start = open.get(jobId);
    if (line.event === "job_started") {
      // The previous attempt failed and its delivery was given up: that much is certain now.
      if (start?.failed) finish(jobId, {}, start.failed.at, "not_delivered", start.failed.failure);
      open.set(jobId, { kind: line.kind, attempt: line.attempt, at, failed: null });
      continue;
    }
    if (line.event === "job_failed") {
      if (start) start.failed = { failure: isFailure(line.failure) ? line.failure : null, at };
      continue;
    }
    if (line.event === "job_done") {
      if (status === "ok") finish(jobId, line, at, "ok", null);
      else if (isFailure(status)) finish(jobId, line, at, "failed", status);
      else continue;
    } else finish(jobId, line, at, "not_delivered", isFailure(status) ? status : null);
    open.delete(jobId);
  }
  for (const [jobId, start] of open)
    if (start.failed) finish(jobId, {}, start.failed.at, "not_delivered", start.failed.failure, true);
  return [...jobs.values()];
}

// ------------------------------------------------------------------ store

const isMissing = (error: unknown) => (error as NodeJS.ErrnoException | null)?.code === "ENOENT";
const fold = (text: string) => text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();

async function readOrNull(path: string) {
  try {
    return await fsp.readFile(path, "utf8");
  } catch (error) {
    if (isMissing(error)) return null;
    throw error;
  }
}

/** A new file, whole and on the disk, before it gets its final name. */
async function writeTemp(dir: string, data: string | Buffer) {
  await fsp.mkdir(dir, { recursive: true, mode: 0o700 });
  const temp = join(dir, `${randomUUID()}.tmp`);
  const file = await fsp.open(temp, "wx", 0o600);
  try {
    await file.writeFile(data);
    await file.sync();
  } finally {
    await file.close();
  }
  return temp;
}

interface Item {
  entry: HistoryEntry;
  time: number;
  text: string;
}
const itemOf = (entry: HistoryEntry): Item => ({
  entry,
  time: Date.parse(entry.finishedAt),
  text: fold([entry.summary?.title, entry.summary?.amount, entry.model].filter(Boolean).join(" ")),
});
const copyOf = (entry: HistoryEntry, well: ReadonlySet<string>): HistoryEntry => ({
  ...entry,
  summary: entry.summary && { ...entry.summary },
  ...(entry.result !== "ok" && well.has(entry.jobId) ? { solved: true as const } : {}),
});
/** Jobs with an attempt that went well. */
const wentWell = (items: readonly Item[]): ReadonlySet<string> =>
  new Set(items.filter(({ entry }) => entry.result === "ok").map(({ entry }) => entry.jobId));
/** Newest first; the id settles jobs that finished in the same millisecond. */
const newestFirst = (a: { id: string; time: number }, b: { id: string; time: number }) =>
  b.time - a.time || (a.id < b.id ? 1 : a.id > b.id ? -1 : 0);

/**
 * History in `dir`. Several stores or processes may use the same folder.
 *
 * - Damaged records are skipped, and stay on disk until `clear` or their retention passes.
 * - Without a usable key every call that needs it rejects with HistoryKeyError.
 * - `list` with a `before` that this store has never seen gives an empty page (`next` null,
 *   `total` still right). One it has listed keeps working after that record is removed.
 * - `clear` and `remove` also hide the matching registro.log jobs for good. `clear` counts
 *   the entries that were in the list; `purge` counts the files it deleted.
 */
export function createHistoryStore(options: HistoryOptions): HistoryStore {
  const { dir, logFile } = options;
  const protector = options.protector ?? dpapiProtector();
  const now = options.now ?? (() => new Date());
  const retentionMs = options.retentionMs ?? DEFAULT_HISTORY_RETENTION_MS;
  const keyPath = join(dir, HISTORY_KEY_FILE);
  const pathOf = (id: string) => join(dir, id + HISTORY_EXTENSION);

  /** Records by id, as read from their files; null for a damaged one. */
  const records = new Map<string, Item | null>();
  /** When each listed id finished, also after it is gone: lets it still work as a cursor. */
  const positions = new Map<string, number>();
  let openKey: { sealed: string; key: Buffer } | null = null;
  let badKey: { sealed: string; until: number; error: HistoryKeyError } | null = null;
  let logCache: { signature: string; jobs: { item: Item; undelivered: boolean }[] } | null = null;

  // One operation at a time: two first calls cannot make two keys, nor decrypt everything twice.
  let queue: Promise<unknown> = Promise.resolve();
  function exclusive<T>(work: () => Promise<T>): Promise<T> {
    const run = queue.then(work);
    queue = run.catch(() => {});
    return run;
  }

  async function recordIds() {
    const names = await nodeEgressFs.readdir(dir);
    return names
      .filter((name) => name.endsWith(HISTORY_EXTENSION))
      .map((name) => name.slice(0, -HISTORY_EXTENSION.length));
  }

  async function unseal(text: string): Promise<Buffer> {
    // The file is looked at every time: a record is never encrypted with a key no longer on disk.
    if (openKey?.sealed === text) return openKey.key;
    if (badKey?.sealed === text && now().getTime() < badKey.until) throw badKey.error;
    try {
      const { sealed } = keyFileSchema.parse(JSON.parse(text));
      const plain = await protector.unprotect(Buffer.from(sealed, "base64"));
      const payload = keyPayloadSchema.parse(JSON.parse(plain.toString("utf8")));
      const key = Buffer.from(payload.key, "base64");
      if (key.length !== 32) throw new Error("Wrong key length");
      openKey = { sealed: text, key };
      return key;
    } catch (cause) {
      const error = new HistoryKeyError("unusable", cause);
      badKey = { sealed: text, until: now().getTime() + KEY_RETRY_MS, error };
      throw error;
    }
  }

  async function createKey(): Promise<Buffer> {
    const key = randomBytes(32);
    const payload = JSON.stringify({ format: KEY_FORMAT, version: 1, key: key.toString("base64") });
    let sealed: Buffer;
    try {
      sealed = await protector.protect(Buffer.from(payload, "utf8"));
    } catch (cause) {
      throw new HistoryKeyError("unavailable", cause);
    }
    const text = JSON.stringify({ format: KEY_FORMAT, version: 1, sealed: sealed.toString("base64") });
    const temp = await writeTemp(dir, text);
    try {
      // A link never replaces an existing file, unlike a rename: the first process wins.
      await fsp.link(temp, keyPath);
      openKey = { sealed: text, key };
      return key;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
      return await unseal(await fsp.readFile(keyPath, "utf8"));
    } finally {
      await nodeEgressFs.rm(temp).catch(() => {});
    }
  }

  async function getKey(): Promise<Buffer> {
    let text = await readOrNull(keyPath);
    if (text === null && (await recordIds()).length > 0) {
      // Another process may have made the key and its first record in between.
      text = await readOrNull(keyPath);
      if (text === null) throw new HistoryKeyError("missing");
    }
    return text === null ? createKey() : unseal(text);
  }

  /** Reads one record; null if it is damaged. Throws only when the file cannot be read. */
  async function readRecord(key: Buffer, id: string, whole: boolean) {
    const file = await fsp.open(pathOf(id), "r");
    try {
      const { size } = await file.stat();
      const read = async (from: number, length: number) => {
        const { buffer, bytesRead } = await file.read(Buffer.alloc(length), 0, length, from);
        return buffer.subarray(0, bytesRead);
      };
      const head = await read(0, Math.min(size, HEAD_BYTES));
      if (head.length < PREFIX_BYTES || !head.subarray(0, MAGIC.length).equals(MAGIC)) return null;
      const entryLength = head.readUInt32LE(MAGIC.length);
      const detailLength = head.readUInt32LE(MAGIC.length + 4);
      const entryEnd = PREFIX_BYTES + entryLength;
      if (entryEnd + detailLength !== size) return null;
      const sealed =
        entryEnd <= head.length ? head.subarray(PREFIX_BYTES, entryEnd) : await read(PREFIX_BYTES, entryLength);
      const body = whole ? await read(entryEnd, detailLength) : null;
      try {
        const entry: HistoryEntry = {
          id,
          ...entrySchema.parse(JSON.parse(decrypt(key, sealed, entryAad(id)).toString("utf8"))),
        };
        const detail =
          body && detailSchema.parse(JSON.parse(decrypt(key, body, detailAad(id, sealed)).toString("utf8")));
        return { entry, detail };
      } catch {
        return null;
      }
    } finally {
      await file.close();
    }
  }

  /** Brings `records` up to date with the folder; only files not seen before are decrypted. */
  async function sync() {
    const ids = await recordIds();
    const present = new Set(ids);
    for (const id of records.keys()) if (!present.has(id)) records.delete(id);
    const fresh = ids.filter((id) => !records.has(id));
    if (!fresh.length) return ids;
    const key = await getKey();
    for (let from = 0; from < fresh.length; from += READ_BATCH)
      await Promise.all(
        fresh.slice(from, from + READ_BATCH).map(async (id) => {
          try {
            const record = await readRecord(key, id, false);
            records.set(id, record && itemOf(record.entry));
          } catch {
            // Just deleted, or busy for a moment: the next call looks again.
          }
        }),
      );
    return ids;
  }

  async function logJobs() {
    if (!logFile) return [];
    const files = [`${logFile}.1`, logFile];
    try {
      const stats = await Promise.all(
        files.map((file) =>
          fsp.stat(file).catch((error) => {
            if (isMissing(error)) return null;
            throw error;
          }),
        ),
      );
      const signature = stats.map((stat) => (stat ? `${stat.size}:${stat.mtimeMs}` : "-")).join("|");
      if (logCache?.signature !== signature) {
        const texts = await Promise.all(files.map(readOrNull));
        const jobs = parseLog(texts.map((text) => text ?? "").join("\n"));
        logCache = {
          signature,
          jobs: jobs.map(({ entry, undelivered }) => ({ item: itemOf(entry), undelivered })),
        };
      }
    } catch {
      // The log is an extra: if it cannot be read now, what was read before is good enough.
    }
    return logCache?.jobs ?? [];
  }

  async function readHidden() {
    const ids = new Set<string>();
    let clearedBefore = -Infinity;
    for (const line of ((await readOrNull(join(dir, HISTORY_HIDDEN_FILE))) ?? "").split("\n")) {
      if (!line) continue;
      try {
        const mark = hiddenSchema.parse(JSON.parse(line));
        if ("hide" in mark) ids.add(mark.hide);
        else clearedBefore = Math.max(clearedBefore, Date.parse(mark.clearedBefore));
      } catch {
        // Cut by a crash: the other lines still count.
      }
    }
    return { ids, clearedBefore };
  }

  async function hide(marks: z.infer<typeof hiddenSchema>[]) {
    await fsp.mkdir(dir, { recursive: true, mode: 0o700 });
    // The leading break keeps a line cut by a crash from spoiling this one.
    const lines = "\n" + marks.map((mark) => JSON.stringify(mark) + "\n").join("");
    await fsp.appendFile(join(dir, HISTORY_HIDDEN_FILE), lines, { mode: 0o600 });
  }

  /** Everything the list can show, unsorted. */
  async function visible(): Promise<Item[]> {
    const oldest = now().getTime() - retentionMs;
    const own = [...records.values()].filter((item) => item !== null);
    const items = own.filter((item) => item.time >= oldest);
    const jobs = await logJobs();
    if (jobs.length) {
      const known = new Set(own.map((item) => jobKey(item.entry)));
      const hidden = await readHidden();
      // Until the lease is over the failure may still be on its way to the app.
      const settled = now().getTime() - LEASE_MS;
      for (const { item, undelivered } of jobs)
        if (
          item.time >= oldest &&
          item.time > hidden.clearedBefore &&
          !(undelivered && item.time > settled) &&
          !hidden.ids.has(item.entry.id) &&
          !known.has(jobKey(item.entry))
        )
          items.push(item);
    }
    for (const item of items) positions.set(item.entry.id, item.time);
    return items;
  }

  /** Since midnight on this PC. */
  function todayOf(items: readonly Item[], well: ReadonlySet<string>) {
    const start = now().setHours(0, 0, 0, 0);
    const jobs = new Set(items.filter((item) => item.time >= start).map((item) => item.entry.jobId));
    return { total: jobs.size, problems: [...jobs].filter((id) => !well.has(id)).length };
  }

  async function add(record: Omit<HistoryDetail, "id" | "summary" | "solved">) {
    const id = randomUUID();
    const input = record.input ?? null;
    const output = record.output ?? null;
    const entry = entrySchema.parse({
      jobId: record.jobId,
      kind: record.kind,
      attempt: record.attempt,
      startedAt: new Date(record.startedAt).toISOString(),
      finishedAt: new Date(record.finishedAt).toISOString(),
      ms: record.ms,
      result: record.result,
      failure: record.failure,
      model: record.model,
      summary: record.result === "failed" ? null : summarize(record.kind, input, output),
    });
    const key = await getKey();
    const seal = (value: unknown, aad: string) =>
      encrypt(key, Buffer.from(JSON.stringify(value), "utf8"), aad);
    const sealed = seal(entry, entryAad(id));
    const detail = seal({ input, output }, detailAad(id, sealed));
    const lengths = Buffer.alloc(8);
    lengths.writeUInt32LE(sealed.length, 0);
    lengths.writeUInt32LE(detail.length, 4);
    const temp = await writeTemp(dir, Buffer.concat([MAGIC, lengths, sealed, detail]));
    try {
      await renameWithRetry(nodeEgressFs, temp, pathOf(id));
    } catch (error) {
      await nodeEgressFs.rm(temp).catch(() => {});
      throw error;
    }
    records.set(id, itemOf({ id, ...entry }));
  }

  async function list(query: HistoryQuery): Promise<HistoryPage> {
    await sync();
    const words = fold(query.text ?? "").split(/\s+/).filter(Boolean);
    const items = await visible();
    const well = wentWell(items);
    const today = todayOf(items, well);
    const matching = items
      .filter(
        ({ entry, text }) =>
          (!query.kind || entry.kind === query.kind) &&
          (!query.result ||
            (query.result === "problems" ? !well.has(entry.jobId) : entry.result === query.result)) &&
          words.every((word) => text.includes(word)),
      )
      .map((item) => ({ id: item.entry.id, time: item.time, entry: item.entry }))
      .sort(newestFirst);
    const total = matching.length;
    let rest = matching;
    if (query.before !== undefined) {
      const time = positions.get(query.before);
      if (time === undefined) return { entries: [], next: null, total, today };
      const cursor = { id: query.before, time };
      rest = matching.filter((item) => newestFirst(cursor, item) < 0);
    }
    const asked = Number.isFinite(query.limit) ? Math.trunc(query.limit!) : HISTORY_PAGE_DEFAULT;
    const limit = Math.min(HISTORY_PAGE_MAX, Math.max(1, asked));
    const entries = rest.slice(0, limit).map((item) => copyOf(item.entry, well));
    return { entries, next: rest.length > limit ? entries[entries.length - 1].id : null, total, today };
  }

  async function get(id: string): Promise<HistoryDetail | null> {
    await sync();
    // Only ids found in the folder or the log get past here, so `id` never builds a path by itself.
    const items = await visible();
    const item = items.find(({ entry }) => entry.id === id);
    if (!item) return null;
    const entry = copyOf(item.entry, wentWell(items));
    if (!records.has(id)) return { ...entry, output: null, input: null };
    try {
      const record = await readRecord(await getKey(), id, true);
      if (record?.detail)
        return { ...entry, output: record.detail.output, input: record.detail.input };
      records.set(id, null);
      return null;
    } catch (error) {
      if (isMissing(error)) return null;
      throw error;
    }
  }

  async function remove(id: string): Promise<boolean> {
    await sync();
    const item = (await visible()).find(({ entry }) => entry.id === id);
    if (!item) return false;
    // Hidden first: a crash in between leaves the record there, never its shadow from the log.
    await hide([{ hide: logIdOf(item.entry) }]);
    if (records.has(id)) {
      await nodeEgressFs.rm(pathOf(id));
      records.delete(id);
    }
    return true;
  }

  async function clear(): Promise<number> {
    const ids = await sync();
    const items = await visible();
    const at = now();
    const later = [...items, ...records.values()].filter(
      (item) => item !== null && item.time > at.getTime(),
    ) as Item[];
    if (ids.length || items.length)
      await hide([
        { clearedBefore: at.toISOString() },
        ...later.map((item) => ({ hide: logIdOf(item.entry) })),
      ]);
    for (const id of ids) {
      await nodeEgressFs.rm(pathOf(id));
      records.delete(id);
    }
    return items.length;
  }

  async function purge(): Promise<number> {
    const ids = await sync();
    const time = now().getTime();
    const modified = async (path: string) => (await fsp.stat(path).catch(() => null))?.mtimeMs ?? time;
    let removed = 0;
    for (const id of ids) {
      const item = records.get(id);
      if (item === undefined) continue;
      // A damaged record does not say when it finished: the date of its file does.
      if ((item ? item.time : await modified(pathOf(id))) >= time - retentionMs) continue;
      await nodeEgressFs.rm(pathOf(id));
      records.delete(id);
      removed++;
    }
    for (const name of await nodeEgressFs.readdir(dir))
      if (name.endsWith(".tmp") && (await modified(join(dir, name))) < time - TEMP_MAX_AGE_MS)
        await nodeEgressFs.rm(join(dir, name));
    return removed;
  }

  return {
    add: (record) => exclusive(() => add(record)),
    list: (query) => exclusive(() => list(query)),
    get: (id) => exclusive(() => get(id)),
    remove: (id) => exclusive(() => remove(id)),
    clear: () => exclusive(clear),
    purge: () => exclusive(purge),
  };
}
