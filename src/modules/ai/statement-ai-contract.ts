import { isDeterministicTestEnvironment } from "../auth/runtime-mode";
import type { ProposalSource, StatementWarning } from "../worker/contract";

/** What a statement line can be filed as. The AI only ever picks one of the options the server built for that line. */
export type LineOptionKind = "category" | "invoice" | "owner_in" | "owner_out" | "loan" | "transfer";

export interface LineOption {
  /** Opaque id that only the server can map back to its target, such as "c3" or "owner". */
  id: string;
  kind: LineOptionKind;
  /** What the AI reads: a category, account or loan name. Never anything else from the books. */
  label: string;
}

export interface LineProposalRequest {
  /** The one line being reviewed; amountPence is negative for money out. */
  line: { date: string; description: string; amountPence: number };
  /** What the owner wrote the line is, in their own words. */
  ownerText: string;
  options: readonly LineOption[];
  locale: "en" | "es";
}

export interface LineProposal {
  optionId: string;
  /** One sentence for the owner. */
  reason: string;
  /** For a category, the part of the description a rule should look for; "" otherwise. Checked by the server. */
  ruleText: string;
  /** LH-082: who gave the answer (the local reader's table, its model or an outside model); absent from the other AIs. */
  source?: ProposalSource;
  /** LH-082: the local reader asked an outside model and its answer is still to come. */
  externalPending?: boolean;
}

/** LH-082: which business a line belongs to, for an AI that queues the question for that business. */
export interface LineProposalScope {
  businessId: string;
}

/** LH-080: one transaction as printed. Amounts are plain decimals with a dot: "-12.40" for money out, "1250.00" in. */
export interface ReadingLine {
  /** YYYY-MM-DD. */
  date: string;
  description: string;
  amount: string;
  /** The running balance printed on the line; "" when there is none. */
  balance: string;
}

export interface ReadingPage {
  /** As printed, from 1. */
  page: number;
  /** Brought forward and carried forward on that page; "" when the page prints none. */
  openingBalance: string;
  closingBalance: string;
  lines: ReadingLine[];
}

/** What the reader copies from a statement PDF, and nothing else: it adds nothing up, the app checks D9 itself. */
export interface StatementReading {
  bankName: string;
  /** The account number or IBAN as printed, without spaces; "" when there is none. */
  accountNumber: string;
  /** YYYY-MM-DD, or "" when not printed. */
  periodStart: string;
  periodEnd: string;
  /** The statement's own opening and closing (a summary apart from the pages); "" when there is none. */
  openingBalance: string;
  closingBalance: string;
  pages: ReadingPage[];
  /**
   * LH-082: what the local reader found doubtful, by page and line (`line` counts from 0 within the page; null is the page
   * as a whole). A warning marks the line for the owner to check; it never fails the reading. Absent from the other AIs.
   */
  warnings?: StatementWarning[];
  /** LH-082: the local reader's two proofs of its values, kept as it sent them (worker/contract.ts). Absent from the other AIs. */
  textEvidence?: boolean;
  independentReading?: boolean;
}

export interface StatementReadRequest {
  pdf: Uint8Array;
}

/** The design caps a statement at 20 pages: a longer PDF is refused before any read, and a longer answer is refused, not trimmed. */
export const MAX_READ_PAGES = 20;

/** The swappable AI behind statement review (LH-081) and statement reading (LH-080). */
export interface StatementAi {
  proposeForLine(request: LineProposalRequest, scope?: LineProposalScope): Promise<LineProposal>;
  readStatement(request: StatementReadRequest): Promise<StatementReading>;
}

/** LH-082: the reason when a line has more options than the reader takes: nothing is asked, and the owner is told so. */
export const TOO_MANY_OPTIONS = "too_many_options";

/** The AI declined, was cut off, failed or answered outside the list: nothing is proposed. */
export class StatementAiUnavailableError extends Error {
  readonly name = "StatementAiUnavailableError";

  constructor(readonly reason: string) {
    super("The statement AI gave no usable answer.");
  }
}

export class StatementAiConfigurationError extends Error {
  readonly name = "StatementAiConfigurationError";

  constructor() {
    super("Statement AI configuration is invalid.");
  }
}

export type StatementReaderMode = "off" | "fake" | "vertex" | "worker";

/**
 * STATEMENT_READER as a mode: unset is "off", "fake" only in test runtimes, "vertex" the EU Vertex reader and "worker" the
 * local reader through the job queue (LH-082). Anything else is null: a misconfiguration.
 */
export function statementReaderMode(env: NodeJS.ProcessEnv = process.env): StatementReaderMode | null {
  const reader = env.STATEMENT_READER?.trim() ?? "";
  if (reader === "") return "off";
  if (reader === "fake") return isDeterministicTestEnvironment(env) ? "fake" : null;
  return reader === "vertex" || reader === "worker" ? reader : null;
}

/** Whether STATEMENT_READER names a usable AI, without loading any AI client (the list route only needs to know). */
export function statementAiConfigured(env: NodeJS.ProcessEnv = process.env): boolean {
  const mode = statementReaderMode(env);
  return mode !== null && mode !== "off";
}
