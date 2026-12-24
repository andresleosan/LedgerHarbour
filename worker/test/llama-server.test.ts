import { basename, join } from "node:path";
import { singleModel } from "./support/single-model.ts";
import { expect, it } from "vitest";
import {
  classifyLine,
  createLlamaServerRuntime,
  placeModel,
  type LlamaDeps,
  type ServerProcess,
} from "../src/model/llama-server.ts";
import type { ServerClient } from "../src/api-client.ts";
import { runLoop } from "../src/loop.ts";
import { createLlmClient } from "../src/model/llm-client.ts";
import { readerLlm } from "../src/main.ts";
import type { LlamaServerConfig, LogFields, ManagedRuntimeConfig } from "../src/types.ts";

// Built with this platform's path rules, like the runtime builds them, so the suite also runs on Linux.
const EXE = join("C:\\Engine", "llama-server.exe");
const STATE = "C:\\State";
const server: LlamaServerConfig = {
  executable: EXE,
  libraryDirs: ["C:\\Engine\\cuda"],
  model: "C:\\Models\\Synthetic-GGUF\\synthetic-00001-of-00002.gguf",
  mmproj: "C:\\Models\\Synthetic-GGUF\\mmproj.gguf",
  contextLength: 16384,
  expertLayers: 40,
  vramBaseMb: 4700,
  vramPerLayerMb: 370,
  vramMarginMb: 2500,
};
const base: ManagedRuntimeConfig = {
  manage: true,
  engine: "llama-server",
  command: "lms",
  args: ["--load-mode", "none"],
  healthUrl: "http://127.0.0.1:1234/v1/models",
  minFreeVramMb: 7200,
  allowCpu: false,
  gpuOffload: { partial: 0.15, full: 0.8 },
  minTokensPerSecond: 0,
  startTimeoutSeconds: 60,
  llamaServer: server,
};
const role = { model: "reader", images: true, extraBody: { reasoning_effort: "none" } };
const KEY = "synthetic-key-that-must-never-be-logged";

type Mode = "ok" | "bind_fails" | "never_healthy" | "blocked" | "oom";
interface Machine {
  /** Free card memory with no server of ours running; null = nvidia-smi fails. */
  free?: number | null;
  /** Card memory our server really takes beyond the table (other programs growing, buffers). */
  extraUse?: number;
  /** What each start does, in order; the last one repeats. */
  modes?: Mode[];
  /** Who listens on the port, instead of our own process on loopback. */
  listener?: (pid: number) => string;
  /** Processes alive before we start: pid → executable and creation time. */
  processes?: Map<number, { path: string; startedMs: number }>;
  /** PID files already in the folder. */
  pidFiles?: Record<string, string>;
  /** What the engine says of its own speed in each answer, in order; the last one repeats. Null: it does not say. */
  speeds?: (number | null)[];
  /** Pids of servers that answer /health and nothing else. */
  mute?: Set<number>;
  /** Our server ignores being killed by its handle (only a kill by id ends it). */
  stubborn?: boolean;
}

function setup(machine: Machine = {}, config: Partial<ManagedRuntimeConfig> = {}, options: { probe?: boolean; reserveMb?: () => number } = {}) {
  let clock = 1_000_000;
  let nextPid = 9000;
  let nextPort = 40001;
  const processes = machine.processes ?? new Map<number, { path: string; startedMs: number }>();
  const files = new Map<string, string>(Object.entries(machine.pidFiles ?? {}).map(([k, v]) => [join(STATE, k), v]));
  const starts: { args: string[]; env: Record<string, string>; pid: number; port: number }[] = [];
  const killedPids: number[] = [];
  const chats: { url: string; body: Record<string, unknown>; auth: string | null }[] = [];
  const events: [string, string, LogFields | undefined][] = [];
  const atExit: (() => void)[] = [];
  const running = new Map<number, { mode: Mode; gpuLayers: number; end(code: number | null): void; port: number }>();

  const freeNow = () => {
    if (machine.free == null) return null;
    let used = 0;
    for (const r of running.values())
      if (r.mode === "ok" || r.mode === "never_healthy")
        used += server.vramBaseMb + server.vramPerLayerMb * r.gpuLayers - 300 + (machine.extraUse ?? 0);
    return machine.free - used;
  };
  const llama: LlamaDeps = {
    start(file, args, env, onLine) {
      const pid = nextPid++;
      const port = Number(args[args.indexOf("--port") + 1]);
      const modes = machine.modes ?? ["ok"];
      const mode = modes[Math.min(starts.length, modes.length - 1)];
      starts.push({ args, env, pid, port });
      const n = args.includes("--n-cpu-moe") ? Number(args[args.indexOf("--n-cpu-moe") + 1]) : 40;
      let end: (code: number | null) => void = () => undefined;
      const exited = new Promise<number | null>((done) => (end = done));
      processes.set(pid, { path: file, startedMs: clock });
      const entry = {
        mode,
        gpuLayers: 40 - n,
        port,
        end: (code: number | null) => {
          running.delete(pid);
          processes.delete(pid);
          end(code);
        },
      };
      running.set(pid, entry);
      if (mode === "bind_fails") {
        onLine("E srv  init: couldn't bind HTTP server socket, hostname: 127.0.0.1, port: " + port);
        entry.end(1);
      }
      if (mode === "blocked") entry.end(-1058471934);
      if (mode === "oom") {
        onLine("E ggml_backend_cuda_buffer_type_alloc_buffer: allocating 9000 MiB on device 0: cudaMalloc failed: out of memory");
        entry.end(1);
      }
      const proc: ServerProcess = {
        pid,
        exited,
        kill: () => {
          if (!machine.stubborn) running.get(pid)?.end(null);
        },
      };
      return proc;
    },
    freePort: async () => nextPort++,
    processInfo: async (pid) => {
      const p = processes.get(pid);
      return p ? { path: p.path, startedMs: p.startedMs } : null;
    },
    killPid(pid) {
      killedPids.push(pid);
      const r = running.get(pid);
      if (r) r.end(null);
      else processes.delete(pid);
    },
    exists: async () => true,
    pidDir: STATE,
    files: {
      list: async () => [...files.keys()].map((k) => basename(k)),
      read: async (path) => {
        const text = files.get(path);
        if (text === undefined) throw new Error("missing");
        return text;
      },
      write: async (path, text) => void files.set(path, text),
      remove: async (path) => void files.delete(path),
    },
    owner: { pid: 4242, startedMs: 500_000 },
    atExit(fn) {
      atExit.push(fn);
      return () => atExit.splice(atExit.indexOf(fn), 1);
    },
    apiKey: () => KEY,
  };
  processes.set(4242, { path: "C:\\node\\node.exe", startedMs: 500_000 });
  const fetchFake = (async (url: string | URL | Request, init?: RequestInit) => {
    const u = new URL(String(url));
    const target = [...running.values()].find((r) => r.port === Number(u.port));
    if (u.pathname === "/health") {
      clock += 500;
      if (!target || target.mode !== "ok") throw new Error("refused");
      return new Response('{"status":"ok"}');
    }
    const headers = new Headers(init?.headers);
    chats.push({ url: String(url), body: JSON.parse(String(init?.body)), auth: headers.get("authorization") });
    if (!target) throw new Error("refused");
    if (headers.get("authorization") !== "Bearer " + KEY) return new Response("{}", { status: 401 });
    if (machine.mute?.has([...running].find(([, r]) => r === target)![0])) return new Response("{}", { status: 500 });
    clock += 2000;
    const speed = machine.speeds && machine.speeds.length > 1 ? machine.speeds.shift() : machine.speeds?.[0];
    return new Response(JSON.stringify({ ...(speed ? { timings: { predicted_per_second: speed } } : {}), usage: { completion_tokens: 40 }, choices: [{ message: { content: "1 2 3" } }] }));
  }) as typeof fetch;
  const runtime = createLlamaServerRuntime(
    { ...base, ...config },
    role,
    {
      exec: async (file, args) => {
        if (file === "smi") {
          const free = freeNow();
          if (free === null) throw new Error("no smi");
          return String(free) + "\r\n";
        }
        const port = Number(/-LocalPort (\d+)/.exec(args.join(" "))?.[1]);
        const pid = [...running.entries()].find(([, r]) => r.port === port)?.[0] ?? 0;
        return (machine.listener ? machine.listener(pid) : `127.0.0.1 ${pid}`) + "\r\n";
      },
      fetch: fetchFake,
      log: {
        info: (e, f) => events.push(["info", e, f]),
        warn: (e, f) => events.push(["warn", e, f]),
      },
      now: () => clock,
      sleep: async (ms) => {
        clock += ms;
      },
      tools: { nvidiaSmi: "smi", powershell: "ps" },
      llama,
    },
    { probe: options.probe ?? false, reserveMb: options.reserveMb },
  );
  return { runtime, fetch: fetchFake, starts, killedPids, chats, events, files, atExit, running, processes };
}
const flag = (args: string[], name: string) => args[args.indexOf(name) + 1];

it("places the model from the measured free memory, leaving the margin", () => {
  // Always one of a few steps: 36 would fit in the 20.8 GB measured on the target PC, and 32 in its 19.1 on another day.
  for (const free of [20841, 19152, 17560]) expect(placeModel(free, server, 7200)).toEqual({ device: "gpu_partial", gpuLayers: 28 });
  expect(placeModel(17559, server, 7200)).toEqual({ device: "gpu_partial", gpuLayers: 20 });
  // Whole layers go as they fit: their number does not change the answer.
  expect(placeModel(17559, { ...server, wholeLayers: true }, 7200)!.gpuLayers).toBe(27);
  expect(placeModel(40000, server, 7200)).toEqual({ device: "gpu", gpuLayers: 40 });
  expect(placeModel(12000, server, 7200)).toEqual({ device: "gpu_partial", gpuLayers: 12 });
  expect(placeModel(7200, server, 7200)).toEqual({ device: "gpu_partial", gpuLayers: 0 });
  expect(placeModel(7199, server, 7200)).toBeNull();
  expect(placeModel(650, server, 0)).toBeNull();
});

it("starts its own server on loopback with explicit layers, a random key in the environment, and checks it answers", async () => {
  const s = setup({ free: 20841 });
  await s.runtime.ensureReady();
  expect(s.runtime.state()).toBe("ready");
  expect(s.runtime.device()).toBe("gpu_partial");
  const [{ args, env, port }] = s.starts;
  expect(flag(args, "--host")).toBe("127.0.0.1");
  expect(flag(args, "--port")).toBe(String(port));
  expect(flag(args, "-ngl")).toBe("all");
  expect(flag(args, "--n-cpu-moe")).toBe("12");
  expect(flag(args, "-c")).toBe("16384");
  expect(flag(args, "-np")).toBe("1");
  expect(flag(args, "--fit")).toBe("off");
  expect(flag(args, "--mmproj")).toBe(server.mmproj);
  expect(args).toEqual(expect.arrayContaining(["--no-context-shift", "--no-webui", "--no-slots", "--offline", "--load-mode"]));
  expect(args.join(" ")).not.toMatch(/0\.0\.0\.0|api-key|log-prompts|log-file|--verbose/);
  expect(env.LLAMA_API_KEY).toBe(KEY);
  expect(env.PATH.split(";")[0]).toBe("C:\\Engine\\cuda");
  // One token through the authenticated API is what makes it ready.
  expect(s.chats).toHaveLength(1);
  expect(s.chats[0]).toMatchObject({ auth: "Bearer " + KEY, body: { max_tokens: 1, reasoning_effort: "none" } });
  expect(s.runtime.endpoint()).toEqual({ baseUrl: `http://127.0.0.1:${port}/v1`, apiKey: KEY });
  expect(s.events).toContainEqual(["info", "model_ready", expect.objectContaining({ gpuLayers: 28, status: "gpu_partial" })]);
});

it("leaves room for a companion engine when it fits, and goes first when it does not", async () => {
  const roomy = setup({ free: 18000 }, {}, { reserveMb: () => 2800 });
  await roomy.runtime.ensureReady();
  // (18000 - 2500 - 2800 - 4700) / 370 is 21: 20 of 40 on the card.
  expect(flag(roomy.starts[0].args, "--n-cpu-moe")).toBe("20");
  expect(roomy.starts).toHaveLength(1);
  const busy = setup({ free: 8000 }, {}, { reserveMb: () => 2800 });
  await busy.runtime.ensureReady();
  expect(flag(busy.starts[0].args, "--n-cpu-moe")).toBe("40");
  const loaded = setup({ free: 18000 }, {}, { reserveMb: () => 0 });
  await loaded.runtime.ensureReady();
  expect(flag(loaded.starts[0].args, "--n-cpu-moe")).toBe("12");
});

it("a model of whole layers waits a moment for room for all of them, saying why, and then goes as it fits", async () => {
  // 52 layers of 300 MB over a base of 2200, 700 to spare: whole from 18500.
  const whole = { ...server, expertLayers: 52, vramBaseMb: 2200, vramPerLayerMb: 300, vramMarginMb: 700, wholeLayers: true };
  const config = { llamaServer: whole, minFreeVramMb: 12300, args: [] };
  // The memory of the model before comes back while it waits.
  let reads = 0;
  const said: (string | null)[] = [];
  const s = setup({ get free() { said.push(s?.runtime.reason() ?? null); return reads++ < 8 ? 18000 : 19000; } }, config);
  await s.runtime.ensureReady();
  expect(said).toContain("vram");
  expect(flag(s.starts[0].args, "-ngl")).toBe("all");
  expect(s.runtime.reason()).toBeNull();
  // Another program keeps it: slower, but read, and the next load does not wait again.
  const held = setup({ free: 18000 }, config);
  await held.runtime.ensureReady();
  expect(flag(held.starts[0].args, "-ngl")).toBe("50");
  await held.runtime.stop();
  await held.runtime.ensureReady();
  expect(held.events.filter(([, event]) => event === "runtime_waiting")).toEqual([["warn", "runtime_waiting", { failure: "vram", freeVramMb: 18000 }]]);
});

it("a small model runs whole on the card or not at all", async () => {
  const small = { ...server, expertLayers: 0, vramBaseMb: 2400, vramPerLayerMb: 1, vramMarginMb: 400 };
  const s = setup({ free: 2900 }, { llamaServer: small, minFreeVramMb: 2800, args: [] });
  await s.runtime.ensureReady();
  expect(s.runtime.device()).toBe("gpu");
  expect(s.starts).toHaveLength(1);
  expect(flag(s.starts[0].args, "--n-cpu-moe")).toBe("0");
  const full = setup({ free: 2700 }, { llamaServer: small, minFreeVramMb: 2800, args: [] });
  await expect(full.runtime.ensureReady()).rejects.toMatchObject({ reason: "vram" });
  expect(full.starts).toHaveLength(0);
});

it("never writes the key to a log line or to the PID file", async () => {
  const s = setup({ free: 20841 });
  await s.runtime.ensureReady();
  expect(JSON.stringify(s.events)).not.toContain(KEY);
  expect([...s.files.values()].join("\n")).not.toContain(KEY);
  expect(s.starts[0].args.join(" ")).not.toContain(KEY);
  await s.runtime.stop();
  expect(JSON.stringify(s.events)).not.toContain(KEY);
});

it("the model client sends the runtime's current key to its current port", async () => {
  const s = setup({ free: 20841 });
  await s.runtime.ensureReady();
  const seen: { url: string; auth: string | null }[] = [];
  const llm = createLlmClient(
    { baseUrl: "http://127.0.0.1:1234/v1", model: "reader", images: true, extraBody: {}, thinkingLowBody: {} },
    (async (url: string | URL | Request, init?: RequestInit) => {
      seen.push({ url: String(url), auth: new Headers(init?.headers).get("authorization") });
      return new Response(JSON.stringify({ choices: [{ finish_reason: "stop", message: { content: '{"a":"1"}' } }] }));
    }) as typeof fetch,
    () => s.runtime.endpoint(),
  );
  await llm.completeJson({ system: "s", user: "u", schema: {}, parse: { parse: (v) => v }, maxTokens: 5 });
  expect(seen).toEqual([{ url: `http://127.0.0.1:${s.starts[0].port}/v1/chat/completions`, auth: "Bearer " + KEY }]);
});

it("waits with the reason when the card is too full, and never falls back to the CPU on its own", async () => {
  const s = setup({ free: 650 });
  await expect(s.runtime.ensureReady()).rejects.toMatchObject({ reason: "vram" });
  expect(s.starts).toHaveLength(0);
  expect(s.runtime.reason()).toBe("vram");
  expect(s.events).toContainEqual(["warn", "runtime_waiting", { failure: "vram", freeVramMb: 650 }]);
  const unknown = setup({ free: null });
  await expect(unknown.runtime.ensureReady()).rejects.toMatchObject({ reason: "vram_unknown" });
  const cpu = setup({ free: 650 }, { allowCpu: true });
  await cpu.runtime.ensureReady();
  expect(flag(cpu.starts[0].args, "-ngl")).toBe("0");
  expect(flag(cpu.starts[0].args, "--device")).toBe("none");
  expect(cpu.runtime.device()).toBe("cpu");
});

it("takes another port when the chosen one was taken in the meantime", async () => {
  const s = setup({ free: 20841, modes: ["bind_fails", "ok"] });
  await s.runtime.ensureReady();
  expect(s.starts.map((x) => x.port)).toEqual([40001, 40002]);
  expect(s.runtime.endpoint().baseUrl).toBe("http://127.0.0.1:40002/v1");
  expect(s.events).toContainEqual(["warn", "engine_output", { status: "port_busy" }]);
});

it("never talks to something else listening on the port, nor to a server open beyond this PC", async () => {
  const foreign = setup({ free: 20841, listener: () => "127.0.0.1 1" });
  await expect(foreign.runtime.ensureReady()).rejects.toMatchObject({ reason: "not_loopback" });
  expect(foreign.chats).toHaveLength(0);
  expect(foreign.running.size).toBe(0);
  const open = setup({ free: 20841, listener: (pid) => `0.0.0.0 ${pid}` });
  await expect(open.runtime.ensureReady()).rejects.toMatchObject({ reason: "not_loopback" });
  expect(open.chats).toHaveLength(0);
});

it("a server that never becomes healthy is killed at the deadline and leaves nothing behind", async () => {
  const s = setup({ free: 20841, modes: ["never_healthy"] });
  await expect(s.runtime.ensureReady()).rejects.toMatchObject({ reason: "load" });
  expect(s.running.size).toBe(0);
  expect(s.processes.has(s.starts[0].pid)).toBe(false);
  expect(s.files.size).toBe(0);
  expect(s.atExit).toHaveLength(0);
  expect(s.runtime.state()).toBe("stopped");
  expect(s.events).toContainEqual(["warn", "load_timeout", { ms: 60000 }]);
});

it("an engine Windows will not run, or that runs out of card memory, says so", async () => {
  const blocked = setup({ free: 20841, modes: ["blocked"] });
  await expect(blocked.runtime.ensureReady()).rejects.toMatchObject({ reason: "engine" });
  expect(blocked.events).toContainEqual(["warn", "engine_exited", { status: "-1058471934" }]);
  const oom = setup({ free: 20841, modes: ["oom"] });
  await expect(oom.runtime.ensureReady()).rejects.toMatchObject({ reason: "vram" });
});

it("when the margin is not really left, starts once more with fewer layers", async () => {
  const s = setup({ free: 17600, extraUse: 1500 });
  await s.runtime.ensureReady();
  expect(s.starts).toHaveLength(2);
  expect(flag(s.starts[0].args, "--n-cpu-moe")).toBe("12");
  expect(flag(s.starts[1].args, "--n-cpu-moe")).toBe("20");
  // The first server is gone before the second starts: never two at once.
  expect(s.running.size).toBe(1);
  expect(s.events.some(([, e]) => e === "margin_short")).toBe(true);
  expect(s.runtime.state()).toBe("ready");
});

it("stop ends the server, checks it is gone and removes its PID file", async () => {
  const s = setup({ free: 20841 });
  await s.runtime.ensureReady();
  expect(s.files.size).toBe(1);
  expect(s.atExit).toHaveLength(1);
  const pid = s.starts[0].pid;
  await s.runtime.stop();
  expect(s.processes.has(pid)).toBe(false);
  expect(s.files.size).toBe(0);
  expect(s.atExit).toHaveLength(0);
  expect(s.runtime.state()).toBe("stopped");
  expect(s.events).toContainEqual(["info", "model_unloaded", undefined]);
});

it("stop kills by id when the handle does not end it, and only then reports it stopped", async () => {
  const s = setup({ free: 20841, stubborn: true });
  await s.runtime.ensureReady();
  const pid = s.starts[0].pid;
  await s.runtime.stop();
  expect(s.killedPids).toEqual([pid]);
  expect(s.processes.has(pid)).toBe(false);
});

it("if this reader dies, the exit hook ends the server", async () => {
  const s = setup({ free: 20841 });
  await s.runtime.ensureReady();
  s.atExit[0]();
  expect(s.running.size).toBe(0);
});

it("restarts when its server died", async () => {
  const s = setup({ free: 20841 });
  await s.runtime.ensureReady();
  [...s.running.values()][0].end(1);
  await s.runtime.ensureReady();
  expect(s.starts).toHaveLength(2);
  expect(s.events.some(([, e]) => e === "model_gone")).toBe(true);
});

it("stops an orphan of a reader that died, and nothing that is not provably its own", async () => {
  const processes = new Map([
    [700, { path: EXE, startedMs: 100_000 }], // orphan of a dead reader
    [701, { path: EXE, startedMs: 200_000 }], // server of a reader still running (pid 800)
    [800, { path: "C:\\node\\node.exe", startedMs: 150_000 }],
    [702, { path: "C:\\Other\\app.exe", startedMs: 300_000 }], // pid reused by another program
    [703, { path: EXE, startedMs: 999_999 }], // same executable, but started at another time: LM Studio's own
  ]);
  const record = (pid: number, startedMs: number, ownerPid: number, ownerStartedMs: number) =>
    JSON.stringify({ pid, executable: EXE, startedMs, ownerPid, ownerStartedMs });
  const s = setup({
    free: 20841,
    processes,
    pidFiles: {
      "llama-server-1-aa.json": record(700, 100_000, 1, 90_000),
      "llama-server-800-bb.json": record(701, 200_000, 800, 150_000),
      "llama-server-2-cc.json": record(702, 300_000, 2, 90_000),
      "llama-server-3-dd.json": record(703, 400_000, 3, 90_000),
      "notes.json": "{}",
    },
  });
  await s.runtime.ensureReady();
  expect(s.killedPids).toEqual([700]);
  expect(processes.has(700)).toBe(false);
  expect(processes.has(701) && processes.has(702) && processes.has(703)).toBe(true);
  const left = [...s.files.keys()].map((k) => basename(k)).sort();
  expect(left).toEqual([expect.stringMatching(/^llama-server-4242-/), "llama-server-800-bb.json", "notes.json"]);
  expect(s.events).toContainEqual(["warn", "orphan_stopped", undefined]);
});

it("starts once for two callers and measures speed when asked", async () => {
  const s = setup({ free: 20841 }, { minTokensPerSecond: 30 }, { probe: true });
  await expect(Promise.all([s.runtime.ensureReady(), s.runtime.ensureReady()])).rejects.toMatchObject({ reason: "slow" });
  expect(s.starts).toHaveLength(1);
  // 40 tokens in 2 s: 20 tok/s is under the minimum, so it waits with the reason and leaves nothing running.
  expect(s.runtime.reason()).toBe("slow");
  expect(s.running.size).toBe(0);
});

it("measures with the engine's own count, and twice before calling it slow", async () => {
  // By the clock every answer would be 20 tokens a second; the first measured token of a load is not the one that counts.
  const s = setup({ free: 20841, speeds: [48, 48.24] }, { minTokensPerSecond: 30 }, { probe: true });
  await s.runtime.ensureReady();
  expect(s.runtime.tokensPerSecond()).toBe(48.2);
  const hiccup = setup({ free: 20841, speeds: [1.1, 1.1, 51] }, { minTokensPerSecond: 5 }, { probe: true });
  await hiccup.runtime.ensureReady();
  expect(hiccup.runtime.tokensPerSecond()).toBe(51);
  expect(hiccup.starts).toHaveLength(1);
  const slow = setup({ free: 20841, speeds: [1.1] }, { minTokensPerSecond: 5 }, { probe: true });
  await expect(slow.runtime.ensureReady()).rejects.toMatchObject({ reason: "slow" });
  expect(slow.chats).toHaveLength(3);
});

it("a load that fails is tried once more, but not when there is no room or it already took long", async () => {
  const s = setup({ free: 20841, modes: ["blocked", "ok"] });
  await s.runtime.ensureReady();
  expect(s.starts).toHaveLength(2);
  expect(s.running.size).toBe(1);
  expect(s.events).toContainEqual(["warn", "load_retry", { failure: "engine" }]);
  const bad = setup({ free: 20841, modes: ["oom"] });
  await expect(bad.runtime.ensureReady()).rejects.toMatchObject({ reason: "vram" });
  expect(bad.starts).toHaveLength(2);
  const hung = setup({ free: 20841, modes: ["never_healthy"] }, { startTimeoutSeconds: 120 });
  await expect(hung.runtime.ensureReady()).rejects.toMatchObject({ reason: "load" });
  expect(hung.starts).toHaveLength(1);
});

it("an engine that says it is well and answers nothing is started again before the next job", async () => {
  const mute = new Set<number>();
  const s = setup({ free: 20841, mute });
  await s.runtime.ensureReady();
  mute.add(s.starts[0].pid);
  const ask = () =>
    readerLlm({ baseUrl: "http://127.0.0.1:1234/v1", model: "reader", images: true, extraBody: {}, thinkingLowBody: {} }, s.runtime, s.fetch).completeJson({
      system: "s", user: "u", schema: {}, parse: { parse: (v) => v }, maxTokens: 5,
    });
  await expect(ask()).rejects.toMatchObject({ reason: "model_unavailable" });
  // One more try in the same job; after a second failure in a row it is not asked again.
  expect(s.runtime.state()).toBe("ready");
  await expect(ask()).rejects.toMatchObject({ reason: "model_unavailable" });
  expect(s.runtime.state()).toBe("stopped");
  await s.runtime.ensureReady();
  expect(s.starts).toHaveLength(2);
  expect(s.running.size).toBe(1);
  expect(s.runtime.state()).toBe("ready");
  expect(s.events).toContainEqual(["warn", "engine_restarted", undefined]);
  // An answer that is not what was asked for is an answer: the engine stays.
  await expect(ask()).rejects.toMatchObject({ reason: "invalid_answer" });
  await s.runtime.ensureReady();
  expect(s.starts).toHaveLength(2);
});

it("after a sleep it is asked for a token, and started again only when it gives none", async () => {
  const mute = new Set<number>();
  const s = setup({ free: 20841, mute });
  await s.runtime.ensureReady();
  s.runtime.doubt!("check");
  await s.runtime.ensureReady();
  expect([s.starts.length, s.chats.length]).toEqual([1, 2]);
  await s.runtime.ensureReady();
  expect(s.chats).toHaveLength(2);
  mute.add(s.starts[0].pid);
  s.runtime.doubt!("check");
  await s.runtime.ensureReady();
  expect(s.starts).toHaveLength(2);
});

it("an engine whose files are others is started again whatever it answers meanwhile", async () => {
  const s = setup({ free: 20841 });
  await s.runtime.ensureReady();
  s.runtime.doubt!("reload");
  s.runtime.doubt!(null);
  expect(s.runtime.state()).toBe("ready");
  await s.runtime.ensureReady();
  await s.runtime.ensureReady();
  expect(s.starts).toHaveLength(2);
});

it("reads server output only as codes", () => {
  expect(classifyLine("couldn't bind HTTP server socket")).toBe("port_busy");
  expect(classifyLine("cudaMalloc failed: out of memory")).toBe("out_of_memory");
  expect(classifyLine("failed to load model 'x'")).toBe("load_failed");
  expect(classifyLine("slot print_timing: id 0 | task 4 | eval time")).toBeNull();
});

it("pause through the loop ends this reader's llama-server and frees the card; resume starts a fresh one", async () => {
  const s = setup({ free: 20841 });
  const controller = new AbortController();
  // Ready, then paused for two looks, then resumed; the test ends at the next claim after resuming.
  const pausedAt = [false, true, true, false];
  let looks = 0;
  let claims = 0;
  const seen: { claim: number; running: number; state: string }[] = [];
  const client = {
    ping: async () => undefined,
    claim: async () => {
      claims++;
      seen.push({ claim: claims, running: s.running.size, state: s.runtime.state() });
      if (claims === 2) controller.abort();
      return null;
    },
  } as unknown as ServerClient;
  await runLoop(
    {
      client,
      pipelines: {} as never,
      models: singleModel({ runtime: s.runtime }),
      log: { info() {}, warn() {} },
      config: { kinds: ["line_proposal"] },
      isPaused: () => pausedAt[Math.min(looks++, pausedAt.length - 1)],
      sleep: async () => undefined,
      now: () => 0,
    },
    controller.signal,
  );
  // First claim with its own server loaded; then the pause killed it (process gone, card free again).
  expect(seen[0]).toEqual({ claim: 1, running: 1, state: "ready" });
  expect(s.processes.has(s.starts[0].pid)).toBe(false);
  expect(s.events).toContainEqual(["info", "model_unloaded", undefined]);
  // Resumed: a new server (new process and port) before the next claim.
  expect(s.starts).toHaveLength(2);
  expect(s.starts[1].pid).not.toBe(s.starts[0].pid);
  expect(seen[1]).toEqual({ claim: 2, running: 1, state: "ready" });
});
