// llama-server started, watched and stopped by the reader itself, behind the
// same LocalRuntime interface as the LM Studio runtime.
//
// Why it exists: LM Studio sizes the model to the free card memory on its own
// (`--fit on`, no `-ngl`), leaves under 1 GB free and, with other programs on
// the card, most loads of the 31 GB model never finished (docs/medicion-motor.md).
// Here the reader measures the free memory, decides how much of the model goes
// to the card, leaves a margin, checks the margin after loading, and owns the
// process: nothing else can stop, reuse or reach it.
import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import * as fsp from "node:fs/promises";
import { createServer } from "node:net";
import { homedir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { runProgram } from "../programs.ts";
import type {
  LlamaServerConfig,
  Logger,
  ManagedRuntimeConfig,
  RoleConfig,
} from "../types.ts";
import {
  RuntimeError,
  type Exec,
  type LocalRuntime,
  type RuntimeDevice,
  type RuntimeFailure,
  type RuntimeOptions,
  type RuntimeTools,
} from "./runtime.ts";

/** A llama-server process of ours. */
export interface ServerProcess {
  readonly pid: number | undefined;
  /** Exit code; null when killed. */
  readonly exited: Promise<number | null>;
  kill(): void;
}
export interface ProcessInfo {
  /** Executable path, or null when Windows does not say. */
  path: string | null;
  /** Creation time, ms since the epoch. */
  startedMs: number;
}
export interface LlamaDeps {
  /**
   * Starts the server without a window. Each output line goes to `onLine` and
   * nowhere else: output is never stored nor logged.
   */
  start(
    file: string,
    args: string[],
    env: Record<string, string>,
    onLine: (line: string) => void,
  ): ServerProcess;
  /** A port nobody listens on at 127.0.0.1 right now. */
  freePort(): Promise<number>;
  /** Live process with that id, or null when there is none. */
  processInfo(pid: number): Promise<ProcessInfo | null>;
  /** Ends a process by id (TerminateProcess on Windows). */
  killPid(pid: number): void;
  /** Whether a file exists. */
  exists(path: string): Promise<boolean>;
  /** Folder for our PID files; one file per reader process. */
  pidDir: string;
  files: {
    list(dir: string): Promise<string[]>;
    read(path: string): Promise<string>;
    write(path: string, text: string): Promise<void>;
    remove(path: string): Promise<void>;
  };
  /** This reader's process id and creation time. */
  owner: { pid: number; startedMs: number };
  /** Runs `fn` if this reader exits without stopping the server; returns the undo. */
  atExit(fn: () => void): () => void;
  /** The key the client must send. Random per start. */
  apiKey?(): string;
}
export interface LlamaRuntimeDeps {
  exec: Exec;
  fetch: typeof fetch;
  log: Logger;
  now(): number;
  sleep(ms: number): Promise<void>;
  tools: Pick<RuntimeTools, "nvidiaSmi" | "powershell">;
  llama: LlamaDeps;
}

const COMMAND_MS = 60_000;
const HEALTH_POLL_MS = 500;
const HEALTH_REQUEST_MS = 3_000;
const READY_PING_MS = 120_000;
const STOP_WAIT_MS = 10_000;
const SLOW_COOLDOWN_MS = 5 * 60_000;
/** An engine in doubt that takes longer than this to give one token is started again. */
const CHECK_MS = 20_000;
/** A load that failed is tried once more after a moment, unless it took so long that nobody would wait for another. */
const RETRY_WAIT_MS = 2_000;
const RETRY_WITHIN_MS = 60_000;
const RETRIED: readonly RuntimeFailure[] = ["load", "engine", "probe", "vram"];
/** How long a model of whole layers waits for room for all of them, and how long it goes without waiting after that. */
const WHOLE_WAIT_MS = 20_000;
const WHOLE_POLL_MS = 2_000;
const WHOLE_RETRY_MS = 10 * 60_000;
/** Attempts with a new port when the chosen one was taken in the meantime. */
const PORT_ATTEMPTS = 3;
/** Creation times compare within this tolerance (CIM rounds; uptime is approximate). */
const SAME_START_MS = 3_000;
const PID_PREFIX = "llama-server-";
const LOOPBACK = new Set(["127.0.0.1", "::1"]);

/** "~/" means this user's folder; everything else is taken as written. */
export function expandHome(path: string, home = homedir()) {
  return /^~[\\/]/.test(path) ? join(home, path.slice(2)) : path;
}
const samePath = (a: string | null, b: string) =>
  a !== null && resolve(a).toLowerCase() === resolve(b).toLowerCase();

/** What a server line means, as a code. Lines themselves are never kept. */
export function classifyLine(line: string): "port_busy" | "out_of_memory" | "load_failed" | null {
  if (/couldn'?t bind|address already in use|bind.*(fail|error)/i.test(line)) return "port_busy";
  if (/out of memory|cudaMalloc failed|failed to allocate|unable to allocate/i.test(line))
    return "out_of_memory";
  if (/failed to load model|error loading model|failed to open|unable to load model/i.test(line))
    return "load_failed";
  return null;
}

export interface Placement {
  device: RuntimeDevice;
  /** Layers whose experts stay on the card (all others: in RAM). */
  gpuLayers: number;
}
/**
 * Parts of the experts that go to the card when they do not all fit: always one of these, not as many as fit. The same
 * photo is read otherwise with another number of layers (measured: 3 of 4 blurred or dark ones), and the free memory
 * changes with every window that is open. Of the 40 layers of the usual model, 28, 20, 12 or none.
 */
const EXPERT_SHARES = [0.7, 0.5, 0.3, 0];
/**
 * How much of the model goes to the card, from the measured free memory:
 * everything but the margin, at `vramBaseMb` plus `vramPerLayerMb` for each
 * layer of experts, down to the next of EXPERT_SHARES. Null when even the base
 * does not fit. Whole layers are not rounded: their number changes the time
 * and not the answer (measured: 45 of 45 alike).
 */
export function placeModel(
  free: number,
  server: Pick<LlamaServerConfig, "vramMarginMb" | "vramBaseMb" | "vramPerLayerMb" | "expertLayers" | "wholeLayers">,
  minFreeVramMb: number,
): Placement | null {
  const budget = free - server.vramMarginMb;
  if (free < minFreeVramMb || budget < server.vramBaseMb) return null;
  const fit = Math.max(0, Math.min(server.expertLayers, Math.floor((budget - server.vramBaseMb) / server.vramPerLayerMb)));
  const gpuLayers = server.wholeLayers ? fit : stepDown(fit, server.expertLayers);
  return { device: gpuLayers >= server.expertLayers ? "gpu" : "gpu_partial", gpuLayers };
}

function stepDown(fit: number, layers: number) {
  if (fit >= layers) return layers;
  return EXPERT_SHARES.map((share) => Math.floor(layers * share)).find((step) => step <= fit) ?? 0;
}

/** Real process and file helpers for Windows (they also work elsewhere for tests by hand). */
export function realLlamaDeps(pidDir: string, exec: Exec, powershell: string): LlamaDeps {
  return {
    start(file, args, env, onLine) {
      let child;
      try {
        child = spawn(file, args, { windowsHide: true, stdio: ["ignore", "pipe", "pipe"], env });
      } catch {
        // Windows refused on the spot (EPERM): the same as one that ends at once.
        return { pid: undefined, exited: Promise.resolve(-1), kill: () => undefined };
      }
      for (const stream of [child.stdout, child.stderr]) {
        let rest = "";
        stream.setEncoding("utf8");
        stream.on("data", (chunk: string) => {
          // Only whole lines are looked at; a runaway line is cut, never kept.
          const lines = (rest + chunk).split(/\r?\n/);
          rest = (lines.pop() ?? "").slice(-4096);
          for (const line of lines) onLine(line);
        });
      }
      const exited = new Promise<number | null>((done) => {
        child.on("error", () => done(-1));
        child.on("exit", (code) => done(code));
      });
      return {
        pid: child.pid,
        exited,
        kill() {
          if (child.exitCode === null && child.signalCode === null) child.kill();
        },
      };
    },
    freePort: () =>
      new Promise((done, fail) => {
        const probe = createServer();
        probe.once("error", fail);
        probe.listen(0, "127.0.0.1", () => {
          const address = probe.address();
          const port = typeof address === "object" && address ? address.port : 0;
          probe.close(() => (port ? done(port) : fail(new Error("no port"))));
        });
      }),
    async processInfo(pid) {
      let out: string;
      try {
        out = await exec(
          powershell,
          [
            "-NoProfile",
            "-NonInteractive",
            "-Command",
            `$p = Get-CimInstance Win32_Process -Filter "ProcessId=${Math.trunc(pid)}"; if ($p) { [string]$p.ExecutablePath; $p.CreationDate.ToUniversalTime().ToString('o') }`,
          ],
          COMMAND_MS,
        );
      } catch {
        return null;
      }
      const [path = "", started = ""] = out.trim().split(/\r?\n/).map((s) => s.trim());
      const startedMs = Date.parse(started);
      if (!Number.isFinite(startedMs)) return null;
      return { path: path || null, startedMs };
    },
    killPid(pid) {
      try {
        process.kill(pid);
      } catch {
        /* Already gone. */
      }
    },
    exists: async (path) => {
      try {
        return (await fsp.stat(path)).isFile();
      } catch {
        return false;
      }
    },
    pidDir,
    files: {
      list: async (dir) => {
        try {
          return await fsp.readdir(dir);
        } catch {
          return [];
        }
      },
      read: (path) => fsp.readFile(path, "utf8"),
      write: async (path, text) => {
        await fsp.mkdir(dirname(path), { recursive: true });
        await fsp.writeFile(path, text, { mode: 0o600 });
      },
      remove: (path) => fsp.rm(path, { force: true }),
    },
    owner: {
      pid: process.pid,
      startedMs: Math.round(Date.now() - process.uptime() * 1000),
    },
    atExit(fn) {
      process.on("exit", fn);
      return () => process.off("exit", fn);
    },
  };
}

interface PidRecord {
  pid: number;
  executable: string;
  startedMs: number | null;
  ownerPid: number;
  ownerStartedMs: number;
}

export function createLlamaServerRuntime(
  config: ManagedRuntimeConfig,
  role: Pick<RoleConfig, "model" | "images" | "extraBody" | "promptFormat">,
  deps: LlamaRuntimeDeps,
  options: RuntimeOptions & {
    /** Card memory to leave for a companion engine that is not loaded yet, when it fits. */
    reserveMb?(): number;
  } = {},
): LocalRuntime {
  const server = config.llamaServer;
  if (!server) throw new Error("llama-server settings required");
  const executable = expandHome(server.executable);
  const model = expandHome(server.model);
  const mmproj = server.mmproj ? expandHome(server.mmproj) : null;
  if (role.images && !mmproj) throw new Error("Vision projector required");
  const libraryDirs = server.libraryDirs.map((d) => expandHome(d));
  const llama = deps.llama;
  const probing = (options.probe ?? true) || config.minTokensPerSecond > 0;
  // One file per runtime: two runtimes in one reader never share a file.
  const pidFile = join(llama.pidDir, `${PID_PREFIX}${llama.owner.pid}-${randomBytes(4).toString("hex")}.json`);

  let state: "stopped" | "starting" | "ready" = "stopped";
  let failure: RuntimeFailure | null = null;
  let device: RuntimeDevice | null = null;
  let speed: number | null = null;
  let slowUntil = 0;
  let noWaitUntil = 0;
  let pending: Promise<void> | null = null;
  let lastFree: number | null = null;
  let orphansChecked = false;
  let child: { proc: ServerProcess; port: number; key: string; exit: number | null | undefined; codes: Set<string>; undoExit: () => void } | null = null;

  function setFailure(next: RuntimeFailure | null) {
    if (next === failure) return;
    failure = next;
    if (next)
      deps.log.warn("runtime_waiting", {
        failure: next,
        ...(lastFree === null ? {} : { freeVramMb: lastFree }),
        ...(next === "slow" && speed !== null ? { tokensPerSecond: speed } : {}),
      });
    else deps.log.info("runtime_recovered");
  }
  async function freeVramMb() {
    try {
      const out = await deps.exec(
        deps.tools.nvidiaSmi,
        ["--query-gpu=memory.free", "--format=csv,noheader,nounits"],
        COMMAND_MS,
      );
      const free = Number(out.trim().split(/\r?\n/)[0]);
      return Number.isFinite(free) && out.trim() ? free : null;
    } catch {
      return null;
    }
  }

  // ------------------------------------------------------------ processes

  async function gone(pid: number, path: string, startedMs: number | null) {
    const info = await llama.processInfo(pid);
    return !info || !samePath(info.path, path) || (startedMs !== null && Math.abs(info.startedMs - startedMs) > SAME_START_MS);
  }
  /** Kills one process of ours by id and waits until it is really gone. */
  async function killAndWait(pid: number, path: string, startedMs: number | null) {
    llama.killPid(pid);
    const until = deps.now() + STOP_WAIT_MS;
    while (deps.now() < until) {
      if (await gone(pid, path, startedMs)) return true;
      await deps.sleep(250);
    }
    return gone(pid, path, startedMs);
  }
  /**
   * A server left behind by a reader that died without stopping it. Only our
   * own PID files are read, only when the reader that wrote one is gone, and
   * only a process with the recorded executable AND creation time is killed:
   * LM Studio's own llama-server, or anything else, is never touched.
   */
  async function cleanOrphans() {
    for (const name of await llama.files.list(llama.pidDir)) {
      if (!name.startsWith(PID_PREFIX) || !name.endsWith(".json")) continue;
      const path = join(llama.pidDir, name);
      let record: PidRecord;
      try {
        record = JSON.parse(await llama.files.read(path)) as PidRecord;
      } catch {
        continue;
      }
      if (
        typeof record?.pid !== "number" ||
        typeof record.executable !== "string" ||
        typeof record.ownerPid !== "number" ||
        typeof record.ownerStartedMs !== "number"
      )
        continue;
      const owner = await llama.processInfo(record.ownerPid);
      const ownerAlive =
        owner !== null && Math.abs(owner.startedMs - record.ownerStartedMs) <= SAME_START_MS;
      if (ownerAlive) continue; // a reader that is still running owns it
      const info = await llama.processInfo(record.pid);
      const ours =
        info !== null &&
        basename(record.executable).toLowerCase() === "llama-server.exe" &&
        samePath(info.path, record.executable) &&
        record.startedMs !== null &&
        Math.abs(info.startedMs - record.startedMs) <= SAME_START_MS;
      if (ours) {
        if (await killAndWait(record.pid, record.executable, record.startedMs))
          deps.log.warn("orphan_stopped");
        else {
          deps.log.warn("orphan_not_stopped");
          continue;
        }
      }
      await llama.files.remove(path).catch(() => undefined);
    }
  }
  /** Listening sockets on our port: only loopback, and only our process. */
  async function loopbackOwn(port: number, pid: number | undefined) {
    let out: string;
    try {
      out = await deps.exec(
        deps.tools.powershell,
        [
          "-NoProfile",
          "-NonInteractive",
          "-Command",
          `Get-NetTCPConnection -LocalPort ${port} -State Listen -ErrorAction Stop | ForEach-Object { $_.LocalAddress + ' ' + $_.OwningProcess }`,
        ],
        COMMAND_MS,
      );
    } catch {
      throw new RuntimeError("not_loopback");
    }
    const rows = out.trim().split(/\r?\n/).map((r) => r.trim().split(/\s+/)).filter((r) => r[0]);
    if (!rows.length || !rows.every(([address, owner]) => LOOPBACK.has(address) && Number(owner) === pid))
      throw new RuntimeError("not_loopback");
  }

  function serverArgs(place: Placement, port: number) {
    const args = [
      "-m", model,
      ...(role.images && mmproj ? ["--mmproj", mmproj] : ["--no-mmproj"]),
      "--host", "127.0.0.1",
      "--port", String(port),
      "-c", String(server!.contextLength),
      "-np", "1",
      // A full context ends the answer (finish "length") or refuses the request; it never drops the start of a document.
      "--no-context-shift",
      // Placement is ours, measured: the engine must not refit it.
      "--fit", "off",
      "--no-webui",
      "--no-slots",
      "--offline",
      // No prompt cache: nothing of a document is kept between requests.
      "--cache-ram", "0",
      "--log-verbosity", "2",
      "--log-colors", "off",
    ];
    if (place.device === "cpu") args.push("-ngl", "0", "--device", "none", "--no-mmproj-offload");
    else if (server!.wholeLayers) args.push("-ngl", place.device === "gpu" ? "all" : String(place.gpuLayers));
    else args.push("-ngl", "all", "--n-cpu-moe", String(server!.expertLayers - place.gpuLayers));
    return [...args, ...config.args];
  }
  function serverEnv(key: string) {
    // Inherited LLAMA_* variables could change where it listens or what it logs.
    const env: Record<string, string> = {};
    for (const [k, v] of Object.entries(process.env))
      if (v !== undefined && !/^LLAMA_/i.test(k) && k.toUpperCase() !== "PATH") env[k] = v;
    const path = process.env.PATH ?? process.env.Path ?? "";
    env.PATH = [...libraryDirs, dirname(executable), path].filter(Boolean).join(";");
    env.LLAMA_API_KEY = key;
    return env;
  }

  async function chat(maxTokens: number, prompt: string, timeoutMs: number) {
    if (!child) throw new Error("not running");
    // With the reader's own prompts the model's template is never used, so it is not what gets tried here.
    const own = role.promptFormat !== undefined;
    const response = await deps.fetch(`http://127.0.0.1:${child.port}${own ? "/completion" : "/v1/chat/completions"}`, {
      method: "POST",
      redirect: "error",
      headers: { "Content-Type": "application/json", Authorization: "Bearer " + child.key },
      signal: AbortSignal.timeout(Math.max(1_000, timeoutMs)),
      body: JSON.stringify(own ? { prompt, temperature: 0, n_predict: maxTokens, cache_prompt: false, stream: false } : {
        ...role.extraBody,
        model: role.model,
        temperature: 0,
        max_tokens: maxTokens,
        stream: false,
        messages: [{ role: "user", content: prompt }],
      }),
    });
    if (!response.ok) {
      await response.body?.cancel().catch(() => undefined);
      throw new Error("status " + response.status);
    }
    const answer = (await response.json()) as { usage?: { completion_tokens?: unknown }; tokens_predicted?: unknown; timings?: { predicted_per_second?: unknown } };
    return { tokens: own ? answer.tokens_predicted : answer.usage?.completion_tokens, perSecond: answer.timings?.predicted_per_second };
  }
  async function healthy(port: number) {
    try {
      const response = await deps.fetch(`http://127.0.0.1:${port}/health`, {
        redirect: "error",
        signal: AbortSignal.timeout(HEALTH_REQUEST_MS),
      });
      await response.body?.cancel().catch(() => undefined);
      return response.ok;
    } catch {
      return false;
    }
  }

  async function writePid(proc: ServerProcess) {
    if (proc.pid === undefined) return;
    const info = await llama.processInfo(proc.pid);
    const record: PidRecord = {
      pid: proc.pid,
      executable,
      startedMs: info && samePath(info.path, executable) ? info.startedMs : null,
      ownerPid: llama.owner.pid,
      ownerStartedMs: llama.owner.startedMs,
    };
    await llama.files.write(pidFile, JSON.stringify(record) + "\n").catch(() => {
      deps.log.warn("pid_file_failed");
    });
    return record.startedMs;
  }
  /** What was said by doubt(), and how many requests in a row failed. */
  let doubted: "check" | "restart" | "reload" | null = null;
  let failedRequests = 0;
  let childStarted: number | null = null;
  /** Ends our server, if any, and checks it is gone. */
  async function kill() {
    const current = child;
    if (!current) return true;
    current.proc.kill();
    await Promise.race([current.proc.exited, deps.sleep(STOP_WAIT_MS)]);
    let ok = current.exit !== undefined || current.proc.pid === undefined;
    if (current.proc.pid !== undefined)
      ok = (await gone(current.proc.pid, executable, childStarted)) || (await killAndWait(current.proc.pid, executable, childStarted));
    if (!ok) return false;
    current.undoExit();
    child = null;
    childStarted = null;
    await llama.files.remove(pidFile).catch(() => undefined);
    return true;
  }

  /** Starts the server with this placement; ready means health, our socket only, and one token. */
  async function launch(place: Placement, deadline: number) {
    for (let attempt = 1; ; attempt++) {
      const port = await llama.freePort();
      const key = llama.apiKey?.() ?? randomBytes(32).toString("base64url");
      const codes = new Set<string>();
      const proc = llama.start(executable, serverArgs(place, port), serverEnv(key), (line) => {
        const code = classifyLine(line);
        if (code && !codes.has(code)) {
          codes.add(code);
          deps.log.warn("engine_output", { status: code });
        }
      });
      const current = { proc, port, key, exit: undefined as number | null | undefined, codes, undoExit: () => undefined as void };
      child = current;
      void proc.exited.then((code) => {
        current.exit = code;
      });
      current.undoExit = llama.atExit(() => proc.kill());
      childStarted = (await writePid(proc)) ?? null;
      while (deps.now() < deadline && current.exit === undefined && !(await healthy(port)))
        await deps.sleep(HEALTH_POLL_MS);
      if (current.exit !== undefined) {
        // Ended before it was healthy.
        deps.log.warn("engine_exited", { status: String(current.exit) });
        await kill();
        if (codes.has("port_busy") && attempt < PORT_ATTEMPTS) continue;
        if (codes.has("out_of_memory")) throw new RuntimeError("vram");
        throw new RuntimeError(codes.size ? "load" : "engine");
      }
      if (deps.now() >= deadline) {
        deps.log.warn("load_timeout", { ms: config.startTimeoutSeconds * 1000 });
        throw new RuntimeError("load");
      }
      try {
        await loopbackOwn(port, proc.pid);
      } catch (error) {
        // Something else answers on that port: never send it anything.
        await kill();
        if (attempt < PORT_ATTEMPTS) continue;
        throw error;
      }
      try {
        await chat(1, "Say OK.", Math.min(READY_PING_MS, deadline - deps.now()));
      } catch {
        throw new RuntimeError(codes.has("out_of_memory") ? "vram" : "load");
      }
      return;
    }
  }

  /** Tokens a second while it writes, as the engine itself counts them; by the clock when it does not say. */
  async function measure() {
    const started = deps.now();
    let answer: Awaited<ReturnType<typeof chat>>;
    try {
      answer = await chat(64, "Count from 1 to 40, separated by spaces.", config.startTimeoutSeconds * 1000);
    } catch {
      throw new RuntimeError("probe");
    }
    const { tokens, perSecond } = answer;
    if (typeof tokens !== "number" || tokens <= 0) return null;
    const speed = typeof perSecond === "number" && Number.isFinite(perSecond) && perSecond > 0 ? perSecond : tokens / Math.max(0.001, (deps.now() - started) / 1000);
    return Math.round(speed * 10) / 10;
  }
  async function probe() {
    let measured = await measure();
    // One slow answer can be the PC being busy at that moment: five minutes with one reader less need two.
    if (measured !== null && measured < config.minTokensPerSecond) measured = Math.max(measured, (await measure()) ?? 0);
    if (measured === null) return;
    speed = measured;
    if (speed < config.minTokensPerSecond) {
      deps.log.warn("slow_model", { tokensPerSecond: speed });
      slowUntil = deps.now() + SLOW_COOLDOWN_MS;
      throw new RuntimeError("slow");
    }
    deps.log.info("model_speed", { tokensPerSecond: speed });
  }

  /** What stays free after loading: the margin and, when it fits, the companion's memory. */
  let margin = server.vramMarginMb;
  function choose(free: number | null): Placement {
    if (server!.cpuOnly) return { device: "cpu", gpuLayers: 0 };
    const reserve = options.reserveMb?.() ?? 0;
    const withRoom = { ...server!, vramMarginMb: server!.vramMarginMb + reserve };
    // On a busy card this model goes first: without room for the companion, what needs it waits for a person.
    const room = free === null || !reserve ? null : placeModel(free, withRoom, config.minFreeVramMb);
    margin = room ? withRoom.vramMarginMb : server!.vramMarginMb;
    const place = room ?? (free === null ? null : placeModel(free, server!, config.minFreeVramMb));
    if (place) return place;
    if (config.allowCpu) {
      deps.log.warn("cpu_mode", free === null ? {} : { freeVramMb: free });
      return { device: "cpu", gpuLayers: 0 };
    }
    throw new RuntimeError(free === null ? "vram_unknown" : "vram");
  }

  /** The engine that is loaded can go on: it is there, it says so and nothing puts it in doubt. */
  async function wellLoaded() {
    if (!child || child.exit !== undefined || !(await healthy(child.port))) return deps.log.warn("model_gone"), false;
    if (doubted === "check")
      try {
        await chat(1, "Say OK.", CHECK_MS);
        doubted = null;
      } catch {
        doubted = "restart";
      }
    if (doubted === null) return true;
    // It says it is well, but a reading failed or it gives no token: only a new process mends that.
    deps.log.warn("engine_restarted");
    return false;
  }

  /**
   * The second reader is 3 to 6 times slower with a few layers off the card (measured), and what is missing is often the
   * memory the first one is still giving back: it is waited for a moment, saying why. The answer is the same either way,
   * so after that it is loaded as it fits; and not waited for again for a while, when another program holds the memory.
   */
  async function chooseWhole(): Promise<Placement> {
    lastFree = await freeVramMb();
    if (!server!.wholeLayers || lastFree === null || options.reserveMb?.() || deps.now() < noWaitUntil) return choose(lastFree);
    const short = () => placeModel(lastFree!, server!, 0)?.device !== "gpu";
    const until = deps.now() + WHOLE_WAIT_MS;
    while (short() && deps.now() < until) {
      setFailure("vram");
      await deps.sleep(WHOLE_POLL_MS);
      lastFree = (await freeVramMb()) ?? lastFree;
    }
    if (short()) noWaitUntil = deps.now() + WHOLE_RETRY_MS;
    return choose(lastFree);
  }

  async function start() {
    if (state === "ready") {
      if (await wellLoaded()) return;
      if (!(await kill())) throw new RuntimeError("unload");
      state = "stopped";
      device = null;
    }
    if (deps.now() < slowUntil) throw new RuntimeError("slow");
    const started = deps.now();
    for (let attempt = 1; ; attempt++)
      try {
        launched = false;
        return await load();
      } catch (error) {
        const reason = error instanceof RuntimeError ? error.reason : null;
        // With no room on the card, or no file, nothing was started: trying again at once would change nothing.
        if (attempt > 1 || !launched || !reason || !RETRIED.includes(reason) || child || deps.now() - started > RETRY_WITHIN_MS) throw error;
        deps.log.warn("load_retry", { failure: reason });
        await deps.sleep(RETRY_WAIT_MS);
      }
  }
  /** The last load got as far as starting the engine. */
  let launched = false;
  async function load() {
    state = "starting";
    doubted = null;
    failedRequests = 0;
    try {
      if (!orphansChecked) {
        orphansChecked = true;
        await cleanOrphans().catch(() => deps.log.warn("orphan_check_failed"));
      }
      if (!(await llama.exists(executable)) || !(await llama.exists(model)) || (role.images && mmproj && !(await llama.exists(mmproj))))
        throw new RuntimeError("engine");
      let place = await chooseWhole();
      const started = deps.now();
      const deadline = started + config.startTimeoutSeconds * 1000;
      launched = true;
      await launch(place, deadline);
      let after = place.device === "cpu" ? null : await freeVramMb();
      // The margin is measured, not assumed: if the card has less free than
      // promised, fewer layers go to the card and the server starts once more.
      if (after !== null && after < margin && place.device !== "cpu" && server!.expertLayers > 0) {
        const short = margin - after;
        const fit = Math.max(0, place.gpuLayers - Math.ceil(short / server!.vramPerLayerMb) - 1);
        const fewer = server!.wholeLayers ? fit : stepDown(fit, server!.expertLayers);
        deps.log.warn("margin_short", { freeVramMb: after, gpuLayers: fewer });
        if (!(await kill())) throw new RuntimeError("unload");
        lastFree = await freeVramMb();
        if (lastFree !== null && lastFree - server!.vramMarginMb < server!.vramBaseMb && !config.allowCpu)
          throw new RuntimeError("vram");
        place = { device: "gpu_partial", gpuLayers: fewer };
        await launch(place, deps.now() + config.startTimeoutSeconds * 1000);
        after = await freeVramMb();
        if (after !== null && after < margin) deps.log.warn("margin_still_short", { freeVramMb: after });
      }
      device = place.device;
      if (probing) await probe();
      state = "ready";
      deps.log.info("model_ready", {
        ms: deps.now() - started,
        status: device,
        gpuLayers: place.gpuLayers,
        ...(lastFree === null ? {} : { freeVramMb: lastFree }),
        ...(lastFree === null || after === null ? {} : { usedVramMb: Math.max(0, lastFree - after) }),
      });
    } catch (error) {
      await kill().catch(() => false);
      state = "stopped";
      device = null;
      throw error;
    }
  }

  return {
    identifier: role.model,
    // After two failed requests in a row it is not asked again until it has been started anew.
    state: () => (state === "ready" && failedRequests > 1 ? "stopped" : state),
    doubt(how) {
      if (state !== "ready") return;
      if (how === "reload") doubted = how;
      if (doubted === "reload") return;
      failedRequests = how === "restart" ? failedRequests + 1 : how === null ? 0 : failedRequests;
      if (how === null || doubted !== "restart") doubted = how;
    },
    reason: () => failure,
    device: () => device,
    tokensPerSecond: () => speed,
    endpoint: () => ({
      baseUrl: child ? `http://127.0.0.1:${child.port}/v1` : "http://127.0.0.1:9/v1",
      apiKey: child?.key ?? null,
    }),
    ensureReady() {
      if (!pending)
        pending = (async () => {
          try {
            await start();
            setFailure(null);
          } catch (error) {
            const reason = error instanceof RuntimeError ? error.reason : "server";
            setFailure(reason);
            throw error instanceof RuntimeError ? error : new RuntimeError(reason);
          }
        })().finally(() => {
          pending = null;
        });
      return pending;
    },
    async stop() {
      if (pending) await pending.catch(() => undefined);
      const had = child !== null;
      if (!(await kill())) {
        deps.log.warn("unload_failed");
        throw new RuntimeError("unload");
      }
      state = "stopped";
      device = null;
      if (had) deps.log.info("model_unloaded");
    },
  };
}

/** The engine's own version line ("1.2.0-dev b4db4eb"), or null. Runs nothing else. */
export function llamaServerVersion(server: LlamaServerConfig): Promise<string | null> {
  const executable = expandHome(server.executable);
  const path = [...server.libraryDirs.map((d) => expandHome(d)), dirname(executable), process.env.PATH ?? ""].join(";");
  return new Promise((done) =>
    runProgram(
      executable,
      ["--version"],
      { windowsHide: true, timeout: 20_000, env: { ...process.env, PATH: path } },
      (error, stdout, stderr) => {
        const text = `${stdout}\n${stderr}`;
        const match = /version:\s*([\w.+-]+)(?:\s*\(build \d+, commit (\w+)\))?/i.exec(text);
        done(error || !match ? null : [match[1], match[2]].filter(Boolean).join(" "));
      },
    ),
  );
}
