import { statementAiConfigured } from "../ai/statement-ai-contract";
import type { ReviewDependencies } from "./review";
import { bankDependencies } from "./route-support";

/**
 * The bank repositories for the «Por revisar» routes. Only the proposal route loads the AI client (see its route): the list,
 * apply and undo routes do not need it, and keeping it out spares them the Vertex libraries.
 */
export function reviewDependencies(): ReviewDependencies {
  return { ...bankDependencies(), aiEnabled: statementAiConfigured() };
}
