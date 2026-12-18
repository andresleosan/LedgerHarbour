import type Anthropic from "@anthropic-ai/sdk";
import { AnthropicVertex } from "@anthropic-ai/vertex-sdk";
import { GoogleAuth } from "google-auth-library";
import { z } from "zod";

import { StatementAiConfigurationError, StatementAiUnavailableError, type LineProposal, type LineProposalRequest, type StatementAi, type StatementReading, type StatementReadRequest } from "./statement-ai-contract";

/** D8: Claude Opus 5.5 on Vertex AI, Google-managed, in the EU multi-region only. */
export const VERTEX_MODEL = "claude-opus-5-5";
export const VERTEX_EU_BASE_URL = "https://aiplatform.eu.rep.googleapis.com/v1";

const PROJECT_ID_PATTERN = /^[a-z][a-z0-9-]{4,28}[a-z0-9]$/;
const READ_TIMEOUT_MS = 10 * 60_000;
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

/** LH-080: the reader copies, it never adds up or fills a gap; the app checks every balance itself (D9). */
const READING_SYSTEM = [
  "You copy a bank statement into a fixed form. Copy only what is printed: never add anything up, never guess, never fill a gap.",
  "bankName: the bank's name as printed. accountNumber: the account number or IBAN as printed, without spaces; empty if none is printed.",
  "periodStart, periodEnd: the dates the statement covers, as YYYY-MM-DD; empty if not printed.",
  "openingBalance, closingBalance: the statement's own opening and closing balance when it prints them apart from the pages (a summary box); empty otherwise.",
  "pages: one entry for each page that shows transactions or balances, in order. page: its number as printed, from 1.",
  "openingBalance and closingBalance of a page: the balance printed at its top (brought forward) and at its bottom (carried forward); empty if that page prints none.",
  "lines: every transaction on that page, in printed order. date: YYYY-MM-DD. description: exactly as printed, on one line. amount: negative for money out (paid out, debit, withdrawal), positive for money in. balance: the running balance printed on that line, negative if overdrawn; empty if none.",
  "Write every amount and balance as a plain decimal with a dot and two decimals, without currency symbols or thousands separators, for example -1250.00.",
  "If the file is not a bank statement, or it holds more than one account, return no pages.",
].join("\n");

const LINE_SCHEMA = {
  type: "object",
  properties: { date: { type: "string" }, description: { type: "string" }, amount: { type: "string" }, balance: { type: "string" } },
  required: ["date", "description", "amount", "balance"],
  additionalProperties: false,
};
const PAGE_SCHEMA = {
  type: "object",
  properties: { page: { type: "integer" }, openingBalance: { type: "string" }, closingBalance: { type: "string" }, lines: { type: "array", items: LINE_SCHEMA } },
  required: ["page", "openingBalance", "closingBalance", "lines"],
  additionalProperties: false,
};
const READING_FIELDS = ["bankName", "accountNumber", "periodStart", "periodEnd", "openingBalance", "closingBalance"] as const;
const READING_SCHEMA = {
  type: "object",
  properties: { ...Object.fromEntries(READING_FIELDS.map((field) => [field, { type: "string" }])), pages: { type: "array", items: PAGE_SCHEMA } },
  required: [...READING_FIELDS, "pages"],
  additionalProperties: false,
};
// The design caps a statement at 20 pages; a longer answer is refused, not trimmed.
export const MAX_READ_PAGES = 20;
const text = z.string().max(500);
const readingSchema = z.object({
  bankName: text, accountNumber: text, periodStart: text, periodEnd: text, openingBalance: text, closingBalance: text,
  pages: z.array(z.object({
    page: z.number().int().min(1).max(500),
    openingBalance: text,
    closingBalance: text,
    lines: z.array(z.object({ date: text, description: text, amount: text, balance: text }).strict()).max(500),
  }).strict()).max(MAX_READ_PAGES),
}).strict();
// A 20-page statement answers well under this; thinking counts towards it too. A cut-off answer is refused.
const READ_MAX_TOKENS = 64_000;

export interface VertexMessages {
  create(body: Anthropic.MessageCreateParamsNonStreaming): Promise<Anthropic.Message>;
  /** For long answers: streamed so the connection never sits idle, resolved to the whole message. */
  stream(body: Anthropic.MessageCreateParamsNonStreaming): Promise<Anthropic.Message>;
}

/** The whole reading request: the PDF once, inside the request (no upload, no cache, no batch), and fixed instructions. */
export function buildReadingRequest(request: StatementReadRequest): Anthropic.MessageCreateParamsNonStreaming {
  return {
    model: VERTEX_MODEL,
    max_tokens: READ_MAX_TOKENS,
    system: READING_SYSTEM,
    messages: [{
      role: "user",
      content: [
        { type: "document", source: { type: "base64", media_type: "application/pdf", data: Buffer.from(request.pdf).toString("base64") } },
        { type: "text", text: "Copy this statement into the form." },
      ],
    }],
    output_config: { effort: "low", format: { type: "json_schema", schema: READING_SCHEMA } },
  };
}

/** One call: a failure keeps only the HTTP status, a refusal or a cut-off answer gives nothing, and the answer is checked again. */
async function answerOf<T>(call: () => Promise<Anthropic.Message>, schema: z.ZodType<T>): Promise<T> {
  let message: Anthropic.Message;
  try {
    message = await call();
  } catch (error) {
    // The HTTP status says whether it was the setup (401, 403, 404) or Vertex itself; nothing of the request is kept.
    const status = (error as { status?: unknown } | null)?.status;
    throw new StatementAiUnavailableError(`request_failed:${typeof status === "number" ? status : "network"}`);
  }
  // A refusal or a cut-off answer gives nothing; there is no fallback model, since D8 names only this one.
  if (message.stop_reason !== "end_turn") throw new StatementAiUnavailableError(message.stop_reason ?? "no_stop_reason");
  try {
    return schema.parse(JSON.parse(message.content.flatMap((block) => (block.type === "text" ? [block.text] : [])).join("")));
  } catch {
    throw new StatementAiUnavailableError("invalid_answer");
  }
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
    const answer = await answerOf(() => this.messages.create(buildProposalRequest(request)), answerSchema);
    if (!request.options.some((option) => option.id === answer.optionId)) throw new StatementAiUnavailableError("outside_options");
    return { optionId: answer.optionId, reason: answer.reason, ruleText: answer.ruleText.trim() };
  }

  async readStatement(request: StatementReadRequest): Promise<StatementReading> {
    return answerOf(() => this.messages.stream(buildReadingRequest(request)), readingSchema);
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
  return new VertexStatementAi({
    create: (body) => client.messages.create(body),
    // A reading runs in the background, never inside a request, so it may take minutes.
    stream: (body) => client.messages.stream(body, { timeout: READ_TIMEOUT_MS }).finalMessage(),
  });
}
