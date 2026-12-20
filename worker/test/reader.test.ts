import { expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { z } from "zod";
import { LlmError } from "../src/types.ts";
import * as contract from "../src/contract.ts";
import { loadConfig, readToken } from "../src/config.ts";
import { createLogger } from "../src/log.ts";
import { createLlmClient } from "../src/model/llm-client.ts";
import { mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
it("shares the exact app contract and priority", () => {
  expect(readFileSync("src/contract.ts")).toEqual(
    readFileSync("../src/modules/worker/contract.ts"),
  );
  expect(contract.WORKER_CONTRACT_VERSION).toBe(1);
  expect(contract.WORKER_JOB_KINDS).toEqual([
    "line_proposal",
    "invoice_read",
    "statement_read",
  ]);
  expect(new LlmError("cut_off").reason).toBe("cut_off");
});
it("limits pages, lines and unknown fields", () => {
  const page = { page: 1, openingBalance: "", closingBalance: "", lines: [] };
  const statement = {
    bankName: "",
    accountNumber: "",
    periodStart: "",
    periodEnd: "",
    openingBalance: "",
    closingBalance: "",
    pages: Array(20).fill(page),
    warnings: [],
  };
  const schema = contract.outputSchemaFor("statement_read");
  expect(schema.safeParse(statement).success).toBe(true);
  for (const bad of [
    { ...statement, other: true },
    { ...statement, pages: Array(21).fill(page) },
  ])
    expect(schema.safeParse(bad).success).toBe(false);
  expect(contract.outputSchemaFor("invoice_read")).toBe(
    contract.invoiceReadingSchema,
  );
  expect(contract.outputSchemaFor("line_proposal")).toBe(
    contract.lineProposalOutputSchema,
  );
  const line = { description: null, quantity: null, net: null, gst: null };
  expect(
    contract.invoiceReadingSchema.shape.lines.safeParse(Array(21).fill(line))
      .success,
  ).toBe(false);
});
it("allows only secure app and local model addresses, and rejects short tokens", () => {
  const dir = mkdtempSync(join(tmpdir(), "lh-"));
  try {
    const file = join(dir, "config.json");
    const config = loadConfig("config.example.json");
    writeFileSync(file, "short");
    expect(() => readToken({ ...config, tokenFile: file })).toThrow();
    for (const bad of [
      { ...config, serverUrl: "http://example.org" },
      {
        ...config,
        roles: {
          reader: {
            ...config.roles.reader,
            baseUrl: "http://localhost.example.org",
          },
        },
      },
      {
        ...config,
        runtime: { ...config.runtime, healthUrl: "http://example.org" },
      },
    ]) {
      writeFileSync(file, JSON.stringify(bad));
      expect(() => loadConfig(file)).toThrow();
    }
  } finally {
    rmSync(dir, { recursive: true });
  }
});
it("discards document fields and long values", () => {
  const write = vi.fn();
  createLogger(write, () => new Date(0)).info("read", {
    page: 2,
    description: "RENT",
    jobId: "x".repeat(81),
  } as never);
  expect(JSON.parse(write.mock.calls[0][0])).toEqual({
    time: new Date(0).toISOString(),
    event: "read",
    level: "info",
    page: 2,
  });
});
const role = {
  model: "test",
  baseUrl: "http://127.0.0.1:8080/v1",
  images: true,
  extraBody: { normal: true },
  thinkingLowBody: { low: true },
};
const request = {
  system: "copy",
  user: "sample",
  schema: { type: "number" },
  parse: z.number(),
  maxTokens: 100,
};
function answer(content: string, finish_reason = "stop") {
  return Response.json({ choices: [{ finish_reason, message: { content } }] });
}
it("uses strict JSON, local images and the requested thinking mode", async () => {
  const send = vi.fn<typeof fetch>().mockResolvedValue(answer("2"));
  expect(
    await createLlmClient(role, send).completeJson({
      ...request,
      thinking: "low",
      images: [new Uint8Array([137]), new Uint8Array([255, 216])],
    }),
  ).toBe(2);
  const body = JSON.parse(String(send.mock.calls[0][1]?.body));
  expect(body).toMatchObject({
    temperature: 0,
    low: true,
    response_format: {
      type: "json_schema",
      json_schema: { strict: true, schema: request.schema },
    },
  });
  expect(body.normal).toBeUndefined();
  expect(body.messages[1].content[1].image_url.url).toContain("data:image/png");
  expect(body.messages[1].content[2].image_url.url).toContain(
    "data:image/jpeg",
  );
});
it("does not send images without vision", async () => {
  const send = vi.fn();
  await expect(
    createLlmClient({ ...role, images: false }, send).completeJson({
      ...request,
      images: [new Uint8Array()],
    }),
  ).rejects.toMatchObject({ reason: "model_unavailable" });
  expect(send).not.toHaveBeenCalled();
});
it.each([
  [answer("", "length"), "cut_off"],
  [answer(""), "refused"],
  [answer("{}"), "invalid_answer"],
  [new Response(null, { status: 503 }), "model_unavailable"],
  [new Response(null, { status: 400 }), "invalid_answer"],
] as const)("classifies errors %s", async (response, reason) => {
  await expect(
    createLlmClient(role, async () => response).completeJson(request),
  ).rejects.toMatchObject({ reason });
});
it("reports a dropped response stream as unavailable", async () => {
  const stream = new ReadableStream({
    start(controller) {
      controller.error(new Error("offline"));
    },
  });
  await expect(
    createLlmClient(role, async () => new Response(stream)).completeJson(
      request,
    ),
  ).rejects.toMatchObject({ reason: "model_unavailable" });
});
