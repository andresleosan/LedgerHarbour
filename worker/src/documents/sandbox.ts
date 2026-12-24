// Documents come from outside, so they are opened, read and drawn in a process of their own (child.ts): no document can
// stop, slow down or bring down the reader. A job has one such process, started with it and gone with it. What takes
// too long, or brings two processes down, is unreadable for good: the same file would do the same again.
import { AsyncLocalStorage } from "node:async_hooks";
import { spawn, type ChildProcess } from "node:child_process";
import { realpathSync } from "node:fs";
import { createRequire } from "node:module";
import type { Socket } from "node:net";
import { dirname, join, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { UnreadableDocumentError, type Logger } from "../types.ts";
import { DOCUMENT_BASE_MS, DOCUMENT_PAGE_MS, MAX_HEAP_MB, STEP_MS } from "./limits.ts";
import { CHILD_ARGUMENT, decoder, encode, type Reply, type Request } from "./wire.ts";

/** The process could not be started: about this PC, not about the document. */
export class SandboxError extends Error {
  readonly name = "SandboxError";
  /** What Windows or Node said (EPERM, ENOENT, MODULE_NOT_FOUND), or how it failed to start: "ended", "timeout". */
  readonly code: string;
  constructor(cause: unknown) {
    super("documents process not available");
    const code = typeof cause === "string" ? cause : (cause as { code?: unknown } | null)?.code;
    this.code = typeof code === "string" && /^\w{1,40}$/.test(code) ? code : "ended";
  }
}
/** The process ended, or was ended, with a document in hand. */
class StoppedError extends Error {
  readonly name = "StoppedError";
  constructor(readonly why: "time" | "ended") {
    super(why);
  }
}

const START_MS = 30_000;
const TICK_MS = 100;
/** Outside a job (the bench, `read`, the tests) one process serves whoever asks and goes after a moment without work. */
const IDLE_MS = 1_000;

/** The same program: `dist/lh-reader.mjs` is a single file, and from the sources Node runs child.ts as it is. */
export function childProgram(here = fileURLToPath(import.meta.url)) {
  const source = here.endsWith(".ts");
  const entry = source ? join(dirname(here), "child.ts") : here;
  const modules = createRequire(entry).resolve("pdfjs-dist/legacy/build/pdf.mjs").split(sep);
  const nodeModules = modules.slice(0, modules.lastIndexOf("node_modules") + 1).join(sep);
  const own = source ? [join(dirname(here), "*"), join(dirname(here), "..", "..", "package.json")] : [entry];
  const read = [...own, join(nodeModules, "*")];
  return {
    entry,
    args: [
      "--permission",
      // The drawing library is native code; the other thread is the one that watches.
      "--allow-addons",
      "--allow-worker",
      ...new Set([...read, ...read.map(real)].map((path) => "--allow-fs-read=" + path)),
      "--max-old-space-size=" + MAX_HEAP_MB,
      "--no-warnings",
      entry,
      CHILD_ARGUMENT,
    ],
  };
}
function real(path: string) {
  const all = path.endsWith("*");
  try {
    const found = realpathSync(all ? dirname(path) : path);
    return all ? join(found, "*") : found;
  } catch {
    return path;
  }
}
/** Nothing of the reader's: no user folder, no PATH, no key or token, no NODE_OPTIONS. */
export function childEnv(env: NodeJS.ProcessEnv = process.env): Record<string, string> {
  return process.platform === "win32" ? { SystemRoot: env.SystemRoot ?? "C:\\Windows" } : { LANG: "C.UTF-8" };
}

interface Answer {
  reply: Extract<Reply, { ok: boolean }>;
  body: Buffer;
}

/** One process. After any trouble it is killed and never used again. */
class DocumentProcess {
  readonly #child: ChildProcess;
  readonly #ready: Promise<void>;
  #waiting: { done(answer: Answer): void; fail(error: Error): void } | null = null;
  readonly #undoExit: () => void;
  dead = false;
  /** The file it has open. */
  holds: Uint8Array | null = null;

  constructor() {
    const { args, entry } = childProgram();
    const child = spawn(process.execPath, args, {
      cwd: dirname(entry),
      env: childEnv(),
      stdio: ["pipe", "pipe", "ignore"],
      windowsHide: true,
    });
    // Before anything else can fail: without a listener this event would end the reader.
    child.on("error", () => undefined);
    this.#child = child;
    const kill = () => void child.kill("SIGKILL");
    process.on("exit", kill);
    this.#undoExit = () => process.off("exit", kill);
    // Its pipes close when it ends; that is all there is to know.
    child.stdin!.on("error", () => undefined);
    child.stdout!.on("error", () => undefined);
    this.#ready = new Promise((done, fail) => {
      const timer = setTimeout(() => {
        fail(new SandboxError("timeout"));
        this.kill();
      }, START_MS);
      timer.unref();
      const ended = (why: unknown) => {
        clearTimeout(timer);
        fail(new SandboxError(why));
        this.kill();
      };
      child.once("error", ended);
      child.once("close", () => ended("ended"));
      const read = decoder((head, body) => {
        const reply = head as Reply;
        if ("ready" in reply) {
          clearTimeout(timer);
          return done();
        }
        const waiting = this.#waiting;
        this.#waiting = null;
        if (typeof reply?.ok !== "boolean" || !waiting) return this.kill();
        waiting.done({ reply, body });
      });
      child.stdout!.on("data", (chunk: Buffer) => {
        try {
          if (!this.dead) read(chunk);
        } catch {
          this.kill();
        }
      });
    });
    this.#ready.catch(() => undefined);
    this.rest();
  }

  /** While it works it keeps the reader alive; while it rests it does not. */
  #hold(on: boolean) {
    for (const each of [this.#child, this.#child.stdin as Socket, this.#child.stdout as Socket]) if (on) each.ref(); else each.unref();
  }
  rest() {
    this.#hold(false);
  }

  async ask(request: Request, body: Uint8Array | undefined, limitMs: number): Promise<{ answer: Answer; ms: number }> {
    this.#hold(true);
    let ticking: NodeJS.Timeout | undefined;
    try {
      await this.#ready;
      let ms = 0;
      const answer = await new Promise<Answer>((done, fail) => {
        this.#waiting = { done, fail };
        if (this.dead) return fail(new StoppedError("ended"));
        // Counted in short steps: while the PC sleeps no time passes for the document.
        let last = performance.now();
        const step = () => {
          const now = performance.now();
          ms += Math.min(now - last, TICK_MS * 5);
          last = now;
        };
        ticking = setInterval(() => {
          step();
          if (ms <= limitMs) return;
          this.kill(new StoppedError("time"));
        }, TICK_MS);
        this.#waiting.done = (value) => {
          step();
          done(value);
        };
        for (const part of encode(request, body)) this.#child.stdin!.write(part);
      });
      return { answer, ms };
    } finally {
      clearInterval(ticking);
      this.rest();
    }
  }

  kill(why: Error = new StoppedError("ended")) {
    if (!this.dead) {
      this.dead = true;
      this.#undoExit();
      this.#child.kill("SIGKILL");
      this.holds = null;
    }
    const waiting = this.#waiting;
    this.#waiting = null;
    waiting?.fail(why);
  }
}

/** Windows may refuse on the spot (EPERM), and the program's own files may be missing. */
function startProcess() {
  try {
    return new DocumentProcess();
  } catch (error) {
    throw new SandboxError(error);
  }
}

interface Pool {
  take(): DocumentProcess;
  /** Told after each step. */
  rest(): void;
  /** Whoever asks waits for the last one: a process has one document open at a time. */
  tail: Promise<unknown>;
}

/** The documents of one job: its process, how long they have taken and whether one went over the limits. */
export class DocumentSession {
  #process: DocumentProcess | null = null;
  #spent = 0;
  #budget = DOCUMENT_BASE_MS;
  #closed = false;
  readonly #line: { tail: Promise<unknown> };
  #signal: AbortSignal | undefined;
  readonly #pool: Pool | null;
  readonly #log: Logger | undefined;
  readonly #stop = () => this.#process?.kill(this.#signal?.reason instanceof Error ? this.#signal.reason : undefined);
  /** Set once a document went over the limits, or brought its process down: nothing more is read of it. */
  failed: "time" | "ended" | null = null;
  /** Set when the process could not be started: whatever was made of the document without it does not count. */
  blocked: SandboxError | null = null;
  #fell = false;

  constructor(options: { log?: Logger; pool?: Pool } = {}) {
    this.#log = options.log;
    this.#pool = options.pool ?? null;
    this.#line = options.pool ?? { tail: Promise.resolve() };
  }
  /** From now on this signal ends the process at once, whatever it is doing. */
  follow(signal: AbortSignal) {
    this.#signal = signal;
    signal.addEventListener("abort", this.#stop, { once: true });
    if (signal.aborted) this.#stop();
  }

  /** Starts the process ahead, so it is ready by the time the file has arrived. */
  warm() {
    try {
      this.#take();
    } catch {
      // Whoever asks for the document finds out, and starts it again.
    }
  }
  #take(): DocumentProcess {
    if (this.#pool) return this.#pool.take();
    if (!this.#process || this.#process.dead) this.#process = startProcess();
    return this.#process;
  }

  /** One request at a time, also among documents that share a process. `file`: the open file the request is about, sent again if the process does not have it. */
  #ask(request: Request, body?: Uint8Array, file?: { bytes: Uint8Array; pages: number }): Promise<Answer> {
    const run = this.#line.tail.then(async () => {
      for (let attempt = 1; ; attempt++) {
        this.#signal?.throwIfAborted();
        if (this.#closed || this.failed) throw new UnreadableDocumentError();
        const limit = () => Math.max(1, Math.min(STEP_MS, this.#budget - this.#spent));
        const step = async (process: DocumentProcess, asked: Request, bytes?: Uint8Array) => {
          const { answer, ms } = await process.ask(asked, bytes, limit());
          this.#spent += ms;
          if (!answer.reply.ok) throw new UnreadableDocumentError();
          return answer;
        };
        try {
          const process = this.#take();
          if (request.op === "open") process.holds = null;
          if (file && process.holds !== file.bytes) {
            await step(process, { op: "open", pages: file.pages }, file.bytes);
            process.holds = file.bytes;
          }
          const answer = await step(process, request, body);
          if (request.op === "open") process.holds = body!;
          return answer;
        } catch (error) {
          this.#signal?.throwIfAborted();
          if (error instanceof SandboxError) {
            if (attempt < 2) continue;
            this.blocked = error;
          }
          if (!(error instanceof StoppedError)) throw error;
          // Something else may have ended it (an antivirus, Windows short of memory): once per document, it is tried again.
          if (error.why === "ended" && !this.#fell && !this.#closed) {
            this.#fell = true;
            this.#log?.info("document_retried");
            continue;
          }
          this.failed = error.why;
          this.#log?.warn("document_stopped", { failure: error.why, ms: Math.round(this.#spent) });
          throw new UnreadableDocumentError();
        } finally {
          this.#pool?.rest();
        }
      }
    });
    this.#line.tail = run.catch(() => undefined);
    return run;
  }

  async open(bytes: Uint8Array, pages: number): Promise<unknown> {
    const { reply } = await this.#ask({ op: "open", pages }, bytes);
    const value = (reply as { value?: unknown }).value;
    this.#budget += DOCUMENT_PAGE_MS * (Array.isArray(value) ? value.length : 0);
    return value;
  }
  /** The pictures of the answer; none when it could not be decoded. */
  async pictures(request: Request, body?: Uint8Array, file?: { bytes: Uint8Array; pages: number }): Promise<Uint8Array[]> {
    const { reply, body: joined } = await this.#ask(request, body, file);
    const lengths = (reply as { parts?: unknown }).parts;
    if (!Array.isArray(lengths) || lengths.some((n) => !Number.isInteger(n) || n < 1) || lengths.reduce((a, b) => a + b, 0) !== joined.length)
      throw new UnreadableDocumentError();
    let at = 0;
    return (lengths as number[]).map((length) => {
      const part = new Uint8Array(joined.subarray(at, (at += length)));
      // What reaches the model's engine is a picture this program drew, or nothing.
      const known = (part[0] === 0xff && part[1] === 0xd8) || (part[0] === 0x89 && part[1] === 0x50);
      if (!known) throw new UnreadableDocumentError();
      return part;
    });
  }
  async number(request: Request, body: Uint8Array): Promise<number | null> {
    const { value } = (await this.#ask(request, body)).reply as { value?: unknown };
    return typeof value === "number" && Number.isFinite(value) ? value : null;
  }

  /** Ends the process, whatever it is doing. */
  close() {
    this.#closed = true;
    this.#signal?.removeEventListener("abort", this.#stop);
    this.#process?.kill();
  }
}

const jobs = new AsyncLocalStorage<DocumentSession>();

/** Runs a job whose documents are opened in a process of its own, which is gone when this settles. */
export async function withDocuments<T>(options: { log?: Logger; warm: boolean }, work: (session: DocumentSession) => Promise<T>): Promise<T> {
  const session = new DocumentSession(options);
  try {
    if (options.warm) session.warm();
    return await jobs.run(session, () => work(session));
  } finally {
    session.close();
  }
}

let shared: DocumentProcess | null = null;
let idle: NodeJS.Timeout | undefined;
const sharedPool: Pool = {
  tail: Promise.resolve(),
  take() {
    clearTimeout(idle);
    if (!shared || shared.dead) shared = startProcess();
    return shared;
  },
  rest() {
    clearTimeout(idle);
    const resting = shared;
    idle = setTimeout(() => {
      resting?.kill();
      if (shared === resting) shared = null;
    }, IDLE_MS);
    idle.unref?.();
  },
};
/** The job's session or, outside a job, one of its own for each document over a process they share. */
export const currentDocuments = () => jobs.getStore() ?? new DocumentSession({ pool: sharedPool });
export const insideJob = () => jobs.getStore() !== undefined;
