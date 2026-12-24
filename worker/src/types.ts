import type { JobAudit, ReaderPair } from "./double/types.ts";
import type { EgressConfig } from "./egress/config.ts";
import type {
  WorkerJobKind,
  DocumentInput,
  LineProposalInput,
  LineProposalOutput,
  InvoiceReading,
  StatementReadingOutput,
} from "./contract.ts";
/** A run of text on one row; x and right are PDF units from the left edge. */
export interface TextCell {
  x: number;
  right: number;
  text: string;
}
/** One printed row, top to bottom; cells left to right. */
export interface TextRow {
  y: number;
  cells: TextCell[];
}
export interface PdfPage {
  /** From 1. */
  page: number;
  /** Text in reading order with its columns kept, or null when the page has no usable text layer. */
  text: string | null;
  /** The same text with each cell's horizontal position; null or absent without a usable text layer. */
  rows?: TextRow[] | null;
  /** The page as a PNG whose long edge is 2000 px. */
  render(): Promise<Uint8Array>;
}
export class UnreadableDocumentError extends Error {
  readonly name = "UnreadableDocumentError";
}
export type LlmFailure =
  "refused" | "cut_off" | "invalid_answer" | "model_unavailable";
export class LlmError extends Error {
  constructor(readonly reason: LlmFailure) {
    super(reason);
  }
}
export interface LlmRequest<T> {
  system: string;
  user: string;
  images?: Uint8Array[];
  /** JSON Schema the answer must follow. */
  schema: Record<string, unknown>;
  parse: { parse(value: unknown): T };
  maxTokens: number;
  thinking?: "off" | "low";
  signal?: AbortSignal;
}
export interface LlmClient {
  readonly supportsImages: boolean;
  completeJson<T>(request: LlmRequest<T>): Promise<T>;
}
export interface JobContext {
  signal: AbortSignal;
  progress(page: number, pages: number): void;
  /** Lets waiting interactive jobs run; resolves when none is left. */
  betweenSteps(): Promise<void>;
}
export interface PipelineDeps {
  llm: LlmClient;
  ctx: JobContext;
  /** invoice_read only, when a second local model is set up: `llm` is then the first one, and may not be loaded. */
  readers?: ReaderPair | null;
  /** Writes down what is done with the document, for an audit. Never its content. */
  audit?: JobAudit | null;
}
export interface ModelRuntime {
  ensureReady(): Promise<void>;
  stop(): Promise<void>;
  state(): "stopped" | "starting" | "ready";
}
export interface Logger {
  info(event: string, fields?: LogFields): void;
  warn(event: string, fields?: LogFields): void;
}
/** Prompts the reader writes itself instead of the model's own chat template (model/prompt-format.ts). */
export type PromptFormat = "muse" | "gemma";
export interface RoleConfig {
  baseUrl: string;
  model: string;
  images: boolean;
  /** Merged into every request body. */
  extraBody: Record<string, unknown>;
  /** Merged instead of extraBody when a call asks for thinking "low". */
  thinkingLowBody: Record<string, unknown>;
  /** Longest one request may take before the engine counts as not answering. 180 unless the file says. */
  requestTimeoutSeconds?: number;
  /** Set by the program, never by the file: only the managed llama-server takes these prompts. */
  promptFormat?: PromptFormat;
}
export interface RuntimeConfig {
  manage: boolean;
  command: string;
  args: string[];
  healthUrl: string;
  minFreeVramMb: number;
  minTokensPerSecond: number;
  startTimeoutSeconds: number;
}
export interface WorkerConfig {
  serverUrl: string;
  workerId: string;
  tokenFile: string;
  dataDir: string;
  kinds: WorkerJobKind[];
  roles: { reader: RoleConfig };
  runtime: RuntimeConfig;
}
export type JobFile = {
  bytes: Uint8Array;
  mimeType: "application/pdf" | "image/jpeg";
};
export interface Pipelines {
  line_proposal(
    input: LineProposalInput,
    deps: PipelineDeps,
  ): Promise<LineProposalOutput>;
  /** `input` says how private the document is; without it (or its privacy) it is read in local mode. */
  invoice_read(file: JobFile, deps: PipelineDeps, input?: DocumentInput): Promise<InvoiceReading>;
  statement_read(
    file: JobFile,
    deps: PipelineDeps,
    input?: DocumentInput,
  ): Promise<StatementReadingOutput>;
}
/** The only fields a log line may carry. */
export type LogFields = Partial<
  Record<
    | "jobId"
    | "kind"
    | "attempt"
    | "page"
    | "pages"
    | "ms"
    | "status"
    | "failure"
    | "tokensPerSecond"
    | "freeVramMb"
    | "usedVramMb"
    | "gpuLayers"
    | "version",
    string | number
  >
>;
/** LM Studio model this reader loads under its own random identifier. */
export interface LmStudioModelConfig {
  modelKey: string;
  publisher: string;
  /** Quantization name LM Studio reports, e.g. "IQ3_S". */
  quantization: string;
  contextLength: number;
  /** LM Studio unloads the instance after this idle time. */
  ttlSeconds: number;
}
/**
 * llama-server started and stopped by the reader itself. Paths may start with
 * "~/" (this user's folder). The model is a mixture of experts: attention and
 * shared weights always go to the card (`-ngl all`); how many layers also keep
 * their experts on the card is chosen from the free memory measured before
 * starting, and the rest of the experts stay in RAM (`--n-cpu-moe`).
 */
export interface LlamaServerConfig {
  /** llama-server.exe. */
  executable: string;
  /** Folders put first on the server's PATH (its CUDA libraries). */
  libraryDirs: string[];
  /** First GGUF part of the model. */
  model: string;
  /** Vision projector; passed only when the role reads images. */
  mmproj?: string;
  contextLength: number;
  /** Layers whose experts can live on the card (the model's block count). */
  expertLayers: number;
  /** Measured card memory with every expert in RAM (weights, context, projector, buffers). */
  vramBaseMb: number;
  /** Measured card memory each layer of experts adds. */
  vramPerLayerMb: number;
  /** Card memory always left free for other programs and the engine's own growth. */
  vramMarginMb: number;
  /** Not a mixture of experts: `expertLayers` counts whole layers, and those that do not fit run on the CPU. */
  wholeLayers?: boolean;
  /** Never on the card. */
  cpuOnly?: boolean;
}
/** RuntimeConfig plus the settings the managed runtimes need. */
export interface ManagedRuntimeConfig extends RuntimeConfig {
  /** Which engine `manage` drives. Absent means "lmstudio". */
  engine?: "lmstudio" | "llama-server";
  /** Required when `engine` is "llama-server". */
  llamaServer?: LlamaServerConfig;
  /** Free VRAM from which the model is loaded with `gpuOffload.full`; below it and at or over `minFreeVramMb`, with `gpuOffload.partial`. Defaults to `minFreeVramMb`. */
  fullGpuFreeVramMb?: number;
  /** CPU only when this is true. Otherwise a busy card means waiting. */
  allowCpu: boolean;
  /**
   * Ratio passed to `lms load --gpu`. LM Studio 0.4 with its llama.cpp engine
   * 2.89 ignores it (the engine fits the model to the free memory itself), so
   * where the model runs is measured after loading, never taken from here.
   */
  gpuOffload: { partial: number; full: number };
  /** Required when `manage` is true and the engine is LM Studio. */
  lmstudio?: LmStudioModelConfig;
}
/**
 * A second, different model (PaddleOCR-VL) that copies the text of photos and
 * scans, so the values the main model read can be looked for in it. It runs in
 * its own llama-server beside the main one, always whole on the card.
 */
export interface IndependentReaderConfig {
  /** GGUF of the model and of its vision projector. Paths may start with "~/". */
  model: string;
  mmproj: string;
  /** The main engine's program and libraries unless given. */
  executable?: string;
  libraryDirs?: string[];
  contextLength: number;
  /** Card memory it takes (measured), kept free when the main model is placed. */
  vramMb: number;
  /** Card memory that must still be free once it is loaded. */
  vramMarginMb: number;
}
/**
 * A second main reader (Muse Glimmer 1.5) that reads every invoice again, on its own. It does not fit on the card
 * beside the first one: each leaves before the other is loaded.
 */
export interface SecondReaderConfig {
  /** GGUF of the model and of its vision projector. Paths may start with "~/". */
  model: string;
  mmproj: string;
  /** The main engine's program and libraries unless given. */
  executable?: string;
  libraryDirs?: string[];
  contextLength: number;
  /** Card memory it takes whole (measured). */
  vramMb: number;
  /** Card memory that must still be free once it is loaded. */
  vramMarginMb: number;
  /** Its layers and what each takes: with both, a busy card gets part of the model instead of none. */
  layers?: number;
  vramPerLayerMb?: number;
}
/** A small Gemma 4 that pairs the two readings of an invoice. It only sees texts, never the paper. */
export interface MatcherConfig {
  model: string;
  executable?: string;
  libraryDirs?: string[];
  contextLength: number;
  /** "gpu": on the card when it fits, on the CPU when it does not. */
  device: "cpu" | "gpu";
}
export interface ReaderConfig extends WorkerConfig {
  runtime: ManagedRuntimeConfig;
  /** Absent: nothing confirms a photo and it always waits for a person. */
  independentReader?: IndependentReaderConfig;
  /** Absent: one model reads each invoice. */
  secondReader?: SecondReaderConfig;
  /** Absent: only code pairs the two readings. */
  matcher?: MatcherConfig;
  /** What may leave this PC; local only unless the file says "hybrid". */
  egress: EgressConfig;
}
