import { statementAiConfigured, statementReaderMode } from "../ai/statement-ai-contract";
import { getPersistenceContext } from "../persistence/repository-factory";
import type { AutoClassifyDependencies } from "./auto-classify";
import { bankDependencies } from "./route-support";

/**
 * The bank repositories for the «Por revisar» routes. Only the proposal route loads the AI client (see its route): the list,
 * apply and undo routes do not need it, and keeping it out spares them the Vertex libraries.
 */
export function reviewDependencies(): AutoClassifyDependencies {
  // LH-082: with the local reader, the list says which lines it is still classifying by itself.
  const persistence = getPersistenceContext();
  const workerQueue = statementReaderMode() === "worker" ? persistence.workerQueue : null;
  return { ...bankDependencies(), aiEnabled: statementAiConfigured(), workerQueue, readerSettings: persistence.profileRepository };
}
