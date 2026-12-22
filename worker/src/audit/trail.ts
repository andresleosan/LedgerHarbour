// Writes the audit history: one line per event, each tied by its hash to the one before. Only the process that holds
// the reader's lock may call `start`. Nothing here throws into a job or makes it wait.
import * as fsp from "node:fs/promises";
import { join } from "node:path";
import type { WorkerJobKind } from "../contract.ts";
import type { AuditDocument, AuditJob, AuditStep, AuditTrail } from "../double/types.ts";
import { INDEPENDENT, LOCAL_MODEL } from "../double/steps.ts";
import type { EgressConfig } from "../egress/config.ts";
import { nodeEgressFs, writeAtomic } from "../egress/fs.ts";
import { createEgressLedger } from "../egress/ledger.ts";
import type { Logger } from "../types.ts";
import { checkChain, fileOfYear, HEAD_FILE, readChain } from "./chain.ts";
import { loadAudit, packetKey, type AuditCheck } from "./check.ts";
import {
  AUDIT_FORMAT,
  canonical,
  changedSettings,
  checkBody,
  cleanSettings,
  jobBody,
  sealRecord,
  shortName,
  sha256,
  type AuditBody,
  type AuditRecord,
  type AuditSettings,
  type ReaderIdentity,
} from "./record.ts";

export interface AuditProblem {
  /** Records kept in memory, waiting to be written. */
  waiting: number;
  /** write: the history could not be written. ledger: the egress ledger could not be read. */
  reason: "write" | "ledger";
}
export interface AuditLog extends AuditTrail {
  /** With the reader's lock held: writes that it started and with which settings, and what left meanwhile. */
  start(): Promise<void>;
  /** Writes the jobs left half way and that the reader stopped. Before the lock is released. */
  stop(): Promise<void>;
  /** Something may have left this PC: looks at the egress ledger. Returns at once. */
  sync(): void;
  /** Null when everything is written. */
  problem(): AuditProblem | null;
  load(): Promise<{ records: AuditRecord[]; check: AuditCheck }>;
}
export interface TrailOptions {
  /** `<dataDir>/auditoria`. */
  dir: string;
  egress: Pick<EgressConfig, "stateDir" | "mode" | "approval" | "responder">;
  workerId: string;
  reader: ReaderIdentity;
  /** Names of every model this reader may use. */
  models: readonly string[];
  /** Name of the main local model of a kind of job now: a step that only says "local model" gets it. */
  modelFor?(kind: WorkerJobKind): string;
  /** Name of the model that only copies the text of photos, when there is one. */
  independentModel?: string | null;
  log: Logger;
  now?: () => Date;
  /** How often packets approved from another window are looked for. */
  everyMs?: number;
}

const TRANSIENT = new Set(["EPERM", "EBUSY", "EACCES"]);
/** Opening is what an antivirus refuses for a moment. A failed write is not repeated here: it may have left half a line. */
async function openToAppend(path: string) {
  for (let delay = 10; ; delay *= 2) {
    try {
      return await fsp.open(path, "a", 0o600);
    } catch (error) {
      if (!TRANSIENT.has((error as NodeJS.ErrnoException).code ?? "") || delay > 640) throw error;
      await new Promise((done) => setTimeout(done, delay));
    }
  }
}

interface Position {
  seq: number;
  hash: string | null;
  year: number;
  /** The last file ends in half a line: the next record starts on a new one. */
  open: boolean;
}

export function createAuditTrail(options: TrailOptions): AuditLog {
  const { dir, egress, log } = options;
  const now = options.now ?? (() => new Date());
  const ledger = createEgressLedger(egress.stateDir);
  const settings = cleanSettings({
    mode: egress.mode,
    approval: egress.approval,
    responder: egress.responder.kind,
    responderModel: egress.responder.kind === "codex" ? (egress.responder.model ?? null) : null,
    models: [...options.models],
  });

  const waiting: { at: string; body: AuditBody }[] = [];
  const openJobs = new Set<{ close(outcome: null): void }>();
  let position: Position | null = null;
  /** Packets with a record of their own. */
  const recorded = new Set<string>();
  /** When the history began: what left before is not its business. */
  let began: number | null = null;
  let lastSettings: AuditSettings | null = null;
  /** Bytes of the egress ledger already looked at. */
  let ledgerAt = 0;
  let attempted: string | null = null;
  let reason: AuditProblem["reason"] | null = null;
  let state: "new" | "running" | "stopped" = "new";
  let timer: NodeJS.Timeout | undefined;
  let queue: Promise<void> = Promise.resolve();

  function push(body: AuditBody) {
    const checked = checkBody(body);
    if (checked.type === "incomplete" && body.type !== "incomplete") log.warn("audit_record_incomplete");
    waiting.push({ at: now().toISOString(), body: checked });
  }

  /** Finds the end of the chain. What is wrong there is written down, never repaired. */
  async function locate() {
    await nodeEgressFs.mkdir(dir);
    const chain = await readChain(dir);
    const at = chain.lines.findLastIndex((item) => item.link);
    const last = chain.lines[at];
    // A write that failed after all its bytes were on disk.
    if (attempted && last?.link?.hash === attempted) waiting.shift();
    attempted = null;
    // From an earlier attempt that did not get to be written.
    if (waiting[0]?.body.type === "recovered") waiting.shift();
    recorded.clear();
    lastSettings = null;
    began = null;
    for (const { record } of chain.lines) {
      if (!record) continue;
      began ??= Date.parse(record.at);
      if (record.body.type === "packet") recorded.add(packetKey(record.body.packetId, record.body.reason));
      if (record.body.type === "start") lastSettings = record.body.settings;
    }
    const bad = chain.lines.slice(at + 1).at(-1);
    const lost = bad ? sha256(bad.text) : null;
    const cut = checkChain(chain).problems.filter((problem) => problem.file === null);
    const problem = cut.some((p) => p.code === "missing")
      ? "missing_tail"
      : cut.length
        ? "head_mismatch"
        : bad
          ? chain.closed
            ? "damaged"
            : "torn"
          : null;
    if (problem) {
      log.warn("audit_recovered", { failure: problem });
      waiting.unshift({ at: now().toISOString(), body: { type: "recovered", problem, lost } });
    }
    const lastFile = chain.lines.at(-1)?.file;
    return {
      // The numbers of what is missing are not used again, so the gap stays visible.
      seq: Math.max(last?.link?.seq ?? 0, problem === "missing_tail" ? chain.head!.seq : 0),
      hash: last?.link?.hash ?? null,
      year: lastFile ? Number(lastFile.slice(10, 14)) : 0,
      open: !chain.closed,
    };
  }

  async function append(item: { at: string; body: AuditBody }, from: Position) {
    // Never back to an earlier file, whatever the clock says: the order of the files is the order of the chain.
    const year = Math.max(from.year, Number(item.at.slice(0, 4)));
    const draft = { v: AUDIT_FORMAT as 1, seq: from.seq + 1, at: item.at, workerId: options.workerId, reader: options.reader, prev: from.hash };
    const record =
      sealRecord({ ...draft, body: item.body }) ??
      sealRecord({ ...draft, reader: { version: "0", commit: null, program: null, contract: options.reader.contract }, body: item.body });
    if (!record) throw new Error("Invalid audit record");
    attempted = record.hash;
    const file = await openToAppend(join(dir, fileOfYear(year)));
    try {
      await file.writeFile((from.open && year === from.year ? "\n" : "") + canonical(record) + "\n");
      await file.sync();
    } finally {
      await file.close();
    }
    attempted = null;
    position = { seq: record.seq, hash: record.hash, year, open: false };
    began ??= Date.parse(record.at);
    if (record.body.type === "packet") recorded.add(packetKey(record.body.packetId, record.body.reason));
    const head = join(dir, HEAD_FILE);
    await writeAtomic(nodeEgressFs, head + ".tmp", head, JSON.stringify({ seq: record.seq, hash: record.hash }) + "\n").catch(() =>
      log.warn("audit_head_failed"),
    );
  }

  /** A record for each line of the egress ledger without one, whoever let it leave and whatever the job says. */
  async function packets() {
    const { entries, end } = await ledger.since(ledgerAt);
    const queued = new Set(waiting.flatMap(({ body }) => (body.type === "packet" ? packetKey(body.packetId, body.reason) : [])));
    // The very first record is still waiting: what the ledger already has is older.
    const from = began ?? Date.parse(waiting[0]?.at ?? now().toISOString());
    for (const entry of entries) {
      if ("damaged" in entry || Date.parse(entry.at) < from) continue;
      const key = packetKey(entry.id, entry.reason);
      if (recorded.has(key) || queued.has(key)) continue;
      push({
        type: "packet",
        packetId: entry.id,
        sha256: entry.sha256,
        leftAt: entry.at,
        reason: entry.reason,
        // The folder is answered by the built-in responder, or by whoever watches it.
        to: entry.transport === "codex" || egress.responder.kind === "codex" ? "openai" : "exchange_folder",
        approval: entry.approval,
      });
    }
    ledgerAt = end;
  }

  async function flush() {
    let failed: AuditProblem["reason"] | null = null;
    try {
      position ??= await locate();
      await packets().catch(() => {
        failed = "ledger";
      });
      while (waiting.length) {
        const item = waiting[0]!;
        // Known only once the end of the history has been read.
        if (item.body.type === "start") {
          item.body.changed = lastSettings && changedSettings(lastSettings, item.body.settings);
          await append(item, position);
          lastSettings = item.body.settings;
        } else await append(item, position);
        waiting.shift();
      }
    } catch {
      // Everything is looked at again before the next attempt; what waits stays in memory.
      position = null;
      failed = "write";
    }
    if (failed) log.warn(failed === "write" ? "audit_write_failed" : "audit_ledger_unreadable");
    reason = failed;
  }
  const schedule = () => (queue = queue.then(() => (state === "running" ? flush() : undefined)));

  return {
    async start() {
      if (state !== "new") return;
      state = "running";
      const started = { type: "start" as const, settings, changed: null };
      waiting.unshift({ at: now().toISOString(), body: checkBody(started) });
      timer = setInterval(() => void schedule(), options.everyMs ?? 30_000);
      timer.unref?.();
      await schedule();
    },
    async stop() {
      if (state !== "running") return;
      clearInterval(timer);
      for (const job of [...openJobs]) job.close(null);
      push({ type: "stop" });
      await schedule();
      state = "stopped";
      if (waiting.length) log.warn("audit_record_lost");
    },
    sync: () => void schedule(),
    problem: () => (reason ? { waiting: waiting.length, reason } : null),
    load: () => loadAudit(dir, egress.stateDir),
    open(job: AuditJob) {
      const startedAt = now().toISOString();
      const steps: AuditStep[] = [];
      let file: AuditDocument | null = null;
      let closed = false;
      const handle = {
        document(value: AuditDocument) {
          file = value;
        },
        step(step: AuditStep) {
          if (!closed) steps.push(step);
        },
        close(outcome: Parameters<ReturnType<AuditTrail["open"]>["close"]>[0] | null) {
          if (closed) return;
          closed = true;
          openJobs.delete(handle);
          if (state === "stopped") return log.warn("audit_record_lost");
          let body: AuditBody;
          try {
            const model = options.modelFor?.(job.kind) || null;
            const names: Record<string, string | null | undefined> = { [LOCAL_MODEL]: model, [INDEPENDENT]: options.independentModel };
            const named = steps.map((step) => (names[step.by] ? { ...step, by: shortName(names[step.by]!) } : step));
            body = jobBody(job, startedAt, file, named, outcome, model);
          } catch {
            // Something with an unexpected shape: at least that the job existed.
            body = checkBody({ type: "job", jobId: job.jobId, kind: job.kind } as AuditBody);
          }
          if (body.type === "incomplete") log.warn("audit_record_incomplete");
          waiting.push({ at: now().toISOString(), body });
          void schedule();
        },
      };
      openJobs.add(handle);
      return handle;
    },
  };
}
