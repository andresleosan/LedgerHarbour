// Shapes shared by the job history, the model choice and the local page.
import type { AuditView } from "../audit/view.ts";
import type { WorkerFailure, WorkerJobKind } from "../contract.ts";
import type { ModelNotice } from "../model/fingerprints.ts";
import type { RuntimeFailure } from "../model/runtime.ts";

// ---------------------------------------------------------------- history

export type HistoryResult =
  | "ok"
  /** The reader delivered a failure; `failure` says which. */
  | "failed"
  /** The app gave the job to someone else or refused the answer: nothing was kept there. */
  | "not_delivered";

/** What the list shows. Amounts and dates are the document's own text, never recomputed. */
export interface HistorySummary {
  /** The document in a few words: supplier and number, bank and period, or the line's description. */
  title: string;
  /** Total of the invoice, closing balance or amount of the line; null when unknown. */
  amount: string | null;
  /** Lines read (invoice or statement); null for a proposal. */
  rows: number | null;
  /** Pages of a statement; null when the reader does not know. */
  pages: number | null;
  warnings: number;
}
export interface HistoryEntry {
  /** Random id of this record; one job can have several, one per attempt. */
  id: string;
  jobId: string;
  kind: WorkerJobKind;
  attempt: number;
  startedAt: string;
  finishedAt: string;
  ms: number;
  result: HistoryResult;
  failure: WorkerFailure | null;
  /** Name of the model that did the job. */
  model: string;
  /** Null for a failure, or for a job known only from registro.log. */
  summary: HistorySummary | null;
  /** This attempt went wrong and another one of the same job went well. Worked out when asked, never stored. */
  solved?: true;
}
export interface HistoryDetail extends HistoryEntry {
  /** The answer as the contract defines it for `kind`, with any optional field the app did not ask for; null for a failure. */
  output: unknown;
  /** For a proposal, the line and its options as received; null otherwise. */
  input: unknown;
}
export interface HistoryQuery {
  kind?: WorkerJobKind;
  /** `problems`: failed or not delivered, and no other attempt went well. */
  result?: HistoryResult | "problems";
  /** Matches title, amount and model, ignoring case and accents. */
  text?: string;
  /** Records older than this id (exclusive). */
  before?: string;
  /** 1 to 200; default 50. */
  limit?: number;
}
export interface HistoryPage {
  entries: HistoryEntry[];
  /** Pass as `before` for the next page; null at the end. */
  next: string | null;
  /** Records that match, whatever the page. */
  total: number;
  /** Jobs that ended today, whatever the query; several attempts of a job count once. */
  today: { total: number; problems: number };
}
export interface HistoryStore {
  add(record: Omit<HistoryDetail, "id" | "summary" | "solved">): Promise<void>;
  list(query: HistoryQuery): Promise<HistoryPage>;
  get(id: string): Promise<HistoryDetail | null>;
  remove(id: string): Promise<boolean>;
  clear(): Promise<number>;
  /** Drops records older than the retention. */
  purge(): Promise<number>;
}

// ----------------------------------------------------------------- models

export interface ModelInfo {
  /** Stable across restarts; never a path. */
  id: string;
  name: string;
  /** Folder it was found in, for the person: "LedgerHarbour-Models" or "LM Studio". */
  source: string;
  sizeMb: number;
  /** Has its vision projector, so it can read photos and scanned pages. */
  images: boolean;
  /** The one in config.json: what every kind of job uses until something else is chosen. */
  isDefault: boolean;
  test: ModelTest;
}
export type ModelTest =
  | { state: "none" }
  | { state: "queued" | "running" }
  | { state: "ok"; at: string; tokensPerSecond: number | null }
  | { state: "failed"; at: string; reason: RuntimeFailure };
export interface KindChoice {
  kind: WorkerJobKind;
  /** Model in use for this kind. */
  modelId: string;
  /** Chosen, and waiting for its test to pass before it is used; null otherwise. */
  pendingModelId: string | null;
}
export interface ModelsView {
  models: ModelInfo[];
  choices: KindChoice[];
  /** Model on the card right now, or null. */
  loadedId: string | null;
}
export type ChooseError = "unknown_model" | "needs_images" | "not_managed";
export interface ModelChooser {
  view(): Promise<ModelsView>;
  /**
   * Chooses the model of a kind of job. A model whose test has not passed is
   * tested first, between jobs; the previous one stays in use until it passes.
   */
  choose(kind: WorkerJobKind, modelId: string): Promise<ChooseError | null>;
  /** Looks at the folders again. */
  rescan(): Promise<void>;
}

// ------------------------------------------------------------------- page

export interface PanelStatus {
  paused: boolean;
  engine: { state: "stopped" | "starting" | "ready"; reason: string | null };
  /** `failure`: "network", "contract" or an HTTP status. */
  app: { lastContactAt: string | null; ok: boolean | null; failure?: string | null };
  /** `since`: when its reading began. */
  jobs: { kind: WorkerJobKind; page: number | null; pages: number | null; since?: string }[];
  /** Models whose files are missing or are not the ones that were in use. */
  models?: ModelNotice[];
  /** Entries of the audit history that could not be written and wait in memory. */
  auditWaiting?: number;
}
export interface PanelBackend {
  status(): PanelStatus;
  /** The same switch as the tray and the `pause` and `resume` commands. */
  pause(paused: boolean): Promise<void>;
  history: Pick<HistoryStore, "list" | "get" | "remove" | "clear">;
  models: ModelChooser;
  /** The audit history, only to look at it and export it; null when this reader keeps none. */
  audit?: AuditView | null;
}
