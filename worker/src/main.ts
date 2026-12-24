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
import { formatConsistency, llamaServers, loadClock, loadReport, measureConsistency, saveReport } from "./consistency.ts";
import {
  closeDataFolder,
  consoleIo,
  createPipelines,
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
  DOCUMENTS_ES,
  REASON_ES,
  type Io,
} from "./commands.ts";
import { loadConfig, readToken } from "./config.ts";
import { defaultDiagnoseDeps, diagnose, formatDiagnosis } from "./diagnose.ts";
import { checkDocuments, documentsReason } from "./documents/check.ts";
import { loadPdf } from "./documents/pdf.ts";
import { SandboxError } from "./documents/sandbox.ts";
import { DpapiUnavailableError } from "./drafts.ts";
import { auditCheckCommand, auditCommand, auditDir } from "./audit/commands.ts";
import { createAuditTrail } from "./audit/trail.ts";
import { readerIdentity } from "./audit/version.ts";
import { createEgressBoundary } from "./egress/boundary.ts";
import { createCodexResponder, RESPONDER_PROBLEM_ES, resolveCodexCommand, type CodexConfig } from "./egress/codex-responder.ts";
import { respondOnce } from "./egress/simulated-responder.ts";
import { defaultFixturesDir, generateFixtures, loadFixtures } from "./fixtures/generate.ts";
import { generateHardFixtures } from "./fixtures/hard.ts";
import { variedPapers } from "./fixtures/varied.ts";
import { createLogger } from "./log.ts";
import { createLlmClient } from "./model/llm-client.ts";
import { createOcrReader } from "./model/ocr-client.ts";
import { createMatcher, type ManagedMatcher } from "./double/matcher.ts";
import type { IndependentReader } from "./pipelines/independent.ts";
import { createModelWatch, modelFileName, partsOf, type WatchedModel } from "./model/fingerprints.ts";
import { createLlamaServerRuntime, expandHome, llamaServerVersion, realLlamaDeps } from "./model/llama-server.ts";
import type { ModelSettings } from "./model/catalog.ts";
import { createModelSwitch, type ModelSwitch } from "./model/model-switch.ts";
import { createRuntime, defaultTools, execHidden, launchHidden, RuntimeError, type LocalRuntime } from "./model/runtime.ts";
import { appDataDir } from "./egress/config.ts";
import { createHistoryStore } from "./panel/history.ts";
import { acquireLock, AlreadyRunningError, HISTORY_DIR, isPausedSync, isStopRequestedSync, LOG_FILE, requestStop } from "./state.ts";
import {
  LlmError,
  UnreadableDocumentError,
  type LlmClient,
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
  pending <config.json>             Muestra EXACTAMENTE los paquetes limpios que esperan aprobación.
  approve <config.json> <id>        Aprueba una consulta: sale a la carpeta de intercambio.
  reject <config.json> <id>         La rechaza: no sale y no se vuelve a preguntar.
  egress-log <config.json>          Todo lo que ha salido de este equipo (líneas y documentos), con su huella.
  audit <config.json> [--desde AAAA-MM-DD] [--hasta AAAA-MM-DD] [--csv archivo] [--json archivo]
                                    Historial de auditoría: qué se hizo con cada documento y qué salió. Lo muestra o lo exporta.
  audit-check <config.json>         Comprueba que a ese historial no le falta ni le cambia nada (código 1 si hay daños).
  respond <config.json> [--una-vez] Respondedor Codex a solas (diagnóstico): contesta lo que haya en outbox/.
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
  constancia <config.json> <carpeta> --salida informe.json [--repeticiones 3] [--solo id,id] [--categorias] [--minutos 7] [--respuestas archivo]
                                    Lee varias veces los documentos inventados (también los difíciles y sus fotos) con los
                                    mismos pasos que «run» y dice qué cambia, qué está mal sin aviso y qué entraría solo.
                                    Solo en modo local. Suelta la tarjeta cada --minutos y no empieza con otro motor en ella.
                                    Con el mismo --salida sigue donde se quedó.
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
  options: { allowCpu?: boolean; probe?: boolean; reserveMb?: () => number } = {},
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
      { probe: options.probe, reserveMb: options.reserveMb },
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

/**
 * The engine of each main model and, when it is configured, the one independent
 * reader beside whichever is loaded. That one starts with the first photo or
 * scan (about 2 s) and only if its memory is free; when it is not, or it fails,
 * the page has no independent text and the document waits for a person. Stopping
 * a main one stops both: on a pause nothing stays on the card, and on a change
 * of model the next one is placed first, with all the memory there is.
 */
export function makeEngines(
  config: Pick<ReaderConfig, "runtime" | "roles" | "independentReader">,
  log: Logger,
  options: { allowCpu?: boolean; probe?: boolean } = {},
  make: typeof makeRuntime = makeRuntime,
): { runtimeFor(settings: Pick<ReaderConfig, "runtime" | "roles">): LocalRuntime; independent: IndependentReader | null } {
  const extra = config.independentReader;
  const main = config.runtime.llamaServer;
  if (!extra || !main) return { runtimeFor: (settings) => make(settings, log, options), independent: null };
  const ocr = make(
    {
      runtime: {
        ...config.runtime,
        args: [],
        allowCpu: false,
        minTokensPerSecond: 0,
        minFreeVramMb: extra.vramMb + extra.vramMarginMb,
        llamaServer: {
          executable: extra.executable ?? main.executable,
          libraryDirs: extra.libraryDirs ?? main.libraryDirs,
          model: extra.model,
          mmproj: extra.mmproj,
          contextLength: extra.contextLength,
          // Not a mixture of experts: all of it on the card, or not at all.
          expertLayers: 0,
          vramBaseMb: extra.vramMb,
          vramPerLayerMb: 1,
          vramMarginMb: extra.vramMarginMb,
        },
      },
      roles: { reader: { ...config.roles.reader, model: "ocr", images: true, extraBody: {}, thinkingLowBody: {} } },
    },
    // Its own event names: a "runtime_waiting" always speaks of the main model.
    {
      info: (event, fields) => log.info("independent_" + event, fields),
      warn: (event, fields) => log.warn("independent_" + event, fields),
    },
    { probe: false },
  );
  const copyText = createOcrReader(() => ocr.ensureReady(), () => ocr.endpoint());
  return {
    runtimeFor(settings) {
      const runtime = make(settings, log, {
        ...options,
        reserveMb: () => (ocr.state() === "ready" ? 0 : extra.vramMb),
      });
      return {
        ...runtime,
        async stop() {
          const stopped = await Promise.allSettled([ocr.stop(), runtime.stop()]);
          for (const s of stopped) if (s.status === "rejected") throw s.reason;
        },
      };
    },
    independent: { readText: (image, signal) => doubting(ocr, () => copyText.readText(image, signal)) },
  };
}

/** At least this part of the second reader goes on the card; with less it is too slow to be worth the change. */
const SECOND_MIN_SHARE = 0.6;
/** Settings of the second reader of invoices, or null when there is none. Whole on the card unless its layers are given. */
export function secondSettings(config: Pick<ReaderConfig, "runtime" | "roles" | "secondReader">): ModelSettings | null {
  const extra = config.secondReader;
  const main = config.runtime.llamaServer;
  if (!extra || !main) return null;
  const layers = extra.layers ?? 0;
  const perLayer = extra.vramPerLayerMb ?? 1;
  const base = extra.vramMb - layers * perLayer;
  return {
    runtime: {
      ...config.runtime,
      allowCpu: false,
      fullGpuFreeVramMb: undefined,
      minFreeVramMb: base + Math.ceil(layers * SECOND_MIN_SHARE) * perLayer + extra.vramMarginMb,
      llamaServer: {
        executable: extra.executable ?? main.executable,
        libraryDirs: extra.libraryDirs ?? main.libraryDirs,
        model: extra.model,
        mmproj: extra.mmproj,
        contextLength: extra.contextLength,
        expertLayers: layers,
        wholeLayers: true,
        vramBaseMb: base,
        vramPerLayerMb: perLayer,
        vramMarginMb: extra.vramMarginMb,
      },
    },
    roles: { reader: { ...config.roles.reader, model: "second", images: true, extraBody: {}, thinkingLowBody: {}, promptFormat: "muse" } },
  };
}

/** Card memory of the small model whole, with its context (weights of 3.3 GB). */
const MATCHER_VRAM_MB = 4_200;
/** The small model that pairs two readings, in an engine of its own, or null when there is none. */
export function makeMatcher(
  config: Pick<ReaderConfig, "runtime" | "roles" | "matcher">,
  log: Logger,
  make: typeof makeRuntime = makeRuntime,
): ManagedMatcher | null {
  const extra = config.matcher;
  const main = config.runtime.llamaServer;
  if (!extra || !main) return null;
  const role: RoleConfig = { ...config.roles.reader, model: "matcher", images: false, extraBody: {}, thinkingLowBody: {}, promptFormat: "gemma" };
  const runtime = make(
    {
      runtime: {
        ...config.runtime,
        // More threads gain nothing and slow down whoever is using the PC (measured).
        args: ["-t", "8"],
        allowCpu: true,
        minTokensPerSecond: 0,
        minFreeVramMb: MATCHER_VRAM_MB + main.vramMarginMb,
        llamaServer: {
          executable: extra.executable ?? main.executable,
          libraryDirs: extra.libraryDirs ?? main.libraryDirs,
          model: extra.model,
          contextLength: extra.contextLength,
          expertLayers: 0,
          vramBaseMb: MATCHER_VRAM_MB,
          vramPerLayerMb: 1,
          vramMarginMb: main.vramMarginMb,
          cpuOnly: extra.device === "cpu",
        },
      },
      roles: { reader: role },
    },
    {
      info: (event, fields) => log.info("matcher_" + event, fields),
      warn: (event, fields) => log.warn("matcher_" + event, fields),
    },
    { probe: false },
  );
  return createMatcher({ name: modelFileName(extra.model), runtime, llm: readerLlm(role, runtime), log });
}
/** The matcher starts loading with the first invoice it will serve and stops when the main engines do. */
export function withMatcher(models: ModelSwitch, matcher: ManagedMatcher | null): ModelSwitch {
  if (!matcher) return models;
  return {
    ...models,
    readersFor(kind) {
      const pair = models.readersFor(kind);
      return (
        pair && {
          ...pair,
          use(role, work, signal) {
            matcher.warm();
            return pair.use(role, work, signal);
          },
        }
      );
    },
    async stop() {
      const stopped = await Promise.allSettled([matcher.stop(), models.stop()]);
      for (const s of stopped) if (s.status === "rejected") throw s.reason;
    },
  };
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
export function readerLlm(role: RoleConfig, runtime: Pick<LocalRuntime, "identifier" | "endpoint" | "doubt">, fetchImpl: typeof fetch = fetch): LlmClient {
  const llm = createLlmClient({ ...role, model: runtime.identifier }, fetchImpl, () => runtime.endpoint());
  return { supportsImages: llm.supportsImages, completeJson: (request) => doubting(runtime, () => llm.completeJson(request)) };
}
/** An engine that does not answer a request is started again before the next job, even if it says it is well. */
async function doubting<T>(runtime: Pick<LocalRuntime, "doubt">, ask: () => Promise<T>): Promise<T> {
  try {
    const answer = await ask();
    runtime.doubt?.(null);
    return answer;
  } catch (error) {
    // Any other failure is an answer all the same: refused, cut off, not what was asked for.
    if (error instanceof LlmError) runtime.doubt?.(error.reason === "model_unavailable" ? "restart" : null);
    throw error;
  }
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

/** The built-in responder for `run`: only with egress hybrid and `responder.kind: "codex"`; null otherwise. */
export function readerResponder(
  config: Pick<ReaderConfig, "egress" | "dataDir">,
  log: Logger,
  make: typeof createCodexResponder = createCodexResponder,
) {
  if (config.egress.mode !== "hybrid" || config.egress.responder.kind !== "codex") return null;
  return make({
    exchangeDir: config.egress.exchangeDir,
    stateDir: config.egress.stateDir,
    config: config.egress.responder,
    maxAnswerBytes: config.egress.maxAnswerBytes,
    logger: log,
    isPaused: () => isPausedSync(config.dataDir),
  });
}

/** The engine and the models that the configuration names besides the ones in use, which the owner may change. */
export function watchedFiles(config: Pick<ReaderConfig, "runtime" | "independentReader" | "matcher">): WatchedModel[] {
  const main = config.runtime.manage && config.runtime.engine === "llama-server" ? config.runtime.llamaServer : undefined;
  if (!main) return [];
  const { independentReader: ocr, matcher } = config;
  const engines = [main.executable, ocr?.executable, matcher?.executable].filter((path) => path !== undefined).map((path) => expandHome(path));
  return [
    { name: "Motor local (llama-server)", files: [...new Set(engines)] },
    ...(ocr ? [{ name: modelFileName(ocr.model), files: [...partsOf(expandHome(ocr.model)), expandHome(ocr.mmproj)] }] : []),
    ...(matcher ? [{ name: modelFileName(matcher.model), files: partsOf(expandHome(matcher.model)) }] : []),
  ];
}
/** Names, without folders, of every model file in the configuration and of those chosen for each kind of job. */
export function auditModels(config: object, chosen: readonly string[] = []) {
  const files: string[] = [];
  const walk = (value: unknown) => {
    if (!value || typeof value !== "object") return;
    for (const [key, item] of Object.entries(value))
      if (key === "model" && typeof item === "string" && /\.gguf$/i.test(item))
        files.push(modelFileName(item));
      else walk(item);
  };
  walk(config);
  return [...new Set([...chosen.filter(Boolean), ...files])];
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
  await closeDataFolder(config.dataDir, io);
  const log = readerLogger(config.dataDir);
  const others = watchedFiles(config);
  /** The small models say in the log that they are ready: then their files have loaded and answered. */
  const telling: Logger = {
    warn: log.warn,
    info(event, fields) {
      log.info(event, fields);
      const model = event === "matcher_model_ready" ? config.matcher?.model : event === "independent_model_ready" ? config.independentReader?.model : undefined;
      if (model) watch.loaded(others.find(({ name }) => name === modelFileName(model))?.files ?? []);
    },
  };
  const { runtimeFor, independent } = makeEngines(config, telling);
  const matcher = makeMatcher(config, telling);
  const watch = createModelWatch({
    dataDir: config.dataDir,
    models: () => [...others, ...models.inUse()],
    log,
    busy: () => working > 0 || models.state() === "starting",
    onChange: (file) => models.changed(file),
  });
  /** Jobs in hand: meanwhile the disk is theirs. */
  let working = 0;
  const models = withMatcher(
    createModelSwitch({
      config,
      log,
      // The engine has just run too, whichever model it was for.
      onLoaded: (files) => watch.loaded([...files, ...(others[0]?.files ?? [])]),
      makeRuntime: runtimeFor,
      makeLlm: readerLlm,
      second: secondSettings(config),
    }),
    matcher,
  );
  const history = createHistoryStore({
    dir: join(config.dataDir, HISTORY_DIR),
    logFile: join(config.dataDir, LOG_FILE),
  });
  const client = createServerClient(config, token, fetch, { random: Math.random });
  const audit = createAuditTrail({
    dir: auditDir(config),
    egress: config.egress,
    workerId: config.workerId,
    reader: readerIdentity(),
    models: auditModels(config, config.kinds.map((kind) => models.modelNameFor(kind))),
    modelFor: models.modelNameFor,
    independentModel: config.independentReader ? modelFileName(config.independentReader.model) : null,
    log,
  });
  const egress = createEgressBoundary(config.egress, { logger: log, onRecorded: audit.sync });
  const responder = readerResponder(config, log);
  const stop = interruptible(io);
  try {
    return await runReader({
      responder,
      config,
      models,
      history,
      audit,
      independent,
      matcher,
      watch,
      onWorking: (jobs) => void (working = jobs),
      client,
      documents: checkDocuments,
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

/** How long the card is left free between two batches of `constancia`, for the reader that really works on this PC. */
const REST_MS = 45_000;
/** Reads the invented papers several times with the pipeline of `run` and says what is not constant (consistency.ts). */
export async function consistencyCommand(
  configPath: string,
  dir: string,
  flags: { out: string; repeats: number; only: string[] | null; lines: boolean; minutes: number; answers: string | null },
  io: Io = consoleIo,
) {
  const config = loadConfig(configPath);
  if (config.egress.mode !== "local") {
    io.err("«constancia» solo mide en local: pon egress.mode «local» en una copia de la configuración.");
    return 2;
  }
  const corpus = await loadFixtures(dir).catch(() => (io.err("Generando los documentos inventados…"), generateHardFixtures({ outDir: dir, more: variedPapers() })));
  const entries = corpus.entries.filter((e) => !flags.only || flags.only.some((id) => e.id === id || e.id.startsWith(id + ".") || (id.endsWith("*") && e.id.startsWith(id.slice(0, -1)))));
  const clock = loadClock(readerLogger(config.dataDir, () => undefined));
  const { runtimeFor, independent } = makeEngines(config, clock.log);
  const matcher = makeMatcher(config, clock.log);
  const models = withMatcher(createModelSwitch({ config, log: clock.log, makeRuntime: runtimeFor, makeLlm: readerLlm, second: secondSettings(config) }), matcher);
  const pipelines = createPipelines({ egress: createEgressBoundary(config.egress), log: clock.log, independent, matcher });
  const stop = interruptible(io);
  stop.signal.addEventListener("abort", () => void models.stop().finally(() => process.exit(130)), { once: true });
  try {
    const report = await measureConsistency(
      { entries, dir, repeats: flags.repeats, lines: flags.lines, batchMs: flags.minutes * 60_000, restMs: REST_MS, before: await loadReport(flags.out) },
      {
        models,
        pipelines,
        clock,
        readBytes: (path) => fsp.readFile(path),
        async mayStart() {
          // Ours are gone by now: whatever is left belongs to someone else, who goes first.
          for (let told = false; (await llamaServers()).length; told = true) {
            if (!told) io.err("Hay otro motor local en marcha: se espera a que termine.");
            await new Promise((done) => setTimeout(done, 15_000));
          }
        },
        save: (report) => saveReport(flags.out, report),
        say: (line) => io.err(line),
        ...(flags.answers
          ? { keep: (id, repeat, call, answer) => appendFileSync(flags.answers!, JSON.stringify({ id, repeat, by: call.by, asked: call.asked, answer }) + "\n") }
          : {}),
      },
    );
    io.out(formatConsistency(report, corpus.entries));
    return 0;
  } finally {
    stop.dispose();
  }
}

/** Spanish line about the configured responder, for check-config. Never content. */
export function responderLine(config: Pick<ReaderConfig, "egress">, find = resolveCodexCommand) {
  const responder = config.egress.responder;
  if (responder.kind === "none") return "Respondedor: ninguno integrado (las consultas se contestan fuera del lector).";
  const found = find(responder);
  return (
    "Respondedor: Codex integrado (el texto de líneas y documentos, sin nombres, direcciones ni cuentas, va a OpenAI con la cuenta de ChatGPT del dueño)" +
    (config.egress.mode === "local" ? "; no hace nada mientras el modo sea local." : ".") +
    (found ? "" : " Aviso: no se encuentra el programa Codex.")
  );
}

/**
 * The Codex responder on its own, for diagnosis: answers what waits in outbox/ once (or every 5 s), then lets the
 * boundary collect. Uses the configured responder, or its defaults when the configuration has none. Refuses while a
 * `run` holds the reader's lock (and holds it itself), so a query is never sent to Codex twice.
 */
export async function respondCommand(
  configPath: string,
  once: boolean,
  io: Io = consoleIo,
  make: typeof createCodexResponder = createCodexResponder,
) {
  const config = loadConfig(configPath);
  if (config.egress.mode !== "hybrid") {
    io.err("La configuración está en modo local: no hay consultas que contestar y nada sale de este equipo.");
    return 1;
  }
  // El candado del lector: con «run» en marcha los dos mandarían la misma consulta a Codex.
  let release: () => Promise<void>;
  try {
    release = await acquireLock(config.dataDir);
  } catch (error) {
    if (!(error instanceof AlreadyRunningError)) throw error;
    io.err(`Hay un lector en marcha (proceso ${error.pid}) que ya contesta las consultas. Detenlo con «stop» para usar «respond».`);
    return 1;
  }
  try {
    await requestStop(config.dataDir, false).catch(() => undefined);
    return await respondLocked(config, once, io, make);
  } finally {
    await release();
  }
}

async function respondLocked(config: ReaderConfig, once: boolean, io: Io, make: typeof createCodexResponder) {
  const settings: CodexConfig =
    config.egress.responder.kind === "codex"
      ? config.egress.responder
      : { kind: "codex", timeoutMs: 90_000, maxAttempts: 3 };
  if (config.egress.responder.kind !== "codex")
    io.err("Aviso: egress.responder no es «codex» en la configuración; se usan sus valores por defecto solo para esta prueba.");
  io.err("Respondedor Codex: cada consulta limpia de outbox/ va a OpenAI con la cuenta de ChatGPT de este equipo.");
  const log = readerLogger(config.dataDir);
  const responder = make({
    exchangeDir: config.egress.exchangeDir,
    stateDir: config.egress.stateDir,
    config: settings,
    maxAnswerBytes: config.egress.maxAnswerBytes,
    logger: log,
    isPaused: () => isPausedSync(config.dataDir),
  });
  const egress = createEgressBoundary(config.egress, { logger: log });
  const roundOnce = async () => {
    const done = await responder.respond();
    const collected = await egress.collect().catch(() => null);
    if (done.answered || done.failed)
      io.err(`Codex: ${done.answered} respuesta(s) escritas, ${done.failed} fallo(s).`);
    const problem = responder.problem();
    if (problem) io.err(`Último fallo: ${RESPONDER_PROBLEM_ES[problem]}.`);
    if (collected && (collected.accepted || collected.rejected.length))
      io.err(`Recogida: ${collected.accepted} aceptada(s), ${collected.rejected.length} rechazada(s)${collected.rejected.length ? " (" + collected.rejected.join(", ") + ")" : ""}.`);
    return problem;
  };
  if (once) {
    const problem = await roundOnce();
    return problem ? 1 : 0;
  }
  const stop = interruptible(io);
  stop.signal.addEventListener("abort", () => responder.stop(), { once: true });
  try {
    while (!stop.signal.aborted && !isStopRequestedSync(config.dataDir)) {
      await roundOnce().catch(() => undefined);
      await new Promise<void>((done) => {
        const timer = setTimeout(done, 5_000);
        stop.signal.addEventListener("abort", () => (clearTimeout(timer), done()), { once: true });
      });
    }
    return 0;
  } finally {
    responder.stop();
    stop.dispose();
  }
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

const CPU_REQUEST_SECONDS = 900;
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
  const allowCpu = options.allowCpu ?? false;
  const runtime = makeRuntime(config, log, { allowCpu, probe: false });
  // Without the card a page can take minutes and be going well.
  const role = allowCpu ? { ...config.roles.reader, requestTimeoutSeconds: Math.max(CPU_REQUEST_SECONDS, config.roles.reader.requestTimeoutSeconds ?? 0) } : config.roles.reader;
  io.err("Preparando el modelo local. Puede tardar varios minutos.");
  await waitForEngine(runtime, io);
  try {
    const path = await readToDraft({
      kind,
      file,
      llm: readerLlm(role, runtime),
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
  if (error instanceof SandboxError) return DOCUMENTS_ES[documentsReason(error.code)] + ".";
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
  let answers: string | null = null;
  const numbers: Record<string, number> = { "--repeticiones": 3, "--minutos": 7 };
  const values: Record<string, string | null> = { "--desde": null, "--hasta": null, "--csv": null, "--json": null };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === "--salida") {
      out = argv[++i] ?? null;
    } else if (argv[i] === "--solo") {
      solo = argv[++i] ?? null;
    } else if (argv[i] === "--respuestas") {
      answers = argv[++i] ?? null;
    } else if (argv[i] in numbers) {
      numbers[argv[i]] = Number(argv[++i]);
    } else if (argv[i] in values) {
      // Without its value it would silently list everything.
      const next = argv[i + 1];
      if (next === undefined || next.startsWith("--")) flags.add("--sin-valor");
      else values[argv[i++]] = next;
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
      case "audit":
        if (a && only(Object.keys(values), 2))
          return await auditCommand(loadConfig(a), { from: values["--desde"], to: values["--hasta"], csv: values["--csv"], json: values["--json"] }, io);
        break;
      case "audit-check":
        if (a && only([], 2)) return await auditCheckCommand(loadConfig(a), io);
        break;
      case "approve":
      case "reject": {
        if (!a || !b || !only([], 3)) break;
        const config = loadConfig(a);
        return await decideCommand(config, createEgressBoundary(config.egress), b, command === "approve", io);
      }
      case "respond":
        if (a && only(["--una-vez"], 2)) return await respondCommand(a, flags.has("--una-vez"), io);
        break;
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
          io.err(responderLine(config));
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
      case "constancia":
        if (a && b && out && only(["--salida", "--solo", "--categorias", "--repeticiones", "--minutos", "--respuestas"], 3) && Object.values(numbers).every((n) => n >= 1 && n <= 60))
          return await consistencyCommand(a, b, {
            out,
            repeats: Math.floor(numbers["--repeticiones"]),
            only: solo ? solo.split(",").filter(Boolean) : null,
            lines: flags.has("--categorias"),
            minutes: numbers["--minutos"],
            answers,
          }, io);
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
