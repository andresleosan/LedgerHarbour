import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it } from "vitest";
import {
  closeDataFolder,
  closeDataFolderDeps,
  formatStatus,
  modelChecks,
  pauseCommand,
  statusCommand,
  stopCommand,
  tokenCommand,
  waitForEngine,
  type Io,
} from "../src/commands.ts";
import { loadConfig, readToken } from "../src/config.ts";
import { HELP, main } from "../src/main.ts";
import { RuntimeError } from "../src/model/runtime.ts";
import { acquireLock, isPausedSync, isStopRequestedSync, writeStatus, type ReaderStatus } from "../src/state.ts";

let root: string;
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "lh-cmd-"));
});
afterEach(() => rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 }));

function capture() {
  const out: string[] = [];
  const err: string[] = [];
  const io: Io = { out: (t) => out.push(t), err: (t) => err.push(t) };
  return { io, out, err };
}

it("token writes a 43-character secret and prints only its sha-256", async () => {
  const file = join(root, "reader.token");
  const { io, out, err } = capture();
  expect(await tokenCommand(file, false, io, { randomBytes: (n) => Buffer.alloc(n, 7), restrict: async () => true })).toBe(0);
  const token = (await readFile(file, "utf8")).trim();
  expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);
  expect(out).toEqual([createHash("sha256").update(token).digest("hex")]);
  expect([...out, ...err].join("\n")).not.toContain(token);
  expect(readToken({ tokenFile: file })).toBe(token);
  if (process.platform !== "win32") expect((await stat(file)).mode & 0o077).toBe(0);
});

it("token refuses to replace an existing file unless asked to rotate", async () => {
  const file = join(root, "reader.token");
  await writeFile(file, "x".repeat(43));
  const { io, out } = capture();
  const deps = { randomBytes: (n: number) => Buffer.alloc(n, 9), restrict: async () => true };
  expect(await tokenCommand(file, false, io, deps)).toBe(1);
  expect(await readFile(file, "utf8")).toBe("x".repeat(43));
  expect(out).toEqual([]);
  expect(await tokenCommand(file, true, io, deps)).toBe(0);
  expect((await readFile(file, "utf8")).trim()).toBe(Buffer.alloc(32, 9).toString("base64url"));
  expect(out).toHaveLength(1);
});

it("a data folder outside the user's own is closed to other accounts when it is new, and told about when it is not", async () => {
  const { io, err } = capture();
  const closed: string[] = [];
  const deps = { windows: true, home: join(root, "user"), grants: async () => "S-1-5-18\r\nS-1-5-32-545\r\n", close: async (path: string) => closed.push(path) > 0 };
  await closeDataFolder(join(root, "user", "data"), io, deps);
  expect([closed, err]).toEqual([[], []]);
  const dir = join(root, "disk", "data");
  await closeDataFolder(dir, io, deps);
  expect([closed, err]).toEqual([[dir], []]);
  await closeDataFolder(dir, io, deps);
  expect(closed).toHaveLength(1);
  expect(err.join()).toContain("otras cuentas");
  await closeDataFolder(dir, io, { ...deps, grants: async () => "S-1-5-18\r\nS-1-5-21-1-2-3-1001\r\n" });
  expect(err).toHaveLength(1);
});
it.skipIf(process.platform !== "win32")("really closes it on Windows", async () => {
  const { io, err } = capture();
  const dir = join(root, "closed");
  const { execFileSync } = await import("node:child_process");
  // As if the user's folder were somewhere else.
  await closeDataFolder(dir, io, { ...closeDataFolderDeps, home: join(root, "user") });
  await writeFile(join(dir, "x"), "x");
  expect(err).toEqual([]);
  const list = execFileSync("icacls", [join(dir, "x")], { encoding: "latin1" });
  expect(list).not.toMatch(/Users:|Usuarios:|Everyone|Todos|Authenticated|autenticados/i);
});

it("pause and resume create and remove the flag", async () => {
  const { io } = capture();
  await pauseCommand({ dataDir: root }, true, io);
  expect(isPausedSync(root)).toBe(true);
  await pauseCommand({ dataDir: root }, false, io);
  expect(isPausedSync(root)).toBe(false);
});

it("stop asks the running reader to end and waits until its lock is released", async () => {
  const { io, err } = capture();
  // Nothing running: nothing to ask, no flag left behind.
  expect(await stopCommand({ dataDir: root }, io)).toBe(0);
  expect(err.join("\n")).toContain("No hay ningún lector en marcha");
  expect(isStopRequestedSync(root)).toBe(false);

  const release = await acquireLock(root, 4242, () => true);
  let clock = 0;
  const seen: boolean[] = [];
  const code = await stopCommand({ dataDir: root }, io, {
    alive: () => true,
    now: () => clock,
    async sleep(ms) {
      clock += ms;
      seen.push(isStopRequestedSync(root));
      // The reader sees the request on its next look and lets go of its lock.
      if (seen.length === 2) await release();
    },
  });
  expect(code).toBe(0);
  expect(seen).toEqual([true, true]);
  expect(err.at(-1)).toBe("Lector detenido.");
});

it("stop gives up waiting after its limit and says the reader will end on its own", async () => {
  const { io, err } = capture();
  await acquireLock(root, 4242, () => true);
  let clock = 0;
  const code = await stopCommand({ dataDir: root }, io, {
    alive: () => true,
    now: () => clock,
    sleep: async (ms) => void (clock += ms),
    timeoutMs: 2_000,
  });
  expect(code).toBe(1);
  expect(err.at(-1)).toContain("no se ha detenido todavía");
});

const status: ReaderStatus = {
  schema: "lh-reader-status/1",
  pid: 4242,
  startedAt: "2026-12-21T10:00:00.000Z",
  updatedAt: "2026-12-21T10:05:00.000Z",
  stoppedAt: null,
  paused: false,
  engine: { state: "stopped", reason: "vram", device: null },
  app: { lastContactAt: "2026-12-21T10:04:58.000Z", ok: true, failure: null },
  jobs: [{ kind: "statement_read", page: 3, pages: 12 }],
  privacy: { mode: "hybrid", approval: "each" },
  external: { awaitingApproval: 2, sent: 1 },
};

it("status tells when a model's file is another one", () => {
  const now = Date.parse("2026-12-21T10:05:00.000Z");
  const text = formatStatus({ ...status, models: [{ name: "Invented", state: "changed", at: "2026-12-21T10:00:00.000Z" }, { name: "Other", state: "missing", at: null }] }, true, now);
  expect(text).toContain("Aviso, Invented: el archivo no es el que se usaba; pasa la prueba de carga antes de usarse (cambió hace 5 min)");
  expect(text).toContain("Aviso, Other: falta un archivo");
});
it("status explains a busy card, the page in progress and the privacy mode", async () => {
  const text = formatStatus(status, true, Date.parse("2026-12-21T10:05:01.000Z"));
  expect(text).toContain("En marcha: sí (proceso 4242");
  expect(text).toContain("memoria libre suficiente");
  expect(text).toContain("extracto, página 3 de 12");
  expect(text).toContain("híbrido");
  expect(text).toContain("2 por aprobar, 1 enviadas");
  expect(text).not.toContain("Respondedor");
  const codex = formatStatus({ ...status, responder: { kind: "codex", problem: "not_signed_in" } }, true, Date.now());
  expect(codex).toContain("Respondedor: Codex integrado");
  expect(codex).toContain("codex login");
  expect(formatStatus({ ...status, responder: { kind: "none", problem: null } }, true, Date.now())).toContain("Respondedor: ninguno");
  await writeStatus(root, status);
  const { io, out } = capture();
  expect(await statusCommand({ dataDir: root }, io, { alive: () => true, now: Date.now })).toBe(0);
  expect(out[0]).toContain("página 3 de 12");
  // Its process is gone: not running, exit 1.
  expect(await statusCommand({ dataDir: root }, io, { alive: () => false, now: Date.now })).toBe(1);
});

it("status exits 1 when the reader never ran", async () => {
  const { io, out } = capture();
  expect(await statusCommand({ dataDir: root }, io)).toBe(1);
  expect(out[0]).toContain("En marcha: no");
});

it("the lock lets one reader in and takes over a stale one", async () => {
  const release = await acquireLock(root, 100, () => true);
  await expect(acquireLock(root, 200, () => true)).rejects.toMatchObject({ name: "AlreadyRunningError", pid: 100 });
  // The process that held it is gone.
  const second = await acquireLock(root, 200, () => false);
  await release(); // not its lock any more: left alone
  expect(existsSync(join(root, "lector.lock"))).toBe(true);
  await second();
  expect(existsSync(join(root, "lector.lock"))).toBe(false);
});

it("a busy card means waiting with the reason, never the CPU", async () => {
  let tries = 0;
  const { io, err } = capture();
  const sleeps: number[] = [];
  await waitForEngine(
    {
      async ensureReady() {
        if (++tries < 3) throw new RuntimeError("vram");
      },
    },
    io,
    { sleep: async (ms) => void sleeps.push(ms), waitMs: 5 },
  );
  expect(tries).toBe(3);
  expect(sleeps).toEqual([5, 5]);
  expect(err.filter((l) => l.includes("memoria libre"))).toHaveLength(1);
  // Anything else is not a wait: it fails at once.
  await expect(
    waitForEngine({ ensureReady: async () => Promise.reject(new RuntimeError("load")) }, io, { sleep: async () => undefined }),
  ).rejects.toMatchObject({ reason: "load" });
});

it("diagnose loads only the configured model, checks it on an invented invoice and unloads it", async () => {
  const config = loadConfig("config.example.json");
  const events: string[] = [];
  const checks = modelChecks(
    config,
    () => ({
      identifier: "lh-test",
      endpoint: () => ({ baseUrl: "http://127.0.0.1:1234/v1", apiKey: null }),
      ensureReady: async () => void events.push("load"),
      stop: async () => void events.push("unload"),
    }),
    (role) => ({
      supportsImages: role.images,
      async completeJson(request) {
        events.push("ask " + role.model);
        return request.parse.parse({
          fields: { supplier: "x", invoiceNumber: null, invoiceDate: null, dueDate: null, subtotal: "48.00", taxAmount: null, total: "48.00", currencyReference: "GBP" },
          supplierGstNumber: null,
          lines: [{ description: "Test widget", quantity: 2, net: "48.00", gst: null }],
          textLayer: false,
        });
      },
    }),
  );
  await expect(checks.checkLoad("numind/NuExtract3")).rejects.toMatchObject({ reason: "not_configured" });
  await checks.checkLoad("AtomicChat/Qwen4-35B-A3B-Uncensored-GGUF");
  await checks.checkInference("AtomicChat/Qwen4-35B-A3B-Uncensored-GGUF");
  await checks.release();
  // Its reading, and how many papers the picture shows.
  expect(events).toEqual(["load", "ask lh-test", "ask lh-test", "unload"]);
}, 30000);

it("--help lists every command in Spanish; unknown arguments exit 2", async () => {
  const { io, out } = capture();
  expect(await main(["--help"], io)).toBe(0);
  for (const command of ["run", "status", "pause", "resume", "stop", "token", "diagnose", "fixtures", "bench", "pending", "approve", "reject", "egress-log", "respond", "simulate-responder", "read", "show-draft", "inspect", "check-config"])
    expect(out[0]).toContain(command);
  expect(out[0]).toBe(HELP);
  const bad = capture();
  expect(await main(["read", "invoice", "config.example.json", "x.pdf", "out", "--chatgpt"], bad.io)).toBe(2);
  expect(await main(["nope"], bad.io)).toBe(2);
});

it("check-config accepts the example and reports local privacy", async () => {
  const { io, out, err } = capture();
  expect(await main(["check-config", "config.example.json"], io)).toBe(0);
  expect(out).toEqual(["Configuración válida"]);
  expect(err.join("\n")).toContain("solo local");
  expect(err.join("\n")).toContain("Respondedor: ninguno");
});

it("respond refuses in local mode", async () => {
  const { io, err } = capture();
  expect(await main(["respond", "config.example.json", "--una-vez"], io)).toBe(1);
  expect(err.join("\n")).toContain("modo local");
});

it("pending, approve and reject refuse politely in local mode", async () => {
  const { io, err } = capture();
  expect(await main(["pending", "config.example.json"], io)).toBe(0);
  expect(await main(["approve", "config.example.json", "6f1c2a4e-8d0b-4c3e-9a51-2b7d9e0f4a11"], io)).toBe(1);
  expect(err.join("\n")).toContain("modo local");
});

it("bench --simulado writes its JSON report where --salida says", async () => {
  const { io, out } = capture();
  const report = join(root, "informe.json");
  const code = await main(["bench", "config.example.json", join(root, "fx"), "--simulado", "--salida", report], io);
  expect(out.join("\n")).toContain("[simulado]");
  const json = JSON.parse(await readFile(report, "utf8"));
  expect(json).toMatchObject({ schema: "lh-bench/1", provenance: "simulated" });
  // The exit code is the verdict (the simulated external answer is wrong on purpose every 9th row).
  expect(code).toBe(json.verdict === "pass" ? 0 : 1);
}, 120000);
