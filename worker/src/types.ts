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
    | "version",
    string | number
  >
>;
