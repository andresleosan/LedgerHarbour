import { describe, expect, it, vi } from "vitest";

const vertexMocks = vi.hoisted(() => ({ options: [] as Record<string, unknown>[] }));

vi.mock("@anthropic-ai/vertex-sdk", () => ({
  AnthropicVertex: class {
    messages = { create: vi.fn() };
    constructor(options: Record<string, unknown>) {
      vertexMocks.options.push(options);
    }
  },
}));

import type Anthropic from "@anthropic-ai/sdk";

import { createStatementAi } from "../../../src/modules/ai/statement-ai";
import { StatementAiConfigurationError, StatementAiUnavailableError, type LineProposalRequest } from "../../../src/modules/ai/statement-ai-contract";
import { FakeStatementAi, inventedReading } from "../../../src/modules/ai/fake-statement-ai";
import { MAX_READ_PAGES, VERTEX_EU_BASE_URL, VERTEX_MODEL, VertexStatementAi, buildProposalRequest, buildReadingRequest } from "../../../src/modules/ai/vertex-statement-ai";

const SERVICE_ACCOUNT = JSON.stringify({
  type: "service_account",
  project_id: "ledgerharbour-ia",
  client_email: "lector@ledgerharbour-ia.iam.gserviceaccount.com",
  private_key: "-----BEGIN PRIVATE KEY-----\nunit-key-material\n-----END PRIVATE KEY-----\n",
});

const request = (): LineProposalRequest => ({
  line: { date: "2026-11-04", description: "TPV 4471 GASOLINERA NORTE", amountPence: -6230 },
  ownerText: "gasoil de la furgoneta",
  options: [
    { id: "c1", kind: "category", label: "Combustible (gastos)" },
    { id: "c2", kind: "category", label: "Ventas (ingresos)" },
    { id: "owner", kind: "owner_out", label: "Dinero que sacas para ti" },
  ],
  locale: "es",
});

const message = (stopReason: Anthropic.Message["stop_reason"], text: string): Anthropic.Message => ({
  id: "msg_test", type: "message", role: "assistant", model: VERTEX_MODEL, stop_reason: stopReason, stop_sequence: null,
  content: [{ type: "text", text, citations: null }],
  usage: { input_tokens: 1, output_tokens: 1 },
} as unknown as Anthropic.Message);

describe("statement AI configuration (STATEMENT_READER)", () => {
  it("is off when the variable is not set or empty", () => {
    expect(createStatementAi({ NODE_ENV: "production" })).toBeNull();
    expect(createStatementAi({ NODE_ENV: "production", STATEMENT_READER: "  " })).toBeNull();
  });

  it("allows the fake only in test runtimes", () => {
    expect(createStatementAi({ NODE_ENV: "test", STATEMENT_READER: "fake" })).toBeInstanceOf(FakeStatementAi);
    expect(createStatementAi({ NODE_ENV: "development", LEDGERHARBOUR_TEST_MODE: "true", STATEMENT_READER: "fake" })).toBeInstanceOf(FakeStatementAi);
    expect(() => createStatementAi({ NODE_ENV: "production", STATEMENT_READER: "fake" })).toThrow(StatementAiConfigurationError);
  });

  it("refuses an unknown reader and an incomplete Vertex configuration", () => {
    expect(() => createStatementAi({ NODE_ENV: "production", STATEMENT_READER: "openai" })).toThrow(StatementAiConfigurationError);
    expect(() => createStatementAi({ NODE_ENV: "production", STATEMENT_READER: "vertex" })).toThrow(StatementAiConfigurationError);
    expect(() => createStatementAi({ NODE_ENV: "production", STATEMENT_READER: "vertex", VERTEX_PROJECT_ID: "otro-proyecto-1", VERTEX_SERVICE_ACCOUNT_JSON: SERVICE_ACCOUNT })).toThrow(StatementAiConfigurationError);
    expect(() => createStatementAi({ NODE_ENV: "production", STATEMENT_READER: "vertex", VERTEX_PROJECT_ID: "ledgerharbour-ia", VERTEX_SERVICE_ACCOUNT_JSON: "{" })).toThrow(StatementAiConfigurationError);
  });

  it("builds the Vertex client for the EU multi-region only (D8)", () => {
    vertexMocks.options.length = 0;
    const ai = createStatementAi({ NODE_ENV: "production", STATEMENT_READER: "vertex", VERTEX_PROJECT_ID: "ledgerharbour-ia", VERTEX_SERVICE_ACCOUNT_JSON: SERVICE_ACCOUNT, CLOUD_ML_REGION: "us-east5" });
    expect(ai).toBeInstanceOf(VertexStatementAi);
    expect(vertexMocks.options).toHaveLength(1);
    expect(vertexMocks.options[0]).toMatchObject({ projectId: "ledgerharbour-ia", region: "eu", baseURL: VERTEX_EU_BASE_URL });
    expect(VERTEX_EU_BASE_URL).toBe("https://aiplatform.eu.rep.googleapis.com/v1");
  });
});

describe("what goes to Vertex for one line", () => {
  it("sends only the line, the owner's words and the option labels, with a fixed answer shape", () => {
    const body = buildProposalRequest(request());
    expect(body.model).toBe("claude-opus-5-5");
    expect(body.messages).toEqual([{
      role: "user",
      content: [
        'Line: 2026-11-04 | "TPV 4471 GASOLINERA NORTE" | -62.30 GBP',
        'Owner says: "gasoil de la furgoneta"',
        "Options:",
        "c1 | category | Combustible (gastos)",
        "c2 | category | Ventas (ingresos)",
        "owner | owner_out | Dinero que sacas para ti",
      ].join("\n"),
    }]);
    expect(body.output_config).toEqual({
      effort: "low",
      format: {
        type: "json_schema",
        schema: {
          type: "object",
          properties: { optionId: { type: "string", enum: ["c1", "c2", "owner"] }, reason: { type: "string" }, ruleText: { type: "string" } },
          required: ["optionId", "reason", "ruleText"],
          additionalProperties: false,
        },
      },
    });
    const sent = JSON.stringify(body);
    expect(sent).not.toContain("cache_control");
    expect(body).not.toHaveProperty("tools");
    expect(body).not.toHaveProperty("thinking");
    expect(String(body.system)).toContain("Spanish");
  });
});

describe("reading Vertex's answer", () => {
  const ai = (reply: Anthropic.Message | Error) => {
    const answer = async () => { if (reply instanceof Error) throw reply; return reply; };
    return new VertexStatementAi({ create: answer, stream: answer });
  };

  it("returns the chosen option, the reason and the rule text", async () => {
    const answer = await ai(message("end_turn", JSON.stringify({ optionId: "c1", reason: "Es gasoil para la furgoneta del negocio.", ruleText: "GASOLINERA NORTE" }))).proposeForLine(request());
    expect(answer).toEqual({ optionId: "c1", reason: "Es gasoil para la furgoneta del negocio.", ruleText: "GASOLINERA NORTE" });
  });

  it.each([
    ["a refusal", message("refusal", "")],
    ["a cut-off answer", message("max_tokens", '{"optionId":"c1"')],
    ["an option outside the list", message("end_turn", JSON.stringify({ optionId: "c9", reason: "x", ruleText: "" }))],
    ["an answer that is not the agreed shape", message("end_turn", JSON.stringify({ optionId: "c1", reason: "x", ruleText: "", extra: true }))],
    ["text that is not JSON", message("end_turn", "c1")],
    ["a failed request", new Error("network down")],
  ])("proposes nothing after %s", async (_name, reply) => {
    await expect(ai(reply).proposeForLine(request())).rejects.toBeInstanceOf(StatementAiUnavailableError);
  });
});

describe("the fake statement AI", () => {
  it("picks the option whose name shares a word with the owner's words and suggests a rule text from the description", async () => {
    const fake = new FakeStatementAi();
    const answer = await fake.proposeForLine({ ...request(), ownerText: "combustible de la furgoneta" });
    expect(answer).toMatchObject({ optionId: "c1", ruleText: "GASOLINERA" });
    expect(fake.requests).toHaveLength(1);
  });

  it("can be scripted to answer anything, so the server's checks can be tested", async () => {
    const fake = new FakeStatementAi(() => ({ optionId: "c-of-another-business", reason: "x", ruleText: "TPV" }));
    expect(await fake.proposeForLine(request())).toEqual({ optionId: "c-of-another-business", reason: "x", ruleText: "TPV" });
  });
});

describe("reading a statement PDF on Vertex (LH-080)", () => {
  const pdf = new Uint8Array([37, 80, 68, 70, 45, 49, 46, 55]);
  const ai = (reply: Anthropic.Message | Error, sent: Anthropic.MessageCreateParamsNonStreaming[] = []) => new VertexStatementAi({
    create: async () => { throw new Error("reading must stream"); },
    stream: async (body) => { sent.push(body); if (reply instanceof Error) throw reply; return reply; },
  });

  it("sends the PDF once, inside the request, with fixed instructions to copy and never add up, and asks for the fixed form", () => {
    const body = buildReadingRequest({ pdf });
    expect(body.model).toBe(VERTEX_MODEL);
    expect(body.messages).toEqual([{ role: "user", content: [
      { type: "document", source: { type: "base64", media_type: "application/pdf", data: Buffer.from(pdf).toString("base64") } },
      { type: "text", text: "Copy this statement into the form." },
    ] }]);
    expect(String(body.system)).toContain("never add anything up");
    expect(body.output_config).toMatchObject({ effort: "low", format: { type: "json_schema" } });
    const sent = JSON.stringify(body);
    expect(sent).not.toContain("cache_control");
    expect(body).not.toHaveProperty("thinking");
  });

  it("returns what it copied, streamed", async () => {
    const sent: Anthropic.MessageCreateParamsNonStreaming[] = [];
    expect(await ai(message("end_turn", JSON.stringify(inventedReading())), sent).readStatement({ pdf })).toEqual(inventedReading());
    expect(sent).toHaveLength(1);
  });

  it.each([
    ["a refusal", message("refusal", "")],
    ["a cut-off answer", message("max_tokens", '{"bankName":"Banco')],
    ["an answer that is not the agreed shape", message("end_turn", JSON.stringify({ ...inventedReading(), extra: true }))],
    ["more pages than the limit", message("end_turn", JSON.stringify({ ...inventedReading(), pages: Array.from({ length: MAX_READ_PAGES + 1 }, (_, index) => ({ page: index + 1, openingBalance: "", closingBalance: "", lines: [] })) }))],
    ["a failed request", Object.assign(new Error("forbidden"), { status: 403 })],
  ])("gives nothing after %s", async (_name, reply) => {
    await expect(ai(reply).readStatement({ pdf })).rejects.toBeInstanceOf(StatementAiUnavailableError);
  });

  it("keeps only the HTTP status of a failed request", async () => {
    await expect(ai(Object.assign(new Error("forbidden: project ledgerharbour-ia"), { status: 403 })).readStatement({ pdf })).rejects.toMatchObject({ reason: "request_failed:403" });
  });

  it("the fake reader returns an invented statement that adds up, and keeps only the size of what it was sent", async () => {
    const fake = new FakeStatementAi();
    expect(await fake.readStatement({ pdf })).toEqual(inventedReading());
    expect(fake.readSizes).toEqual([pdf.byteLength]);
  });
});
