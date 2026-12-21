import type { EgressConfig } from "./egress/config.ts";
import type {
  WorkerJobKind,
  LineProposalInput,
  LineProposalOutput,
  InvoiceReading,
  StatementReadingOutput,
} from "./contract.ts";
export interface PdfPage {
  /** From 1. */
  page: number;
  /** Text in reading order with its columns kept, or null when the page has no usable text layer. */
  text: string | null;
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
export interface RoleConfig {
  baseUrl: string;
  model: string;
  images: boolean;
  /** Merged into every request body. */
  extraBody: Record<string, unknown>;
  /** Merged instead of extraBody when a call asks for thinking "low". */
  thinkingLowBody: Record<string, unknown>;
  /** Longest one request may take before the engine counts as not answering. Default 600. */
  requestTimeoutSeconds?: number;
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
  invoice_read(file: JobFile, deps: PipelineDeps): Promise<InvoiceReading>;
  statement_read(
    file: JobFile,
    deps: PipelineDeps,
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
/** RuntimeConfig plus the settings the managed LM Studio runtime needs. */
export interface ManagedRuntimeConfig extends RuntimeConfig {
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
  /** Required when `manage` is true. */
  lmstudio?: LmStudioModelConfig;
}
export interface ReaderConfig extends WorkerConfig {
  runtime: ManagedRuntimeConfig;
  /** What may leave this PC; local only unless the file says "hybrid". */
  egress: EgressConfig;
}
