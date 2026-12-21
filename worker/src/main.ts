// Builds the real pieces for each command and runs it. cli.ts only calls main().
import { execFile } from "node:child_process";
import { appendFileSync, mkdirSync, renameSync, statSync } from "node:fs";
import * as fsp from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { createServerClient } from "./api-client.ts";
import {
  formatBenchReport,
  loadThresholds,
  runBench,
  simulatedLlmFactory,
  systemMemorySampler,
  type BenchLlm,
} from "./bench.ts";
import {
  consoleIo,
  decideCommand,
  defaultDraftsDir,
  egressLogCommand,
  modelChecks,
  pauseCommand,
  pendingCommand,
  readInputFile,
  readToDraft,
  runReader,
  showDraftCommand,
  statusCommand,
  stopCommand,
  tokenCommand,
  waitForEngine,
  REASON_ES,
  type Io,
} from "./commands.ts";
import { loadConfig, readToken } from "./config.ts";
import { defaultDiagnoseDeps, diagnose, formatDiagnosis } from "./diagnose.ts";
import { loadPdf } from "./documents/pdf.ts";
import { DpapiUnavailableError } from "./drafts.ts";
import { createEgressBoundary } from "./egress/boundary.ts";
import { respondOnce } from "./egress/simulated-responder.ts";
import { defaultFixturesDir, generateFixtures, loadFixtures } from "./fixtures/generate.ts";
import { createLogger } from "./log.ts";
import { createLlmClient } from "./model/llm-client.ts";
import { createLlamaServerRuntime, llamaServerVersion, realLlamaDeps } from "./model/llama-server.ts";
import { createModelSwitch } from "./model/model-switch.ts";
import { createRuntime, defaultTools, execHidden, launchHidden, RuntimeError, type LocalRuntime } from "./model/runtime.ts";
import { appDataDir } from "./egress/config.ts";
import { createHistoryStore } from "./panel/history.ts";
import { HISTORY_DIR, LOG_FILE } from "./state.ts";
import {
  LlmError,
  UnreadableDocumentError,
  type Logger,
  type ManagedRuntimeConfig,
  type ReaderConfig,
  type RoleConfig,
} from "./types.ts";

export const HELP = `LedgerHarbour · Lector local

Uso: node dist/lh-reader.mjs <orden> [argumentos]

Con la app (cola de trabajo):
  run <config.json>                 Conecta con LedgerHarbour y lee lo que la app encola. Ctrl+C para detener.
  status <config.json>              Estado del lector en marcha: motor, app, trabajo en curso, privacidad.
  pause <config.json>               Deja de tomar trabajo y descarga su modelo.
  resume <config.json>              Vuelve a tomar trabajo.
  stop <config.json>                Detiene el «run» en marcha como Ctrl+C (limpio, descarga solo su modelo) y espera.
  token <config.json> [--rotar]     Crea el archivo del token e imprime solo su huella SHA-256.

Modo híbrido (carpeta de intercambio):
  pending <config.json>             Muestra EXACTAMENTE los paquetes enmascarados que esperan aprobación.
  approve <config.json> <id>        Aprueba una consulta: sale a la carpeta de intercambio.
  reject <config.json> <id>         La rechaza: no sale y no se vuelve a preguntar.
  egress-log <config.json>          Todo lo que ha salido de este equipo, con su huella.
  simulate-responder <config.json> [--una-vez]
                                    SIMULACIÓN de la tarea externa para probar sin ningún servicio.

En este equipo, sin la app:
  read invoice|statement <config.json> <original.pdf|jpg> [carpeta]
                                    Lee un documento y guarda un borrador cifrado (DPAPI).
  show-draft <borrador.lhdraft>     Descifra un borrador y lo muestra en pantalla.
  inspect <archivo.pdf>             Cuenta páginas y páginas con texto.
  check-config <config.json>        Valida la configuración sin abrir conexiones ni leer el token.
  diagnose [config.json] [--solo-tamanos] [--cargar] [--inferir]
                                    Inventario de modelos, tarjeta gráfica, RAM y motor.
  fixtures [carpeta]                Genera los documentos inventados del banco de pruebas.
  bench <config.json> [carpeta] [--simulado] [--salida informe.json] [--solo id,id]
                                    Mide la lectura con los documentos inventados
                                    (--solo: solo esos documentos, por id o prefijo).
  windows                           Menú de Lector.cmd.

Más detalles en README.md y docs/intercambio.md.`;

const THRESHOLDS = fileURLToPath(new URL("../fixtures/bench.thresholds.json", import.meta.url));

/** Log lines go to the screen and to dataDir/registro.log (rotated at 5 MB). No content ever. */
export function readerLogger(dataDir: string | null, write: (line: string) => void = (l) => process.stderr.write(l + "\n")): Logger {
  const file = dataDir ? join(dataDir, LOG_FILE) : null;
  if (dataDir) mkdirSync(dataDir, { recursive: true, mode: 0o700 });
  return createLogger((line) => {
    write(line);
    if (!file) return;
    try {
      if ((statSync(file, { throwIfNoEntry: false })?.size ?? 0) > 5 * 1024 * 1024) renameSync(file, file + ".1");
      appendFileSync(file, line + "\n", { mode: 0o600 });
    } catch {
      /* The screen still has it. */
    }
  });
}

export function makeRuntime(
  config: { runtime: ManagedRuntimeConfig; roles: { reader: RoleConfig } },
  log: Logger,
  options: { allowCpu?: boolean; probe?: boolean } = {},
) {
  const runtime = { ...config.runtime, ...(options.allowCpu === undefined ? {} : { allowCpu: options.allowCpu }) };
  const common = {
    exec: execHidden,
    fetch,
    log,
    now: Date.now,
    sleep: (ms: number) => new Promise<void>((done) => setTimeout(done, ms)),
    tools: defaultTools(runtime.command),
  };
  if (runtime.manage && runtime.engine === "llama-server")
    return createLlamaServerRuntime(
      runtime,
      config.roles.reader,
      // One folder for every reader on this PC, so an orphan is found whatever config started it.
      { ...common, llama: realLlamaDeps(join(appDataDir(), "Motor"), execHidden, common.tools.powershell) },
      { probe: options.probe },
    );
  return createRuntime(
    runtime,
    config.roles.reader,
    {
      exec: execHidden,
      launch: launchHidden,
      fetch,
      log,
      now: Date.now,
      sleep: (ms) => new Promise((done) => setTimeout(done, ms)),
      tools: defaultTools(runtime.command),
    },
    { probe: options.probe },
  );
}

/** Model and engine named in a bench report; no paths. */
function engineLabel(runtime: ManagedRuntimeConfig, fallback: string) {
  if (runtime.engine === "llama-server" && runtime.llamaServer)
    return "llama-server " + (runtime.llamaServer.model.split(/[\\/]/).pop() ?? fallback).replace(/-0+1-of-\d+\.gguf$|\.gguf$/i, "");
  return runtime.lmstudio ? `${runtime.lmstudio.modelKey} ${runtime.lmstudio.quantization}` : fallback;
}
const STOP_FAILED_ES = (runtime: ManagedRuntimeConfig) =>
  runtime.engine === "llama-server"
    ? "No se pudo parar el motor local; se parará la próxima vez que arranque el lector."
    : "Comprueba la memoria en LM Studio: el modelo se descargará tras su límite de inactividad.";

/** The reader's model client, talking to wherever (and with whatever key) the runtime runs now. */
export function readerLlm(role: RoleConfig, runtime: Pick<LocalRuntime, "identifier" | "endpoint">) {
  return createLlmClient({ ...role, model: runtime.identifier }, fetch, () => runtime.endpoint());
}

/** Aborts on Ctrl+C (or the task closing); a second Ctrl+C ends at once. */
function interruptible(io: Io) {
  const controller = new AbortController();
  const stop = () => {
    if (controller.signal.aborted) process.exit(130);
    io.err("Deteniendo: se termina limpio y se descarga solo el modelo de este lector…");
    controller.abort();
  };
  const signals: NodeJS.Signals[] = ["SIGINT", "SIGTERM", ...(process.platform === "win32" ? (["SIGBREAK"] as NodeJS.Signals[]) : [])];
  for (const s of signals) process.on(s, stop);
  return {
    signal: controller.signal,
    dispose: () => {
      for (const s of signals) process.off(s, stop);
    },
  };
}

export async function runCommand(configPath: string, io: Io = consoleIo) {
  const config = loadConfig(configPath);
  let token: string;
  try {
    token = readToken(config);
  } catch {
    io.err("No hay un token válido en el archivo configurado. Créalo con «token <config.json>».");
    return 1;
  }
  const log = readerLogger(config.dataDir);
  const models = createModelSwitch({
    config,
    log,
    makeRuntime: (settings) => makeRuntime(settings, log),
    makeLlm: readerLlm,
  });
  const history = createHistoryStore({
    dir: join(config.dataDir, HISTORY_DIR),
    logFile: join(config.dataDir, LOG_FILE),
  });
  const client = createServerClient(config, token);
  const egress = createEgressBoundary(config.egress, { logger: log });
  const stop = interruptible(io);
  try {
    return await runReader({
      config,
      models,
      history,
      client,
      egress,
      log,
      io,
      signal: stop.signal,
      draftsDir: defaultDraftsDir(),
    });
  } finally {
    stop.dispose();
  }
}

export async function diagnoseCommand(
  configPath: string | null,
  flags: { load: boolean; inference: boolean; sizeOnly: boolean },
  io: Io = consoleIo,
) {
  const base = configPath ? loadConfig(configPath) : (await import("./windows.ts")).launcherConfig();
  const log = readerLogger(null, () => undefined);
  const checks = modelChecks(base, () => makeRuntime(base, log, { probe: false }), (role, runtime) => readerLlm(role, runtime));
  try {
    const report = await diagnose(
      defaultDiagnoseDeps({
        checkLoad: checks.checkLoad,
        checkInference: checks.checkInference,
        ...(base.runtime.engine === "llama-server" && base.runtime.llamaServer
          ? { engine: { name: "llama-server" as const, version: () => llamaServerVersion(base.runtime.llamaServer!) } }
          : {}),
      }),
      { load: flags.load || flags.inference, inference: flags.inference, sizeOnly: flags.sizeOnly },
    );
    io.out(formatDiagnosis(report));
    return 0;
  } finally {
    await checks.release().catch(() => io.err("No se pudo descargar el modelo de la prueba."));
  }
}

export async function fixturesCommand(folder: string | null, io: Io = consoleIo) {
  const outDir = folder ?? defaultFixturesDir();
  const corpus = await generateFixtures({ outDir });
  io.err(`${corpus.entries.length} documentos inventados (semilla ${corpus.seed}) en la carpeta indicada.`);
  io.out(outDir);
  return 0;
}

export async function benchCommand(
  configPath: string,
  folder: string | null,
  flags: { simulated: boolean; out: string | null; only?: string[] | null },
  io: Io = consoleIo,
) {
  const config = loadConfig(configPath);
  const thresholds = await loadThresholds(THRESHOLDS);
  const dir = folder ?? defaultFixturesDir();
  let corpus: { entries: Awaited<ReturnType<typeof loadFixtures>>["entries"] };
  try {
    corpus = await loadFixtures(dir);
  } catch {
    // None yet, or written by an older generator: measured as they are today.
    io.err("Generando los documentos inventados…");
    corpus = await generateFixtures({ outDir: dir });
  }
  if (flags.only?.length) {
    const only = flags.only;
    corpus = { entries: corpus.entries.filter((e) => only.some((id) => e.id === id || e.id.startsWith(id))) };
    if (!corpus.entries.length) {
      io.err("Ningún documento inventado coincide con --solo.");
      return 2;
    }
  }
  const common = { readBytes: (p: string) => fsp.readFile(p), now: () => Date.now() };
  let report;
  if (flags.simulated) {
    io.err("Banco de pruebas SIMULADO: el modelo responde con la respuesta esperada. Mide la tubería, no el modelo.");
    report = await runBench(
      { fixtures: corpus.entries, fixturesDir: dir, thresholds, model: "simulado" },
      { ...common, llmFor: simulatedLlmFactory(corpus.entries) },
    );
  } else {
    const log = readerLogger(null, () => undefined);
    const runtime = makeRuntime(config, log);
    try {
      io.err("Cargando el modelo local…");
      await waitForEngine(runtime, io);
      const llm = readerLlm(config.roles.reader, runtime);
      const measured: BenchLlm = {
        provenance: "measured",
        supportsImages: llm.supportsImages,
        completeJson: (request) => llm.completeJson(request),
      };
      const run = (program: "nvidia-smi", args: string[]) =>
        new Promise<string>((resolve, reject) =>
          execFile(defaultTools(config.runtime.command).nvidiaSmi, args, { windowsHide: true, timeout: 20_000 }, (e, out) =>
            e ? reject(e) : resolve(out),
          ),
        );
      report = await runBench(
        {
          fixtures: corpus.entries,
          fixturesDir: dir,
          thresholds,
          model: engineLabel(config.runtime, config.roles.reader.model),
        },
        { ...common, llmFor: () => measured, sampleMemory: systemMemorySampler(run) },
      );
    } finally {
      await runtime.stop().catch(() => io.err("No se pudo descargar el modelo del banco de pruebas."));
    }
  }
  io.out(formatBenchReport(report));
  if (flags.out) {
    await fsp.writeFile(flags.out, JSON.stringify(report, null, 2) + "\n");
    io.err("Informe JSON escrito.");
  }
  return report.verdict === "pass" ? 0 : 1;
}

export async function simulateResponderCommand(configPath: string, once: boolean, io: Io = consoleIo) {
  const config = loadConfig(configPath);
  io.err("*** SIMULACIÓN *** Este proceso hace el papel de la tarea externa con una regla fija.");
  io.err("No llama a ChatGPT ni a ningún servicio: solo lee outbox/ y escribe inbox/ en la carpeta de intercambio.");
  if (config.egress.mode !== "hybrid")
    io.err("Aviso: la configuración está en modo local, así que nunca aparecerá ninguna consulta.");
  if (once) {
    const n = await respondOnce(config.egress.exchangeDir);
    io.err(`Simulación: ${n} respuesta(s) escritas.`);
    return 0;
  }
  const stop = interruptible(io);
  try {
    while (!stop.signal.aborted) {
      const n = await respondOnce(config.egress.exchangeDir).catch(() => 0);
      if (n) io.err(`Simulación: ${n} respuesta(s) escritas.`);
      await new Promise<void>((done) => {
        const timer = setTimeout(done, 5_000);
        stop.signal.addEventListener("abort", () => (clearTimeout(timer), done()), { once: true });
      });
    }
    return 0;
  } finally {
    stop.dispose();
  }
}

/** Reads one document on this PC into an encrypted draft, waiting while the card is busy. */
export async function readCommand(
  kind: "invoice_read" | "statement_read",
  config: Pick<ReaderConfig, "runtime" | "roles" | "kinds" | "egress">,
  source: string,
  folder: string | null,
  io: Io = consoleIo,
  options: { allowCpu?: boolean } = {},
) {
  if (!config.kinds.includes(kind)) {
    io.err("Ese tipo de documento está desactivado en la configuración (kinds).");
    return 1;
  }
  const file = await readInputFile(source);
  const log = readerLogger(null, (line) => {
    if (line.includes('"cpu_mode"')) io.err("La tarjeta gráfica está ocupada: se usa la CPU, como elegiste. Será más lento.");
  });
  const runtime = makeRuntime(config, log, { allowCpu: options.allowCpu ?? false, probe: false });
  io.err("Preparando el modelo local. Puede tardar varios minutos.");
  await waitForEngine(runtime, io);
  try {
    const path = await readToDraft({
      kind,
      file,
      llm: readerLlm(config.roles.reader, runtime),
      draftsDir: folder ?? defaultDraftsDir(),
      draft: { ttlMs: config.egress.draftTtlMs },
    });
    io.err("Borrador cifrado guardado. Revisa las filas y los importes frente al original antes de contabilizar. Ábrelo con «show-draft»:");
    io.out(path);
    return 0;
  } finally {
    await runtime.stop().catch(() => io.err(STOP_FAILED_ES(config.runtime)));
  }
}

function describeError(command: string, error: unknown) {
  if (error instanceof LlmError) return "Fallo del lector local: " + error.reason;
  if (error instanceof RuntimeError) return "El motor local no está listo: " + REASON_ES[error.reason] + ".";
  if (error instanceof DpapiUnavailableError) return "Los borradores cifrados necesitan Windows (DPAPI).";
  if (error instanceof UnreadableDocumentError || command === "inspect") return "Documento ilegible o fuera de límites";
  if (error instanceof Error && (error.name === "ZodError" || error instanceof SyntaxError)) return "Configuración inválida";
  if ((error as NodeJS.ErrnoException)?.code === "ENOENT") return "No se encuentra el archivo indicado.";
  return "No se pudo completar la operación.";
}

/** Parses the arguments and runs one command. Resolves with the exit code. */
export async function main(argv: string[], io: Io = consoleIo): Promise<number> {
  const flags = new Set(argv.filter((a) => a.startsWith("--")));
  const positional: string[] = [];
  let out: string | null = null;
  let solo: string | null = null;
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === "--salida") {
      out = argv[++i] ?? null;
    } else if (argv[i] === "--solo") {
      solo = argv[++i] ?? null;
    } else if (!argv[i].startsWith("--")) positional.push(argv[i]);
  }
  const [command, a, b, c, d] = positional;
  const only = (allowed: string[], max: number) =>
    [...flags].every((f) => allowed.includes(f)) && positional.length <= max;
  if (!command || flags.has("--help") || flags.has("-h") || command === "help") {
    io.out(HELP);
    return command || flags.has("--help") ? 0 : 2;
  }
  try {
    switch (command) {
      case "run":
        if (a && only([], 2)) return await runCommand(a, io);
        break;
      case "status":
        if (a && only([], 2)) return await statusCommand(loadConfig(a), io);
        break;
      case "pause":
      case "resume":
        if (a && only([], 2)) return await pauseCommand(loadConfig(a), command === "pause", io);
        break;
      case "stop":
        if (a && only([], 2)) return await stopCommand(loadConfig(a), io);
        break;
      case "token":
        if (a && only(["--rotar"], 2)) return await tokenCommand(loadConfig(a).tokenFile, flags.has("--rotar"), io);
        break;
      case "pending":
      case "egress-log": {
        if (!a || !only([], 2)) break;
        const config = loadConfig(a);
        const egress = createEgressBoundary(config.egress);
        return command === "pending" ? await pendingCommand(config, egress, io) : await egressLogCommand(egress, io);
      }
      case "approve":
      case "reject": {
        if (!a || !b || !only([], 3)) break;
        const config = loadConfig(a);
        return await decideCommand(config, createEgressBoundary(config.egress), b, command === "approve", io);
      }
      case "simulate-responder":
        if (a && only(["--una-vez"], 2)) return await simulateResponderCommand(a, flags.has("--una-vez"), io);
        break;
      case "read":
        if ((a === "invoice" || a === "statement") && b && c && only([], 5))
          return await readCommand(a === "invoice" ? "invoice_read" : "statement_read", loadConfig(b), c, d ?? null, io);
        break;
      case "show-draft":
        if (a && only([], 2)) return await showDraftCommand(a, io);
        break;
      case "inspect":
        if (a && only([], 2)) {
          const pages = await loadPdf((await readInputFile(a)).bytes);
          io.out(JSON.stringify({ pages: pages.length, textPages: pages.filter((p) => p.text !== null).length }));
          return 0;
        }
        break;
      case "check-config":
        if (a && only([], 2)) {
          const config = loadConfig(a);
          io.out("Configuración válida");
          io.err(
            config.egress.mode === "local"
              ? "Privacidad: solo local."
              : `Privacidad: híbrido, aprobación ${config.egress.approval === "each" ? "de cada consulta" : "automática"}.`,
          );
          return 0;
        }
        break;
      case "diagnose":
        if (only(["--cargar", "--inferir", "--solo-tamanos"], 2))
          return await diagnoseCommand(a ?? null, {
            load: flags.has("--cargar"),
            inference: flags.has("--inferir"),
            sizeOnly: flags.has("--solo-tamanos"),
          }, io);
        break;
      case "fixtures":
        if (only([], 2)) return await fixturesCommand(a ?? null, io);
        break;
      case "bench":
        if (a && only(["--simulado", "--salida", "--solo"], 3) && (!flags.has("--salida") || out) && (!flags.has("--solo") || solo))
          return await benchCommand(
            a,
            b ?? null,
            { simulated: flags.has("--simulado"), out, only: solo ? solo.split(",").filter(Boolean) : null },
            io,
          );
        break;
      case "windows":
        if (only([], 1)) return await (await import("./windows.ts")).windowsMenu(io);
        break;
    }
  } catch (error) {
    io.err(describeError(command, error));
    return 1;
  }
  io.err("Orden o argumentos no válidos. Usa --help para ver las órdenes.");
  return 2;
}
