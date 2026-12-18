import { createStatementAi } from "../ai/statement-ai";
import type { ReviewDependencies } from "./review";
import { bankDependencies } from "./route-support";

/** The bank repositories plus the statement AI from STATEMENT_READER; unset keeps it off. */
export function reviewDependencies(): ReviewDependencies {
  return { ...bankDependencies(), ai: createStatementAi() };
}
