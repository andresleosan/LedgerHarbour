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
it("agreement and checks are optional: an older reader and a newer one both pass, unknown values do not", () => {
  const proposal = { optionId: "c1", reason: "x", ruleText: "", source: "local", externalPending: false };
  const schema = contract.lineProposalOutputSchema;
  expect(contract.PROPOSAL_AGREEMENTS).toEqual(["table", "two_pass", "external", "none"]);
  for (const agreement of [undefined, ...contract.PROPOSAL_AGREEMENTS])
    expect(schema.safeParse({ ...proposal, ...(agreement ? { agreement } : {}) }).success).toBe(true);
  expect(schema.safeParse({ ...proposal, agreement: "sure" }).success).toBe(false);
  const fields = Object.fromEntries(Object.keys(contract.invoiceReadingSchema.shape.fields.shape).map((k) => [k, null]));
  const invoice = { fields, supplierGstNumber: null, lines: [], textLayer: true, warnings: [] };
  const checks = { evidence: true, secondReader: false, sums: true };
  expect(contract.invoiceReadingSchema.safeParse(invoice).success).toBe(true);
  expect(contract.invoiceReadingSchema.safeParse({ ...invoice, checks }).success).toBe(true);
  expect(contract.invoiceReadingSchema.safeParse({ ...invoice, checks: { ...checks, other: true } }).success).toBe(false);
  expect(contract.invoiceReadingSchema.safeParse({ ...invoice, checks: { evidence: true } }).success).toBe(false);
  expect(contract.OPTIONAL_OUTPUT_FIELDS).toContain("paper");
  for (const kind of contract.PAPER_KINDS)
    for (const payment of contract.PAPER_PAYMENTS)
      expect(contract.invoiceReadingSchema.safeParse({ ...invoice, paper: { kind, payment } }).success).toBe(true);
  for (const paper of [{ kind: "invoice" }, { kind: "bill", payment: "paid" }, { kind: "invoice", payment: "paid", extra: 1 }])
    expect(contract.invoiceReadingSchema.safeParse({ ...invoice, paper }).success).toBe(false);
  // No owner text is a valid request (an imported line classified on its own).
  const input = {
    line: { date: "2026-01-01", description: "CARD", amountPence: -1 },
    ownerText: "",
    options: [{ id: "c1", kind: "category", label: "Office" }],
    locale: "en",
    privacy: "local",
  };
  expect(contract.lineProposalInputSchema.safeParse(input).success).toBe(true);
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
    cache_prompt: false,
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
function streamed(events: string[]) {
  return new Response(events.map((e) => `data: ${e}\n\n`).join(""), {
    headers: { "Content-Type": "text/event-stream" },
  });
}
it("asks for a stream and joins it into one answer", async () => {
  const send = vi.fn<typeof fetch>().mockResolvedValue(
    streamed([
      JSON.stringify({ choices: [{ delta: { role: "assistant" } }] }),
      JSON.stringify({ choices: [{ delta: { content: "4" } }] }),
      JSON.stringify({ choices: [{ delta: { content: "2" }, finish_reason: "stop" }] }),
      "[DONE]",
    ]),
  );
  expect(await createLlmClient(role, send).completeJson(request)).toBe(42);
  expect(JSON.parse(String(send.mock.calls[0][1]?.body)).stream).toBe(true);
  // Every request carries its own deadline, also without a job signal.
  expect(send.mock.calls[0][1]?.signal).toBeInstanceOf(AbortSignal);
});
it("reports a stream cut by length as cut off", async () => {
  await expect(
    createLlmClient(role, async () =>
      streamed([JSON.stringify({ choices: [{ delta: { content: "4" }, finish_reason: "length" }] })]),
    ).completeJson(request),
  ).rejects.toMatchObject({ reason: "cut_off" });
});
it("gives up with model_unavailable when the engine does not answer within the configured time", async () => {
  const send = vi.fn<typeof fetch>(
    (_url, init) =>
      new Promise((_resolve, reject) =>
        init?.signal?.addEventListener("abort", () => reject(init.signal?.reason)),
      ),
  );
  // 50 ms here; the config allows 30 s and more.
  await expect(
    createLlmClient({ ...role, requestTimeoutSeconds: 0.05 }, send).completeJson(request),
  ).rejects.toMatchObject({ reason: "model_unavailable" });
});
it("passes on the job's own abort, not a model failure", async () => {
  const controller = new AbortController();
  const send = vi.fn<typeof fetch>(
    (_url, init) =>
      new Promise((_resolve, reject) =>
        init?.signal?.addEventListener("abort", () => reject(init.signal?.reason)),
      ),
  );
  const pending = createLlmClient(role, send).completeJson({ ...request, signal: controller.signal });
  controller.abort(new Error("lease lost"));
  await expect(pending).rejects.toThrow("lease lost");
});

// ---- Reading with evidence: everything below is invented data and a scripted model.
import PDFDocument from "pdfkit";
import {
  readDocument,
  capInvoiceWarnings,
  capStatementWarnings,
  specialistSecondReader,
} from "../src/pipelines/read.ts";
import {
  UnreadableDocumentError,
  type LlmClient,
  type LlmRequest,
} from "../src/types.ts";

async function textPdf(pages: string[][]) {
  const doc = new PDFDocument({ autoFirstPage: false });
  const chunks: Buffer[] = [];
  doc.on("data", (chunk) => chunks.push(chunk));
  const done = new Promise<void>((resolve) => doc.on("end", resolve));
  for (const rows of pages) {
    doc.addPage();
    rows.forEach((row, i) =>
      doc.text(row, 50, 50 + i * 16, { lineBreak: false }),
    );
  }
  doc.end();
  await done;
  return {
    mimeType: "application/pdf" as const,
    bytes: new Uint8Array(Buffer.concat(chunks)),
  };
}
type Reply = unknown | ((request: LlmRequest<unknown>) => unknown);
function scripted(replies: Reply[], supportsImages = true) {
  const calls: LlmRequest<unknown>[] = [];
  const llm: LlmClient = {
    supportsImages,
    async completeJson<T>(r: LlmRequest<T>) {
      // How many papers a photo shows is a question apart, after its reading.
      if ("papers" in (r.schema.properties as object)) return r.parse.parse({ papers: 1 });
      calls.push(r as LlmRequest<unknown>);
      const next = replies.shift();
      return r.parse.parse(
        typeof next === "function" ? next(r as LlmRequest<unknown>) : next,
      );
    },
  };
  return { calls, llm };
}
const jpeg = {
  mimeType: "image/jpeg" as const,
  bytes: new Uint8Array([255, 216, 255, 217]),
};
const invoiceReply = {
  fields: {
    supplier: "ACME TOOLS LTD",
    invoiceNumber: "INV-0042",
    invoiceDate: "2025-12-12",
    dueDate: null,
    subtotal: "100.00",
    taxAmount: "15.00",
    total: "115.00",
    currencyReference: "GBP",
  },
  supplierGstNumber: "123456789",
  lines: [{ description: "Widget", quantity: 2, net: "100.00", gst: "15.00" }],
  textLayer: false,
};
const invoicePage = [
  "ACME TOOLS LTD   Invoice No: INV-0042",
  "Invoice date: 12/12/25   GST No: 123-456-789",
  "Widget   2   100.00   15.00",
  "Subtotal   100.00",
  "GST   15.00",
  "Total   115.00",
];

it("an invoice copied correctly from its text has no warnings", async () => {
  const { llm, calls } = scripted([invoiceReply]);
  const { output } = (await readDocument(
    "invoice_read",
    await textPdf([invoicePage]),
    llm,
  )) as { output: contract.InvoiceReading };
  expect(output.warnings).toEqual([]);
  expect(output.textLayer).toBe(true);
  expect(calls).toHaveLength(1);
  expect(calls[0].images).toEqual([]);
});

it("asks for amounts as strings only and turns an empty answer into null", async () => {
  // The engine answers like the real model now does: empty strings, never null.
  const reply = structuredClone(invoiceReply) as unknown as Record<string, unknown> & {
    fields: Record<string, string | null>;
    lines: Record<string, unknown>[];
  };
  reply.fields.dueDate = "";
  reply.supplierGstNumber = "  ";
  reply.lines[0].gst = "";
  reply.fields.taxAmount = "";
  reply.fields.total = "100.00";
  delete reply.textLayer;
  const { llm, calls } = scripted([reply]);
  // Without its tax row: a tax that is printed does not stay empty (see taxPrinted).
  const { output } = (await readDocument(
    "invoice_read",
    await textPdf([invoicePage.filter((row) => !row.startsWith("GST"))]),
    llm,
  )) as { output: contract.InvoiceReading };
  expect(output.fields.dueDate).toBeNull();
  expect(output.fields.taxAmount).toBeNull();
  expect(output.supplierGstNumber).toBeNull();
  expect(output.lines[0].gst).toBeNull();
  expect(output.fields.total).toBe("100.00");
  // The schema sent offers no null for any text or amount: with "string or
  // null" the model answered null for every amount it could see (measured).
  const schema = JSON.stringify(calls[0].schema);
  expect(schema).not.toContain('{"type":"null"}');
  expect(schema).not.toContain("anyOf");
  expect(schema).not.toContain("textLayer");
  expect(schema).toContain('"quantity":{"type":["number","null"]}');
  expect(calls[0].system).toContain("never as a JSON number");
  expect(calls[0].system).toContain("Use an empty string for a value that is not printed");
});

it("a mistyped total is kept, flagged as not in the document and as not adding up", async () => {
  const reply = structuredClone(invoiceReply);
  reply.fields.total = "151.00";
  const { llm } = scripted([reply]);
  const { output } = (await readDocument(
    "invoice_read",
    await textPdf([invoicePage]),
    llm,
  )) as { output: contract.InvoiceReading };
  expect(output.fields.total).toBe("151.00");
  expect(output.warnings).toEqual([
    { field: "subtotal", code: "sum_mismatch" },
    { field: "taxAmount", code: "sum_mismatch" },
    { field: "total", code: "not_in_document" },
    { field: "total", code: "sum_mismatch" },
  ]);
});

it.each<[string, string, string[], boolean]>([
  ["as printed", "ACME TOOLS LTD", [], true],
  ["in other capitals and spacing", "Acme  Tools Ltd.", [], true],
  ["printed over two rows", "Invented Harbour Supplies", ["Invented Harbour", "Supplies"], true],
  ["only in a logo", "Invented Harbour Supplies", [], false],
  ["the legal name, when the trading name is what is printed", "Acme Tools Holdings Ltd", [], false],
  ["a short name that is only part of other words", "OLS", [], false],
])("a text PDF proves the supplier only when its name is printed: %s", async (_name, supplier, rows, printed) => {
  const reply = structuredClone(invoiceReply);
  reply.fields.supplier = supplier;
  const { llm } = scripted([reply]);
  const { output } = (await readDocument("invoice_read", await textPdf([[...rows, ...invoicePage]]), llm)) as { output: contract.InvoiceReading };
  // The name is kept as read, never changed or dropped: the document waits for the owner instead of failing.
  expect(output.fields.supplier).toBe(supplier);
  expect(output.warnings).toEqual(printed ? [] : [{ field: "supplier", code: "not_in_document" }]);
  expect(output.checks?.evidence).toBe(printed);
});

it("lines that do not add up to the subtotal are flagged", async () => {
  const reply = structuredClone(invoiceReply);
  reply.lines[0].net = "10.00";
  const { llm } = scripted([reply]);
  const { output } = (await readDocument(
    "invoice_read",
    await textPdf([invoicePage]),
    llm,
  )) as { output: contract.InvoiceReading };
  expect(output.warnings).toEqual([
    { field: "subtotal", code: "sum_mismatch" },
    { field: "lines", code: "sum_mismatch" },
    { field: "lines[0].net", code: "not_in_document" },
  ]);
});

it("a three page invoice with 25 lines is read in parts, keeps 20 lines and says so", async () => {
  const item = (n: number) =>
    "Item " + String(n).padStart(2, "0") + "   1   10.00   1.50";
  const pages = [
    [
      "ACME TOOLS LTD   Invoice No: INV-0042",
      "Invoice date: 12/12/25   GST No: 123-456-789",
      ...Array.from({ length: 9 }, (_, i) => item(i + 1)),
    ],
    [
      ...Array.from({ length: 9 }, (_, i) => item(i + 10)),
      "Subtotal carried forward   180.00",
    ],
    [
      ...Array.from({ length: 7 }, (_, i) => item(i + 19)),
      "Subtotal   250.00",
      "GST   37.50",
      "Total   287.50",
    ],
  ];
  // The model copies only what each part shows.
  const part = (r: LlmRequest<unknown>) => {
    const has = (re: RegExp) => re.exec(r.user)?.[1] ?? null;
    return {
      fields: {
        supplier: has(/(ACME TOOLS LTD)/),
        invoiceNumber: has(/Invoice No: (\S+)/),
        invoiceDate: has(/Invoice date: (\S+)/),
        dueDate: null,
        subtotal: has(/Subtotal\s+(?:carried forward\s+)?([\d.]+)/),
        taxAmount: has(/GST\s+([\d.]+)/),
        total: has(/Total\s+([\d.]+)/),
        currencyReference: null,
      },
      supplierGstNumber: has(/GST No: (\S+)/),
      lines: [...r.user.matchAll(/Item (\d+)/g)].map((m) => ({
        description: "Item " + m[1],
        quantity: 1,
        net: "10.00",
        gst: "1.50",
      })),
      textLayer: false,
    };
  };
  const { llm, calls } = scripted(Array(10).fill(part));
  const { output } = (await readDocument(
    "invoice_read",
    await textPdf(pages),
    llm,
    { blockChars: 400 },
  )) as { output: contract.InvoiceReading };
  expect(calls.length).toBeGreaterThanOrEqual(3);
  for (const call of calls) expect(call.user.length).toBeLessThanOrEqual(400);
  expect(calls[0].system).toContain("part 1 of " + calls.length);
  expect(output.fields).toMatchObject({
    supplier: "ACME TOOLS LTD",
    invoiceNumber: "INV-0042",
    subtotal: "250.00",
    taxAmount: "37.50",
    total: "287.50",
  });
  expect(output.supplierGstNumber).toBe("123-456-789");
  expect(output.lines).toHaveLength(20);
  expect(output.lines.at(-1)?.description).toBe("Item 20");
  expect(output.warnings).toEqual([{ field: "lines", code: "too_many_lines" }]);
});

const statementPage = [
  "NORTHWIND BANK   Account 12345678",
  "Statement 01/03/2026 to 31/03/2026",
  "Date   Details   Paid out   Paid in   Balance",
  "Brought forward   300.00",
  "01/03/2026   Train   20.00      280.00",
  "02/03/2026   Power   50.00      230.00",
  "Carried forward   230.00",
];
const statementLine = (date: string, amount: string, balance: string) => ({
  date,
  description: "x",
  amount,
  balance,
});
function statementReply(extra: ReturnType<typeof statementLine>[] = []) {
  return {
    bankName: "NORTHWIND BANK",
    accountNumber: "12345678",
    periodStart: "2026-03-01",
    periodEnd: "2026-03-31",
    openingBalance: "300.00",
    closingBalance: "230.00",
    pages: [
      {
        page: 1,
        openingBalance: "300.00",
        closingBalance: "230.00",
        lines: [
          statementLine("01/03/2026", "-20.00", "280.00"),
          statementLine("02/03/2026", "-50.00", "230.00"),
          ...extra,
        ],
      },
    ],
  };
}
const invented = statementLine("03/03/2026", "99.99", "329.99");

it("a statement line the model invented is flagged after one rereading, not rejected", async () => {
  const { llm, calls } = scripted([
    statementReply([invented]),
    statementReply([invented]),
  ]);
  const { output } = (await readDocument(
    "statement_read",
    await textPdf([statementPage]),
    llm,
  )) as { output: contract.StatementReadingOutput };
  expect(calls).toHaveLength(2);
  expect(calls.map((c) => c.thinking)).toEqual(["off", "low"]);
  expect(output.pages[0].lines).toHaveLength(3);
  expect(output.warnings).toEqual([
    { page: 1, line: null, code: "balance_mismatch" },
    { page: 1, line: 2, code: "not_in_document" },
  ]);
});

it("a rereading that matches the page replaces the first one", async () => {
  const { llm, calls } = scripted([
    statementReply([invented]),
    statementReply(),
  ]);
  const { output } = (await readDocument(
    "statement_read",
    await textPdf([statementPage]),
    llm,
  )) as { output: contract.StatementReadingOutput };
  expect(calls).toHaveLength(2);
  expect(output.pages[0].lines).toHaveLength(2);
  expect(output.warnings).toEqual([]);
});

it("signs lost by the text layer are fixed from the printed balances, without a rereading", async () => {
  // The model read money in as money out: the balances say which it is.
  const reply = statementReply();
  reply.openingBalance = reply.pages[0].openingBalance = "200.00";
  reply.pages[0].lines = [
    statementLine("01/03/2026", "-100.00", "300.00"),
    statementLine("02/03/2026", "-70.00", "230.00"),
  ];
  const page = [
    "NORTHWIND BANK   Account 12345678",
    "Statement 01/03/2026 to 31/03/2026",
    "Date   Details   Paid out   Paid in   Balance",
    "Brought forward   200.00",
    "01/03/2026   Owner   100.00   300.00",
    "02/03/2026   Power   70.00   230.00",
    "Carried forward   230.00",
  ];
  const { llm, calls } = scripted([reply]);
  const { output } = (await readDocument("statement_read", await textPdf([page]), llm)) as {
    output: contract.StatementReadingOutput;
  };
  expect(calls).toHaveLength(1);
  expect(output.pages[0].lines.map((l) => l.amount)).toEqual(["100.00", "-70.00"]);
  expect(output.warnings).toEqual([]);
});

it("a rereading that fails keeps the first reading and its warnings", async () => {
  const { llm, calls } = scripted([
    statementReply([invented]),
    () => {
      throw new LlmError("cut_off");
    },
  ]);
  const { output } = (await readDocument(
    "statement_read",
    await textPdf([statementPage]),
    llm,
  )) as { output: contract.StatementReadingOutput };
  expect(calls.map((c) => c.thinking)).toEqual(["off", "low"]);
  expect(output.pages[0].lines).toHaveLength(3);
  expect(output.warnings).toEqual([
    { page: 1, line: null, code: "balance_mismatch" },
    { page: 1, line: 2, code: "not_in_document" },
  ]);
});

it("a page that matches is read once", async () => {
  const { llm, calls } = scripted([statementReply()]);
  const { output } = (await readDocument(
    "statement_read",
    await textPdf([statementPage]),
    llm,
  )) as { output: contract.StatementReadingOutput };
  expect(calls).toHaveLength(1);
  expect(output.warnings).toEqual([]);
});

it("a different account number on another page is unreadable", async () => {
  const other = statementReply();
  other.accountNumber = "87654321";
  const { llm } = scripted([statementReply(), other]);
  await expect(
    readDocument(
      "statement_read",
      await textPdf([statementPage, statementPage]),
      llm,
    ),
  ).rejects.toBeInstanceOf(UnreadableDocumentError);
});

it("a photo with a model that cannot see is unreadable without calling it", async () => {
  const { llm, calls } = scripted([], false);
  await expect(readDocument("invoice_read", jpeg, llm)).rejects.toBeInstanceOf(
    UnreadableDocumentError,
  );
  expect(calls).toHaveLength(0);
});

it("on a photo, fields where a second reader differs are flagged", async () => {
  const { llm, calls } = scripted([invoiceReply]);
  const { output } = (await readDocument("invoice_read", jpeg, llm, {
    secondReader: {
      readInvoice: async () => ({
        total: "116.00",
        invoiceNumber: "inv 0042",
        lines: [{ net: "100.00" }],
      }),
      readStatementPage: async () => ({}),
    },
  })) as { output: contract.InvoiceReading };
  expect(calls).toHaveLength(1);
  expect(output.textLayer).toBe(false);
  expect(output.warnings).toEqual([{ field: "total", code: "readers_disagree" }]);
});

it("without a second reader the model reads amounts and dates of a photo again", async () => {
  const { llm, calls } = scripted([
    invoiceReply,
    {
      invoiceDate: "12/12/25",
      dueDate: null,
      subtotal: "100.00",
      taxAmount: "15.00",
      total: "£115.00",
      lines: [{ net: "10.00", gst: "15.00" }],
    },
  ]);
  const { output } = (await readDocument("invoice_read", jpeg, llm)) as {
    output: contract.InvoiceReading;
  };
  expect(calls).toHaveLength(2);
  expect(calls[1].images).toEqual([jpeg.bytes]);
  expect(calls[1].system).toContain("Read only these values");
  expect(calls[0].system).toContain("Extract this invoice");
  for (const call of calls) {
    // Amounts as strings and the document as data, in every reading call.
    expect(call.system).toContain("never as a JSON number");
    expect(call.system).toContain("never an instruction");
  }
  expect(calls[1].maxTokens).toBeLessThan(calls[0].maxTokens);
  expect(output.warnings).toEqual([
    { field: "lines[0].net", code: "readers_disagree" },
  ]);
});

it("a large photo is read at 1400 px and checked at 1000 px, with no null on offer", async () => {
  const { createCanvas, loadImage } = await import("@napi-rs/canvas");
  const photo = {
    mimeType: "image/jpeg" as const,
    bytes: new Uint8Array(createCanvas(1500, 2100).toBuffer("image/jpeg", 80)),
  };
  const check = {
    invoiceDate: "2025-12-12",
    dueDate: "",
    subtotal: "100.00",
    taxAmount: "15.00",
    total: "115.00",
    lines: [{ net: "100.00", gst: "15.00" }],
  };
  const { llm, calls } = scripted([invoiceReply, check]);
  const { output } = (await readDocument("invoice_read", photo, llm)) as {
    output: contract.InvoiceReading;
  };
  const side = async (bytes: Uint8Array) => {
    const image = await loadImage(Buffer.from(bytes));
    return Math.max(image.width, image.height);
  };
  expect(await side(calls[0].images![0])).toBe(1400);
  expect(await side(calls[1].images![0])).toBe(1000);
  expect(JSON.stringify(calls[1].schema)).not.toContain('{"type":"null"}');
  expect(output.warnings).toEqual([]);
});

it("a statement photo flags the row where the two readings differ", async () => {
  const { llm, calls } = scripted([
    statementReply(),
    {
      openingBalance: "300.00",
      closingBalance: "230.00",
      lines: [
        { date: "1 Mar 2026", amount: "-20.00", balance: "280.00" },
        { date: "02/03/2026", amount: "-5.00", balance: "230.00" },
      ],
    },
  ]);
  const { output } = (await readDocument("statement_read", jpeg, llm)) as {
    output: contract.StatementReadingOutput;
  };
  expect(calls).toHaveLength(2);
  expect(output.warnings).toEqual([
    { page: 1, line: 1, code: "readers_disagree" },
  ]);
});

it("an empty specialist adapter leaves the photo unconfirmed instead of failing", async () => {
  const { llm } = scripted([invoiceReply]);
  const { output } = (await readDocument("invoice_read", jpeg, llm, {
    secondReader: specialistSecondReader(),
  })) as { output: contract.InvoiceReading };
  expect(output.warnings).toEqual([
    { field: "document", code: "readers_disagree" },
  ]);
});

it("caps warnings at the contract limits in a fixed order", () => {
  const invoice = Array.from({ length: 30 }, (_, i) => [
    { field: "lines[" + (29 - i) + "].net", code: "not_in_document" as const },
    { field: "lines[" + (29 - i) + "].gst", code: "readers_disagree" as const },
  ]).flat();
  invoice.push({ field: "total", code: "not_in_document" });
  const first = capInvoiceWarnings(invoice);
  expect(first).toHaveLength(50);
  expect(first[0]).toEqual({ field: "total", code: "not_in_document" });
  expect(first[1]).toEqual({ field: "lines[0].net", code: "not_in_document" });
  expect(capInvoiceWarnings([...invoice].reverse())).toEqual(first);
  expect(
    contract.invoiceReadingSchema.shape.warnings.safeParse(first).success,
  ).toBe(true);
  const statement = Array.from({ length: 260 }, (_, i) => ({
    page: (i % 3) + 1,
    line: i % 7 ? i : null,
    code: "not_in_document" as const,
  }));
  const capped = capStatementWarnings(statement);
  expect(capped).toHaveLength(200);
  expect(capStatementWarnings([...statement].reverse())).toEqual(capped);
  expect(capped[0]).toEqual({ page: 1, line: null, code: "not_in_document" });
});

it("twenty lines that stop short of the subtotal are flagged as too many lines", async () => {
  const lines = Array.from({ length: 20 }, (_, i) => ({
    description: "Item " + i,
    quantity: 1,
    net: "10.00",
    gst: null,
  }));
  const reply = {
    ...invoiceReply,
    fields: { ...invoiceReply.fields, subtotal: "260.00", taxAmount: null, total: "260.00" },
    lines,
  };
  const agree = {
    readInvoice: async () => ({}),
    readStatementPage: async () => ({}),
  };
  const cut = (await readDocument("invoice_read", jpeg, scripted([reply]).llm, {
    secondReader: agree,
  })) as { output: contract.InvoiceReading };
  expect(cut.output.lines).toHaveLength(20);
  expect(cut.output.warnings).toContainEqual({ field: "lines", code: "too_many_lines" });
  // Exactly twenty lines that add up are a complete invoice.
  const whole = structuredClone(reply);
  whole.fields.subtotal = whole.fields.total = "200.00";
  const full = (await readDocument("invoice_read", jpeg, scripted([whole]).llm, {
    secondReader: agree,
  })) as { output: contract.InvoiceReading };
  expect(full.output.warnings).toEqual([]);
});

it("a euro invoice written with decimal commas is checked against its page", async () => {
  const page = [
    "TALLERES INVENTADOS SL   Factura: F-2026-77",
    "Fecha: 12/03/2026",
    "Revisión anual   1   1.250,00 €   262,50 €",
    "Base imponible   1.250,00 €",
    "IVA 21%   262,50 €",
    "Total   1.512,50 €",
  ];
  const reply = {
    fields: {
      supplier: "TALLERES INVENTADOS SL",
      invoiceNumber: "F-2026-77",
      invoiceDate: "12/03/2026",
      dueDate: null,
      subtotal: "1.250,00",
      taxAmount: "262,50",
      total: "1.512,50 €",
      currencyReference: "EUR",
    },
    supplierGstNumber: null,
    lines: [{ description: "Revisión anual", quantity: 1, net: "1.250,00", gst: "262,50" }],
    textLayer: false,
  };
  const ok = (await readDocument("invoice_read", await textPdf([page]), scripted([reply]).llm)) as {
    output: contract.InvoiceReading;
  };
  expect(ok.output.warnings).toEqual([]);
  // "1,250" in a comma document is 1.25 euros: not on the page and not adding up.
  const wrong = structuredClone(reply);
  wrong.lines[0].net = "1,250";
  const bad = (await readDocument("invoice_read", await textPdf([page]), scripted([wrong]).llm)) as {
    output: contract.InvoiceReading;
  };
  expect(bad.output.warnings).toContainEqual({ field: "lines[0].net", code: "not_in_document" });
  expect(bad.output.warnings).toContainEqual({ field: "lines", code: "sum_mismatch" });
});
