import { existsSync } from "node:fs";
import { mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createPipelines, runReader } from "../src/commands.ts";
import type { LineProposalInput } from "../src/contract.ts";
import { createEgressBoundary } from "../src/egress/boundary.ts";
import {
  CODEX_DISABLED_FEATURES,
  CODEX_INSTRUCTIONS,
  CODEX_LOCKDOWN,
  codexEnvironment,
  codexPrompt,
  createCodexResponder,
  createEventGuard,
  featuresAreOff,
  resolveCodexCommand,
  spawnHidden,
  type CodexResponder,
  type SpawnFn,
} from "../src/egress/codex-responder.ts";
import { parseEgressConfig, type EgressConfig } from "../src/egress/config.ts";
import { queryPacketSchema } from "../src/egress/packet.ts";
import { simulatedAnswer } from "../src/egress/simulated-responder.ts";
import { createLogger } from "../src/log.ts";
import { readerResponder, respondCommand } from "../src/main.ts";
import { acquireLock } from "../src/state.ts";
import type { LlmClient, PipelineDeps } from "../src/types.ts";
import { filesIn } from "./support/files.ts";

// Todo inventado: ningún nombre, importe ni descripción real.
const options: LineProposalInput["options"] = [
  { id: "c-office", kind: "category", label: "Office expenses" },
  { id: "c-ads", kind: "category", label: "Advertising and marketing" },
  { id: "c-other", kind: "category", label: "Other expenses" },
];
const input: LineProposalInput = {
  line: { date: "2026-03-12", description: "CARD 4532 FICTIA NOVELTIES MARKETING FLYERS £77.00", amountPence: -7700 },
  ownerText: "",
  options,
  locale: "es",
  privacy: "hybrid",
  scope: "a1b2c3d4e5f60718293a4b5c",
  privateNames: ["Fictia Novelties"],
};
const SECRETS = ["FICTIA", "Fictia", "MARKETING", "FLYERS", "4532", "77.00", "Advertising"];

/** Random ids may hold any four digits by chance: they are left out before looking for the card's. */
const withoutIds = (text: string) => text.replace(/o?[0-9a-f]{8,}(?:-[0-9a-f]{4,})*/gi, "<id>");

let root: string;
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "lh-codex-"));
});
afterEach(async () => {
  await rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
});

function config(over: Record<string, unknown> = {}): EgressConfig {
  return parseEgressConfig({
    mode: "hybrid",
    approval: "auto",
    exchangeDir: join(root, "Intercambio"),
    stateDir: join(root, "Salida"),
    privateNames: ["Fictia Novelties"],
    responder: { kind: "codex", timeoutSeconds: 30, maxAttempts: 3 },
    ...over,
  });
}
async function queued(cfg: EgressConfig) {
  const egress = createEgressBoundary(cfg);
  const scoped = egress.forRequest(input);
  expect(await scoped.enqueue("hybrid", { description: input.line.description, amountPence: -7700 }, options)).toEqual({
    status: "pending",
  });
  const outbox = join(cfg.exchangeDir, "outbox");
  const [name] = await filesIn(outbox);
  const body = await readFile(join(outbox, name), "utf8");
  return { egress, name, body, packet: queryPacketSchema.parse(JSON.parse(body)) };
}
const FEATURES_OFF = CODEX_DISABLED_FEATURES.map((feature) => `${feature.padEnd(40)} stable             false`);
const EVENTS = [
  '{"type":"thread.started","thread_id":"t"}',
  '{"type":"item.completed","item":{"id":"i0","type":"error","message":"Code Mode is unavailable"}}',
  '{"type":"turn.started"}',
  '{"type":"item.completed","item":{"id":"i1","type":"agent_message","text":"{}"}}',
  '{"type":"turn.completed","usage":{}}',
];
/**
 * Codex falso: contesta a `features list` y en `exec` escribe en el archivo de -o lo que devuelva `write` a partir del
 * paquete del prompt. `calls` solo guarda las invocaciones `exec`: las que mandan algo.
 */
function fakeCodex(
  write: (prompt: string) => string | null,
  result: Partial<Awaited<ReturnType<SpawnFn>>> = {},
  { features = FEATURES_OFF, featuresCode = 0, events = EVENTS }: { features?: string[]; featuresCode?: number; events?: string[] } = {},
) {
  const calls: { command: string; args: string[]; cwd: string; input: string; timeoutMs: number }[] = [];
  const spawn: SpawnFn = vi.fn(async (command, args, options) => {
    if (args[0] === "features") {
      expect(options.input).toBe("");
      expect(args).toEqual(["features", "list", ...CODEX_DISABLED_FEATURES.flatMap((feature) => ["--disable", feature])]);
      for (const line of features) options.onLine?.(line);
      return { code: featuresCode, timedOut: false, aborted: false, stderr: "" };
    }
    for (const line of events) options.onLine?.(line);
    calls.push({ command, args, cwd: options.cwd, input: options.input, timeoutMs: options.timeoutMs });
    const out = args[args.indexOf("-o") + 1];
    const text = write(options.input);
    if (text !== null) await writeFile(out, text);
    return { code: 0, timedOut: false, aborted: false, stderr: "", ...result };
  });
  return { spawn, calls };
}
const packetOf = (prompt: string) => queryPacketSchema.parse(JSON.parse(prompt.slice(prompt.indexOf("Packet:\n") + 8)));
const valid = (prompt: string) => simulatedAnswer(packetOf(prompt));
function responder(cfg: EgressConfig, spawn: SpawnFn, lines: string[] = [], over: Partial<Parameters<typeof createCodexResponder>[0]> = {}) {
  if (cfg.responder.kind !== "codex") throw new Error("codex expected");
  return createCodexResponder({
    exchangeDir: cfg.exchangeDir,
    stateDir: cfg.stateDir,
    config: cfg.responder,
    maxAnswerBytes: cfg.maxAnswerBytes,
    spawn,
    logger: createLogger((line) => lines.push(line)),
    resolveCommand: () => "C:\\Fake\\codex.exe",
    ...over,
  });
}

it("happy path: only the packet goes to Codex, the answer lands in inbox and the boundary accepts it", async () => {
  const cfg = config();
  const { egress, name, body, packet } = await queued(cfg);
  const lines: string[] = [];
  const codex = fakeCodex(valid);
  const r = responder(cfg, codex.spawn, lines);
  expect(await r.respond()).toEqual({ answered: 1, failed: 0 });
  expect(r.problem()).toBeNull();
  const [call] = codex.calls;
  expect(call.command).toBe("C:\\Fake\\codex.exe");
  // The exact argument list: every tool off, no file readable, nothing of this PC added by Codex itself.
  const off = ["shell_tool", "view_image", "code_mode_host", "apps", "plugins", "remote_plugin", "hooks", "tool_suggest", "browser_use", "computer_use", "in_app_browser", "image_generation", "goals"];
  const settings = [
    'default_permissions="nada"',
    'permissions.nada.filesystem={":root"="deny"}',
    'web_search="disabled"',
    "agents.enabled=false",
    "tools.experimental_request_user_input.enabled=false",
    "include_environment_context=false",
    "include_permissions_instructions=false",
    "include_apps_instructions=false",
    "include_collaboration_mode_instructions=false",
    "skills.include_instructions=false",
    "project_doc_max_bytes=0",
  ];
  expect(call.args).toEqual([
    "exec",
    "--json",
    "--strict-config",
    ...off.flatMap((feature) => ["--disable", feature]),
    ...settings.flatMap((setting) => ["-c", setting]),
    "--ephemeral",
    "--skip-git-repo-check",
    "--ignore-rules",
    "--ignore-user-config",
    "--color",
    "never",
    "--output-schema",
    join(cfg.stateDir, "codex", "respuesta.schema.json"),
    "-o",
    expect.stringContaining(".respuesta.json"),
    "-",
  ]);
  expect(call.timeoutMs).toBe(30_000);
  // An empty folder under the private state dir, never the exchange folder.
  expect(call.cwd).toBe(join(cfg.stateDir, "codex", "vacia"));
  expect(await readdir(call.cwd)).toEqual([]);
  // Nothing but the fixed instructions and the packet as it left.
  expect(call.input).toBe(codexPrompt(packet));
  expect(call.input.startsWith(CODEX_INSTRUCTIONS)).toBe(true);
  expect(packetOf(call.input)).toEqual(JSON.parse(body));
  expect(withoutIds(call.input)).not.toMatch(/FICTIA|Fictia|4532|77\.00|£/);
  expect(existsSync(join(cfg.exchangeDir, "inbox", name))).toBe(true);
  expect(await egress.collect()).toMatchObject({ accepted: 1, rejected: [] });
  // Logs: ids, times and codes only.
  expect(lines.some((line) => line.includes('"codex_answered"'))).toBe(true);
  for (const line of lines) for (const word of SECRETS) expect(line).not.toContain(word);
  // Answered: a second round does not call Codex again.
  await r.respond();
  expect(codex.calls).toHaveLength(1);
});

it("failures never write to inbox and leave a code: timeout, exit, not signed in, garbage, oversize, not found", async () => {
  const cases: [Parameters<typeof fakeCodex>, string][] = [
    [[valid, { timedOut: true, code: null }], "timeout"],
    [[valid, { code: 2 }], "exit_failed"],
    [[() => null, { code: 1, stderr: "Error: Not logged in. Run codex login." }], "not_signed_in"],
    [[() => "Sure! Here is the JSON you asked for."], "not_json"],
    [[() => "[1,2]"], "not_json"],
    [[() => null], "no_output"],
    [[() => JSON.stringify({ pad: "x".repeat(70_000) })], "too_large"],
    [[valid, { error: "ENOENT", code: null }], "not_found"],
    // A CLI that does not know a setting ends before sending anything.
    [[() => null, { code: 1, stderr: "Error loading config.toml: unknown configuration field `x`" }], "tools_not_disabled"],
    [[() => null, { code: 1, stderr: "Error: Unknown feature flag: x" }], "tools_not_disabled"],
  ];
  for (const [args, code] of cases) {
    await rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
    const cfg = config();
    const { name } = await queued(cfg);
    const lines: string[] = [];
    const r = responder(cfg, fakeCodex(...args).spawn, lines);
    expect(await r.respond(), code).toEqual({ answered: 0, failed: 1 });
    expect(r.problem(), code).toBe(code);
    expect(existsSync(join(cfg.exchangeDir, "inbox", name)), code).toBe(false);
    expect(lines.join("\n"), code).toContain(`"failure":"${code}"`);
    for (const line of lines) for (const word of [...SECRETS, "Here is", "logged"]) expect(withoutIds(line)).not.toContain(word);
  }
});

it("never sends a query when the CLI does not confirm that every tool is off", async () => {
  const cases: Parameters<typeof fakeCodex>[2][] = [
    { featuresCode: 1, features: [] }, // unknown feature name: «Unknown feature flag»
    { features: [] },
    { features: FEATURES_OFF.slice(1) },
    { features: FEATURES_OFF.map((line) => (line.startsWith("shell_tool") ? line.replace("false", "true") : line)) },
    { features: FEATURES_OFF.map((line) => (line.startsWith("apps") ? line.replace("stable", "removed") : line)) },
  ];
  for (const how of cases) {
    await rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
    const cfg = config();
    const { name } = await queued(cfg);
    const codex = fakeCodex(valid, {}, how);
    const r = responder(cfg, codex.spawn);
    expect(await r.respond()).toEqual({ answered: 0, failed: 1 });
    expect(r.problem()).toBe("tools_not_disabled");
    expect(codex.calls).toHaveLength(0);
    expect(existsSync(join(cfg.exchangeDir, "inbox", name))).toBe(false);
  }
  expect(featuresAreOff(FEATURES_OFF)).toBe(true);
});

it("an answer that came with any tool event is thrown away, and so is one without a full event stream", async () => {
  const item = (type: string) => JSON.stringify({ type: "item.started", item: { id: "x", type, command: "FICTIA" } });
  const withItem = (type: string) => [...EVENTS.slice(0, 3), item(type), ...EVENTS.slice(3)];
  const cases: [string[], string][] = [
    ...["command_execution", "file_change", "mcp_tool_call", "web_search", "collab_tool_call", "something_new"].map(
      (type): [string[], string] => [withItem(type), "tool_used"],
    ),
    [[...EVENTS, "not json FICTIA"], "tool_used"],
    [[...EVENTS, '{"type":"new.event"}'], "tool_used"],
    [[], "tools_not_disabled"],
    [EVENTS.slice(0, -1), "tools_not_disabled"],
  ];
  for (const [events, code] of cases) {
    await rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
    const cfg = config();
    const { name } = await queued(cfg);
    const lines: string[] = [];
    const r = responder(cfg, fakeCodex(valid, {}, { events }).spawn, lines);
    await r.respond();
    expect(r.problem()).toBe(code);
    expect(existsSync(join(cfg.exchangeDir, "inbox", name))).toBe(false);
    expect(lines.join("")).not.toContain("FICTIA");
  }
  const guard = createEventGuard();
  expect(guard.line(item("reasoning"))).toBe(true);
  expect(guard.line(item("command_execution"))).toBe(false);
  // Once seen, nothing afterwards clears it.
  expect(guard.line(EVENTS[4])).toBe(false);
});

it("Codex gets only the environment it needs, and a tool event kills it at once", async () => {
  expect(
    codexEnvironment({ SystemRoot: "C:\\Windows", USERPROFILE: "C:\\u", CODEX_HOME: "C:\\c", OPENAI_API_KEY: "k", DATABASE_URL: "d", Path: "p" }),
  ).toEqual({ SystemRoot: "C:\\Windows", USERPROFILE: "C:\\u", CODEX_HOME: "C:\\c" });
  process.env.LH_PRUEBA_SECRETA = "inventado";
  const signal = new AbortController().signal;
  const lines: string[] = [];
  try {
    const script = "console.log('é ' + String(process.env.LH_PRUEBA_SECRETA)); process.stdout.write('final')";
    const done = await spawnHidden(process.execPath, ["-e", script], { cwd: root, input: "", timeoutMs: 20_000, signal, onLine: (line) => lines.push(line) > 0 });
    expect(done.code).toBe(0);
  } finally {
    delete process.env.LH_PRUEBA_SECRETA;
  }
  expect(lines).toEqual(["é undefined", "final"]);
  const started = Date.now();
  const killed = await spawnHidden(process.execPath, ["-e", "console.log('x'); setTimeout(() => {}, 60000)"], { cwd: root, input: "", timeoutMs: 50_000, signal, onLine: () => false });
  expect(killed.timedOut).toBe(false);
  expect(Date.now() - started).toBeLessThan(20_000);
});

it("the lockdown never falls back to a sandbox that can read", () => {
  expect(CODEX_LOCKDOWN).not.toContain("--sandbox");
  expect(CODEX_LOCKDOWN.join(" ")).not.toContain("read-only");
});

it("a missing program never spawns, and a .cmd is refused (no shell)", async () => {
  const cfg = config();
  await queued(cfg);
  const codex = fakeCodex(valid);
  const missing = responder(cfg, codex.spawn, [], { resolveCommand: () => null });
  await missing.respond();
  expect(missing.problem()).toBe("not_found");
  const shim = responder(cfg, codex.spawn, [], { resolveCommand: () => "C:\\Fake\\codex.cmd" });
  await shim.respond();
  expect(shim.problem()).toBe("unsupported_command");
  expect(codex.spawn).not.toHaveBeenCalled();
});

it("stops after maxAttempts per query, kept across restarts", async () => {
  const cfg = config({ responder: { kind: "codex", maxAttempts: 2 } });
  await queued(cfg);
  const codex = fakeCodex(valid, { code: 1 });
  for (let i = 0; i < 3; i++) await responder(cfg, codex.spawn).respond();
  expect(codex.calls).toHaveLength(2);
});

it("pause starts nothing new; stop kills the running invocation", async () => {
  const cfg = config();
  await queued(cfg);
  const codex = fakeCodex(valid);
  await responder(cfg, codex.spawn, [], { isPaused: () => true }).respond();
  expect(codex.spawn).not.toHaveBeenCalled();

  let killed = false;
  const hanging: SpawnFn = (_command, _args, options) =>
    new Promise((resolve) =>
      options.signal.addEventListener("abort", () => {
        killed = true;
        resolve({ code: null, timedOut: false, aborted: true, stderr: "" });
      }),
    );
  const r = responder(cfg, hanging);
  const running = r.respond();
  await new Promise((done) => setTimeout(done, 20));
  r.stop();
  await running;
  expect(killed).toBe(true);
  await r.respond();
  expect(r.problem()).toBeNull();
});

it("spawnHidden runs without a shell, kills on timeout and reports the exit code", async () => {
  const cwd = root;
  const signal = new AbortController().signal;
  const slow = await spawnHidden(process.execPath, ["-e", "setTimeout(() => {}, 60000)"], { cwd, input: "", timeoutMs: 300, signal });
  expect(slow).toMatchObject({ timedOut: true });
  const failing = await spawnHidden(
    process.execPath,
    ["-e", "process.stdin.on('data', () => {}); process.stdin.on('end', () => { process.stderr.write('not logged in'); process.exit(3); })"],
    { cwd, input: "hello", timeoutMs: 20_000, signal },
  );
  expect(failing).toMatchObject({ code: 3, timedOut: false, stderr: "not logged in" });
  // Shell metacharacters are just an argument.
  const literal = await spawnHidden(process.execPath, ["-e", "process.exit(0)", "&& exit 5"], { cwd, input: "", timeoutMs: 20_000, signal });
  expect(literal.code).toBe(0);
  const missing = await spawnHidden(join(root, "no-such-codex.exe"), [], { cwd, input: "", timeoutMs: 1000, signal });
  expect(missing.error).toBe("ENOENT");
});

it("finds codex in the configured path, the Windows install folder or the PATH", () => {
  const has = (set: string[]) => (path: string) => set.includes(path);
  expect(resolveCodexCommand({ command: "D:\\x\\codex.exe" }, {}, has(["D:\\x\\codex.exe"]))).toBe("D:\\x\\codex.exe");
  expect(resolveCodexCommand({ command: "D:\\x\\codex.exe" }, {}, has([]))).toBeNull();
  const local = join("C:\\Users\\u\\AppData\\Local", "Programs", "OpenAI", "Codex", "bin", "codex.exe");
  expect(resolveCodexCommand({}, { LOCALAPPDATA: "C:\\Users\\u\\AppData\\Local", PATH: "" }, has([local]), "win32")).toBe(local);
  expect(resolveCodexCommand({}, { PATH: "/opt/bin:/usr/bin" }, has([join("/usr/bin", "codex")]), "linux")).toBe(join("/usr/bin", "codex"));
});

it("no responder in local mode or with kind none", () => {
  const make = vi.fn(() => ({}) as CodexResponder);
  const log = createLogger(() => undefined);
  const dataDir = join(root, "data");
  expect(readerResponder({ egress: config({ mode: "local" }), dataDir }, log, make)).toBeNull();
  expect(readerResponder({ egress: config({ responder: { kind: "none" } }), dataDir }, log, make)).toBeNull();
  expect(readerResponder({ egress: config({ approval: "each", responder: undefined }), dataDir }, log, make)).toBeNull();
  expect(make).not.toHaveBeenCalled();
  expect(readerResponder({ egress: config(), dataDir }, log, make)).not.toBeNull();
  expect(make).toHaveBeenCalledTimes(1);
});

it("run never asks the responder in local mode", async () => {
  const cfg = config({ mode: "local" });
  const respond = vi.fn();
  const stop = vi.fn();
  const r = { respond, waitFor: vi.fn(), problem: () => null, stop } as unknown as CodexResponder;
  const controller = new AbortController();
  const done = runReader({
    config: {
      serverUrl: "http://127.0.0.1:9",
      workerId: "pc-prueba",
      tokenFile: join(root, "t"),
      dataDir: join(root, "data"),
      kinds: ["line_proposal"],
      roles: { reader: { baseUrl: "http://127.0.0.1:9/v1", model: "m", images: false, extraBody: {}, thinkingLowBody: {} } },
      runtime: { manage: false, command: "", args: [], healthUrl: "", minFreeVramMb: 0, minTokensPerSecond: 0, startTimeoutSeconds: 1, allowCpu: false, gpuOffload: { partial: 0, full: 0 } },
      egress: cfg,
    },
    runtime: { ensureReady: async () => undefined, stop: async () => undefined, state: () => "ready", reason: () => null, device: () => null },
    llm: { supportsImages: false, completeJson: vi.fn() } as unknown as LlmClient,
    client: {
      ping: async () => undefined,
      claim: async (_k: unknown, _w: unknown, signal?: AbortSignal) => {
        await new Promise((resolve) => signal?.addEventListener("abort", resolve));
        return null;
      },
      input: vi.fn(),
      heartbeat: vi.fn(),
      result: vi.fn(),
    } as never,
    egress: createEgressBoundary(cfg),
    log: createLogger(() => undefined),
    io: { out: () => undefined, err: () => undefined },
    signal: controller.signal,
    responder: r,
    respondEveryMs: 10,
    draftsDir: null,
  });
  await new Promise((resolve) => setTimeout(resolve, 80));
  controller.abort();
  expect(await done).toBe(0);
  expect(respond).not.toHaveBeenCalled();
});

function model(...answers: string[]) {
  const completeJson = vi.fn();
  for (const optionId of answers) completeJson.mockResolvedValueOnce({ optionId, reason: "Motivo inventado", ruleText: "" });
  const deps: PipelineDeps = {
    llm: { supportsImages: false, completeJson } as unknown as LlmClient,
    ctx: { signal: new AbortController().signal, progress: vi.fn(), betweenSteps: vi.fn(async () => {}) },
  };
  return { deps, completeJson };
}

it("a doubtful proposal gets the combined answer in the same job when the responder answers in time", async () => {
  const cfg = config();
  const egress = createEgressBoundary(cfg);
  const codex = fakeCodex(valid);
  const pipelines = createPipelines({ egress, log: createLogger(() => undefined), responder: responder(cfg, codex.spawn) });
  // The two local passes disagree (doubtful): the query leaves, Codex answers "Advertising and marketing",
  // which is what the first pass chose → external agreement.
  const { deps } = model("c-ads", "c-office");
  expect(await pipelines.line_proposal(input, deps)).toEqual({
    optionId: "c-ads",
    reason: "Propuesta de la consulta externa enmascarada: «Advertising and marketing».",
    ruleText: "",
    source: "external",
    externalPending: false,
    agreement: "external",
  });
  expect(codex.calls).toHaveLength(1);
  expect(await filesIn(join(cfg.exchangeDir, "outbox"))).toEqual([]);

  // When they disagree the local one stands, with no agreement.
  await rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  const cfg2 = config();
  const other = createPipelines({ egress: createEgressBoundary(cfg2), log: createLogger(() => undefined), responder: responder(cfg2, fakeCodex(valid).spawn) });
  expect(await other.line_proposal(input, model("c-other").deps)).toMatchObject({
    optionId: "c-other",
    source: "local",
    externalPending: false,
    agreement: "none",
  });
});

it("a responder that does not answer in time leaves the proposal as today", async () => {
  const cfg = config();
  const slow: CodexResponder = {
    respond: async () => ({ answered: 0, failed: 0 }),
    waitFor: vi.fn(async () => undefined),
    problem: () => null,
    stop: () => undefined,
  };
  let clock = 0;
  const pipelines = createPipelines({ egress: createEgressBoundary(cfg), log: createLogger(() => undefined), responder: slow, now: () => clock });
  expect(await pipelines.line_proposal(input, model("c-other").deps)).toMatchObject({
    source: "local",
    externalPending: true,
    agreement: "none",
  });
  // The wait is bounded by what is left of the job's budget.
  expect(slow.waitFor).toHaveBeenCalledWith(20_000, expect.anything());
  clock = 0;
  const late = createPipelines({
    egress: createEgressBoundary(config({ stateDir: join(root, "Salida2"), exchangeDir: join(root, "Intercambio2") })),
    log: createLogger(() => undefined),
    responder: slow,
    now: () => (clock += 13_000),
  });
  await late.line_proposal(input, model("c-other").deps);
  expect(slow.waitFor).toHaveBeenLastCalledWith(15_000, expect.anything());
});

it("respond refuses while a run holds the reader's lock, and holds it itself meanwhile", async () => {
  const dataDir = join(root, "data");
  const file = join(root, "config.json");
  const example = JSON.parse(await readFile("config.example.json", "utf8")) as Record<string, unknown>;
  await writeFile(
    file,
    JSON.stringify({ ...example, dataDir, egress: { mode: "hybrid", approval: "auto", privateNames: ["Fictia Novelties"], exchangeDir: join(root, "Intercambio"), stateDir: join(root, "Salida"), responder: { kind: "codex" } } }),
  );
  const err: string[] = [];
  const io = { out: () => undefined, err: (text: string) => void err.push(text) };
  let heldDuring: unknown;
  const respond = vi.fn(async () => {
    heldDuring = await acquireLock(dataDir, process.pid + 1, () => true).catch((error: Error) => error.name);
    return { answered: 0, failed: 0 };
  });
  const make = vi.fn(() => ({ respond, waitFor: vi.fn(), problem: () => null, stop: vi.fn() }) as unknown as CodexResponder);
  // Another live process holds it.
  const release = await acquireLock(dataDir, process.ppid);
  expect(await respondCommand(file, true, io, make)).toBe(1);
  expect(err.join("\n")).toContain("Hay un lector en marcha");
  expect(make).not.toHaveBeenCalled();
  await release();
  expect(await respondCommand(file, true, io, make)).toBe(0);
  expect(respond).toHaveBeenCalledTimes(1);
  expect(heldDuring).toBe("AlreadyRunningError");
  // Released at the end.
  await (await acquireLock(dataDir, process.ppid))();
});
