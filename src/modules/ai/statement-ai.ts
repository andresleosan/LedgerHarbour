import { isDeterministicTestEnvironment } from "../auth/runtime-mode";
import { FakeStatementAi } from "./fake-statement-ai";
import { StatementAiConfigurationError, type StatementAi } from "./statement-ai-contract";
import { createVertexStatementAi } from "./vertex-statement-ai";

/**
 * STATEMENT_READER picks the AI: unset means off (the app works without it), "fake" only in test runtimes,
 * "vertex" is Claude Opus 5.5 on Vertex AI in the EU (D8). Anything else is refused.
 */
export function createStatementAi(env: NodeJS.ProcessEnv = process.env): StatementAi | null {
  const reader = env.STATEMENT_READER?.trim() ?? "";
  if (reader === "") return null;
  if (reader === "fake" && isDeterministicTestEnvironment(env)) return new FakeStatementAi();
  if (reader === "vertex") return createVertexStatementAi(env);
  throw new StatementAiConfigurationError();
}
