import { isDeterministicTestEnvironment } from "../auth/runtime-mode";
import type { WorkerQueue } from "../worker/queue";
import { FakeStatementAi } from "./fake-statement-ai";
import { StatementAiConfigurationError, type StatementAi } from "./statement-ai-contract";
import { createVertexStatementAi } from "./vertex-statement-ai";
import { WorkerStatementAi } from "./worker-statement-ai";

/**
 * STATEMENT_READER picks the AI: unset means off (the app works without it), "fake" only in test runtimes,
 * "vertex" is Claude Opus 5.5 on Vertex AI in the EU (D8), "worker" the local reader through `queue` (LH-082).
 * Anything else is refused.
 */
export function createStatementAi(env: NodeJS.ProcessEnv = process.env, queue?: WorkerQueue): StatementAi | null {
  const reader = env.STATEMENT_READER?.trim() ?? "";
  if (reader === "") return null;
  if (reader === "fake" && isDeterministicTestEnvironment(env)) return new FakeStatementAi();
  if (reader === "vertex") return createVertexStatementAi(env);
  if (reader === "worker") {
    if (!queue) throw new StatementAiConfigurationError();
    return new WorkerStatementAi(
      queue,
      async (businessId) => {
        // Loaded here: the profile modules need the persistence context, which builds this queue.
        const [{ businessReaderPrivacy }, { getPersistenceContext }] = await Promise.all([import("../worker/privacy"), import("../persistence/repository-factory")]);
        return businessReaderPrivacy(businessId, getPersistenceContext().profileRepository, env);
      },
      async (businessId) => {
        const [{ businessPrivateNames }, { getPersistenceContext }] = await Promise.all([import("../worker/private-names"), import("../persistence/repository-factory")]);
        const { tenancyRepository, purchasesRepository } = getPersistenceContext();
        return businessPrivateNames(businessId, {
          findBusiness: (id) => tenancyRepository.findBusiness(id),
          listMemberships: (id) => tenancyRepository.listMemberships(id),
          findUserById: tenancyRepository.findUserById ? (id) => tenancyRepository.findUserById!(id) : undefined,
          listContacts: (id) => purchasesRepository.listContacts(id),
        });
      },
    );
  }
  throw new StatementAiConfigurationError();
}
