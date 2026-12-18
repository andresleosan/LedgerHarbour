import { isDeterministicTestEnvironment } from "../auth/runtime-mode";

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
}

/** The swappable AI behind statement review (LH-081) and, later, statement reading (LH-080). */
export interface StatementAi {
  proposeForLine(request: LineProposalRequest): Promise<LineProposal>;
}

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

/** Whether STATEMENT_READER names a usable AI, without loading any AI client (the list route only needs to know). */
export function statementAiConfigured(env: NodeJS.ProcessEnv = process.env): boolean {
  const reader = env.STATEMENT_READER?.trim() ?? "";
  return reader === "vertex" || (reader === "fake" && isDeterministicTestEnvironment(env));
}
