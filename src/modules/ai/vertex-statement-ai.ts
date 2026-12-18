import type Anthropic from "@anthropic-ai/sdk";
import { AnthropicVertex } from "@anthropic-ai/vertex-sdk";
import { GoogleAuth } from "google-auth-library";
import { z } from "zod";

import { StatementAiConfigurationError, StatementAiUnavailableError, type LineProposal, type LineProposalRequest, type StatementAi } from "./statement-ai-contract";

/** D8: Claude Opus 5.5 on Vertex AI, Google-managed, in the EU multi-region only. */
export const VERTEX_MODEL = "claude-opus-5-5";
export const VERTEX_EU_BASE_URL = "https://aiplatform.eu.rep.googleapis.com/v1";

const PROJECT_ID_PATTERN = /^[a-z][a-z0-9-]{4,28}[a-z0-9]$/;
// Thinking is always on with this model and counts towards the limit; a cut-off answer is refused, not used.
const MAX_TOKENS = 4096;

const SYSTEM = [
  "You help the owner of a small business in Jersey file one line of their bank statement.",
  "You get the line (date, the bank's description, the amount in pounds; negative is money out), what the owner says it is, and a closed list of options.",
  "Choose the one option that fits best, by its id. Never answer with anything outside the list.",
  "reason: one short sentence for the owner saying what the line is and why that option fits.",
  "ruleText: only when the chosen option is a category, copy from the bank's description, exactly as printed, the shortest part that will recognise the same payee on future lines (leave out card numbers, dates, references and amounts). Otherwise an empty string.",
].join("\n");

const answerSchema = z.object({ optionId: z.string(), reason: z.string().trim().min(1).max(300), ruleText: z.string().max(200) }).strict();

export interface VertexMessages {
  create(body: Anthropic.MessageCreateParamsNonStreaming): Promise<Anthropic.Message>;
}

/** The whole request, so a test can pin exactly what leaves the server: the line, the owner's words and the option names. */
export function buildProposalRequest(request: LineProposalRequest): Anthropic.MessageCreateParamsNonStreaming {
  const content = [
    `Line: ${request.line.date} | ${JSON.stringify(request.line.description)} | ${(request.line.amountPence / 100).toFixed(2)} GBP`,
    `Owner says: ${JSON.stringify(request.ownerText)}`,
    "Options:",
    ...request.options.map((option) => `${option.id} | ${option.kind} | ${option.label}`),
  ].join("\n");
  return {
    model: VERTEX_MODEL,
    max_tokens: MAX_TOKENS,
    system: `${SYSTEM}\nWrite reason in ${request.locale === "es" ? "Spanish" : "English"}.`,
    messages: [{ role: "user", content }],
    output_config: {
      effort: "low",
      format: {
        type: "json_schema",
        schema: {
          type: "object",
          properties: { optionId: { type: "string", enum: request.options.map((option) => option.id) }, reason: { type: "string" }, ruleText: { type: "string" } },
          required: ["optionId", "reason", "ruleText"],
          additionalProperties: false,
        },
      },
    },
  };
}

export class VertexStatementAi implements StatementAi {
  constructor(private readonly messages: VertexMessages) {}

  async proposeForLine(request: LineProposalRequest): Promise<LineProposal> {
    let message: Anthropic.Message;
    try {
      message = await this.messages.create(buildProposalRequest(request));
    } catch (error) {
      // The HTTP status says whether it was the setup (401, 403, 404) or Vertex itself; nothing of the request is kept.
      const status = (error as { status?: unknown } | null)?.status;
      throw new StatementAiUnavailableError(`request_failed:${typeof status === "number" ? status : "network"}`);
    }
    // A refusal or a cut-off answer proposes nothing; there is no fallback model, since D8 names only this one.
    if (message.stop_reason !== "end_turn") throw new StatementAiUnavailableError(message.stop_reason ?? "no_stop_reason");
    let answer: z.infer<typeof answerSchema>;
    try {
      answer = answerSchema.parse(JSON.parse(message.content.flatMap((block) => (block.type === "text" ? [block.text] : [])).join("")));
    } catch {
      throw new StatementAiUnavailableError("invalid_answer");
    }
    if (!request.options.some((option) => option.id === answer.optionId)) throw new StatementAiUnavailableError("outside_options");
    return { optionId: answer.optionId, reason: answer.reason, ruleText: answer.ruleText.trim() };
  }
}

function serviceAccount(value: string | undefined, projectId: string): { client_email: string; private_key: string } | null {
  try {
    const parsed: unknown = JSON.parse(value ?? "");
    if (!parsed || typeof parsed !== "object") return null;
    const account = parsed as Record<string, unknown>;
    if (account.type !== "service_account" || account.project_id !== projectId || typeof account.client_email !== "string" || typeof account.private_key !== "string") return null;
    return { client_email: account.client_email, private_key: account.private_key };
  } catch {
    return null;
  }
}

/** Needs VERTEX_PROJECT_ID and VERTEX_SERVICE_ACCOUNT_JSON from the same project. The EU endpoint is fixed here, not read from the environment. */
export function createVertexStatementAi(env: NodeJS.ProcessEnv): VertexStatementAi {
  const projectId = env.VERTEX_PROJECT_ID?.trim() ?? "";
  const credentials = PROJECT_ID_PATTERN.test(projectId) ? serviceAccount(env.VERTEX_SERVICE_ACCOUNT_JSON, projectId) : null;
  if (!credentials) throw new StatementAiConfigurationError();
  const client = new AnthropicVertex({
    projectId,
    region: "eu",
    baseURL: VERTEX_EU_BASE_URL,
    googleAuth: new GoogleAuth({ credentials, projectId, scopes: ["https://www.googleapis.com/auth/cloud-platform"] }),
    // One retry at most, so the owner waits under two minutes in the worst case and can still choose by hand.
    timeout: 45_000,
    maxRetries: 1,
  });
  return new VertexStatementAi({ create: (body) => client.messages.create(body) });
}
