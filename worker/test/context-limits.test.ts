import PDFDocument from "pdfkit";
import { expect, it } from "vitest";
import { loadConfig } from "../src/config.ts";
import type { InvoiceReading, StatementReadingOutput } from "../src/contract.ts";
import { createLlmClient } from "../src/model/llm-client.ts";
import { BLOCK_CHARS, halves, MAX_SPLITS, MAX_TOKENS, readDocument } from "../src/pipelines/read.ts";
import { STATEMENT_CHECK_TOKENS } from "../src/pipelines/second-reader.ts";
import { LlmError, type LlmClient, type LlmRequest } from "../src/types.ts";

// What does not fit the model is split or fails with its reason: never cut in silence.

async function textPdf(rows: string[]) {
  const doc = new PDFDocument({ autoFirstPage: false });
  const chunks: Buffer[] = [];
  doc.on("data", (chunk) => chunks.push(chunk));
  const done = new Promise<void>((resolve) => doc.on("end", resolve));
  doc.addPage();
  doc.fontSize(6);
  rows.forEach((row, i) => doc.text(row, 30, 20 + i * 7, { lineBreak: false }));
  doc.end();
  await done;
  return { mimeType: "application/pdf" as const, bytes: new Uint8Array(Buffer.concat(chunks)) };
}
/** A model whose answer holds at most `rows` rows: a longer one is cut off, as the real one's is. */
function limited(rows: number, answer: (text: string) => { count: number; value: unknown }) {
  const calls: LlmRequest<unknown>[] = [];
  const llm: LlmClient = {
    supportsImages: false,
    async completeJson<T>(request: LlmRequest<T>) {
      calls.push(request as LlmRequest<unknown>);
      const { count, value } = answer(request.user);
      if (count > rows) throw new LlmError("cut_off");
      return request.parse.parse(value);
    },
  };
  return { llm, calls };
}

const pounds = (pence: number) => (pence / 100).toFixed(2);
/** One amount column with its sign in words: the layout reader leaves this page to the model. */
function statementRows(count: number) {
  const rows = ["Fictional Bank of Testville", "Account 00012345", "Statement period 01/08/2026 to 31/08/2026", "Balance brought forward   9000.00 CR"];
  let balance = 900_000;
  for (let i = 0; i < count; i++) {
    balance -= 101 + i;
    rows.push(`${String(1 + (i % 28)).padStart(2, "0")}/08/2026   CARD INVENTED SHOP ${1000 + i}   ${pounds(101 + i)} DR   ${pounds(balance)} CR`);
  }
  return [...rows, `Balance carried forward   ${pounds(balance)} CR`];
}
function copyStatement(text: string) {
  const lines = [...text.matchAll(/^(\S+)   (CARD INVENTED SHOP \d+)   (\S+) DR   (\S+) CR$/gm)].map((m) => ({
    date: m[1], description: m[2], amount: "-" + m[3], balance: m[4],
  }));
  const one = (re: RegExp) => re.exec(text)?.[1] ?? "";
  const page = { page: 1, openingBalance: one(/brought forward   (\S+)/), closingBalance: one(/carried forward   (\S+)/), lines };
  return {
    count: lines.length,
    value: {
      bankName: one(/(Fictional Bank of Testville)/), accountNumber: one(/Account (\d+)/), periodStart: one(/period (\S+)/), periodEnd: one(/ to (\S+)/),
      openingBalance: page.openingBalance, closingBalance: page.closingBalance, pages: [page],
    },
  };
}

it("a statement page whose answer does not fit is read in pieces, whole and in order", async () => {
  const { llm, calls } = limited(30, copyStatement);
  const { output } = (await readDocument("statement_read", await textPdf(statementRows(90)), llm)) as { output: StatementReadingOutput };
  expect(calls.length).toBeGreaterThan(2);
  expect(output.pages).toHaveLength(1);
  expect(output.pages[0].lines.map((l) => l.description)).toEqual(Array.from({ length: 90 }, (_, i) => `CARD INVENTED SHOP ${1000 + i}`));
  expect(output).toMatchObject({ accountNumber: "00012345", openingBalance: "9000.00", warnings: [], textEvidence: true });
  expect(output.closingBalance).toBe(output.pages[0].lines.at(-1)!.balance);
});

it("a statement page that never fits fails as cut off after a few tries, it does not come back short", async () => {
  const { llm, calls } = limited(0, copyStatement);
  await expect(readDocument("statement_read", await textPdf(statementRows(90)), llm)).rejects.toMatchObject({ reason: "cut_off" });
  expect(calls.length).toBeLessThanOrEqual(1 + 2 * MAX_SPLITS);
});

const invoiceRows = (count: number) => [
  "ACME TOOLS LTD   Invoice No: INV-0042",
  "Invoice date: 12/12/2025",
  ...Array.from({ length: count }, (_, i) => `Item ${i + 1}   1   1.00`),
  `Subtotal   ${count}.00`,
  `Total   ${count}.00`,
];
function copyInvoice(text: string) {
  const one = (re: RegExp) => re.exec(text)?.[1] ?? "";
  const lines = [...text.matchAll(/^(Item \d+)   1   (1\.00)$/gm)].map((m) => ({ description: m[1], quantity: 1, net: m[2], gst: "" }));
  return {
    count: lines.length,
    value: {
      fields: {
        supplier: one(/(ACME TOOLS LTD)/), invoiceNumber: one(/No: (\S+)/), invoiceDate: one(/date: (\S+)/), dueDate: "",
        subtotal: one(/Subtotal   (\S+)/), taxAmount: "", total: one(/^Total   (\S+)/m), currencyReference: "GBP",
      },
      supplierGstNumber: "", lines, paperKind: "invoice", payment: "unpaid",
    },
  };
}
it("invoice lines that do not fit one answer are read in pieces and still add up", async () => {
  const { llm, calls } = limited(40, copyInvoice);
  const { output } = (await readDocument("invoice_read", await textPdf(invoiceRows(80)), llm)) as { output: InvoiceReading };
  expect(calls.length).toBeGreaterThan(1);
  // Every line was read (the sum ties); the contract keeps 20 and says that more were printed.
  expect(output.warnings).toEqual([{ field: "lines", code: "too_many_lines" }]);
  expect(output.fields).toMatchObject({ invoiceNumber: "INV-0042", total: "80.00" });
});
it("an answer that does not fit for another reason than its length is not split for ever", async () => {
  const { llm, calls } = limited(0, copyInvoice);
  await expect(readDocument("invoice_read", await textPdf(invoiceRows(80)), llm)).rejects.toMatchObject({ reason: "cut_off" });
  expect(calls.length).toBeLessThanOrEqual(1 + 2 * MAX_SPLITS);
});
it("halves cuts between rows and keeps every one", () => {
  const text = invoiceRows(80).join("\n");
  const [a, b] = halves(text)!;
  expect(a + "\n" + b).toBe(text);
  expect(Math.abs(a.length - b.length)).toBeLessThan(200);
  expect(halves("short\ntext")).toBeNull();
  expect(halves("x".repeat(5000))).toBeNull();
});

it("a request the engine refuses for its size is too long, not a wrong answer", async () => {
  const role = { baseUrl: "http://127.0.0.1:1/v1", model: "m", images: false, extraBody: {}, thinkingLowBody: {} };
  const refuse = (type: string) => async () => Response.json({ error: { code: 400, message: "synthetic", type } }, { status: 400 });
  const request = { system: "s", user: "u", schema: {}, parse: { parse: (v: unknown) => v }, maxTokens: 1 };
  await expect(createLlmClient(role, refuse("exceed_context_size_error")).completeJson(request)).rejects.toMatchObject({ reason: "cut_off" });
  await expect(createLlmClient(role, refuse("invalid_request_error")).completeJson(request)).rejects.toMatchObject({ reason: "invalid_answer" });
});

it("the context holds the worst measured prompts with their longest answers, with room to spare", () => {
  const context = loadConfig("config.example.json").runtime.llamaServer!.contextLength;
  // Measured prompts (docs/medicion-motor.md): 200 options of 200 characters, a page of 90 movements, an invoice
  // block of BLOCK_CHARS, a photo at 1400 px.
  const worst = { proposal: 11_142 + 400, statement: 4_560 + MAX_TOKENS, block: Math.ceil(BLOCK_CHARS / 1.5) + 400 + MAX_TOKENS, photo: 1_706 + STATEMENT_CHECK_TOKENS };
  for (const tokens of Object.values(worst)) expect(context).toBeGreaterThan(tokens * 2);
});
