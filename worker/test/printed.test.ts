// What the printed text of an invoice says by itself. Everything is invented.
import PDFDocument from "pdfkit";
import { expect, it } from "vitest";
import type { InvoiceReading } from "../src/contract.ts";
import { discountsPrinted, invoiceNumbersPrinted } from "../src/pipelines/printed.ts";
import { readDocument } from "../src/pipelines/read.ts";
import type { JobFile, LlmClient } from "../src/types.ts";

async function pdf(...pages: string[][]): Promise<JobFile> {
  const doc = new PDFDocument({ autoFirstPage: false });
  const chunks: Buffer[] = [];
  doc.on("data", (chunk: Buffer) => chunks.push(chunk));
  const done = new Promise<void>((resolve) => doc.on("end", resolve));
  for (const rows of pages) {
    doc.addPage().fontSize(9);
    rows.forEach((row, i) => row.split("   ").forEach((cell, x) => doc.text(cell, 40 + x * 170, 50 + i * 16, { lineBreak: false })));
  }
  doc.end();
  await done;
  return { mimeType: "application/pdf", bytes: new Uint8Array(Buffer.concat(chunks)) };
}
const sheet = (number: string, rows: string[]) => ["INVOICE", "Quarrel Fencing (invented)", `Invoice No.   ${number}`, "Date   05/09/2026", "Valid until   05/10/2026", ...rows];
const PLAIN = ["Oak posts   100.00", "Subtotal   100.00", "GST 5%   5.00", "Total   105.00", "Please pay within 30 days"];
async function read(file: JobFile, over: Partial<InvoiceReading["fields"]> = {}, net = "100.00", paperKind = "invoice") {
  const answer = {
    fields: { supplier: "Quarrel Fencing", invoiceNumber: "QF-101", invoiceDate: "05/09/2026", dueDate: "", subtotal: "100.00", taxAmount: "5.00", total: "105.00", currencyReference: "£", ...over },
    supplierGstNumber: "", lines: [{ description: "Oak posts", quantity: 1, net, gst: "" }], paperKind, payment: "unpaid",
  };
  const llm: LlmClient = { supportsImages: true, completeJson: async (request) => request.parse.parse(answer) };
  return (await readDocument("invoice_read", file, llm)).output as InvoiceReading;
}

it("two invoices in one file are said, and one that repeats its number or names another in passing is not", async () => {
  expect((await read(await pdf(sheet("QF-101", PLAIN), sheet("QF-102", PLAIN)))).warnings).toEqual([{ field: "document", code: "several_invoices" }]);
  expect((await read(await pdf(sheet("QF-101", PLAIN), [...sheet("QF 101", ["Your order 5512", "Replaces invoice QF-99", "Invoice date   05/09/2026", "Invoice total   105.00"])]))).warnings).toEqual([]);
  expect(invoiceNumbersPrinted(["Factura n.º 2026/14   Fecha 3/9/2026", "Tax Invoice #: 77", "Invoice 12/11/2026", "Invoice to   44 Pretend Slip"])).toEqual(["2026/14", "77"]);
  expect(invoiceNumbersPrinted(["INVOICE   44B", "Invoice No. QF-101"])).toEqual(["QF101"]);
  expect(invoiceNumbersPrinted(["Invoice QF-101", "Invoice QF-102"])).toEqual(["QF101", "QF102"]);
});

it("a printed discount explains the lines, to the penny and only when it is taken off", async () => {
  const less = (row: string) => pdf(sheet("QF-101", ["Oak posts   120.00", row, ...PLAIN.slice(1)]));
  expect((await read(await less("Discount   -20.00"), {}, "120.00")).warnings).toEqual([]);
  for (const row of ["Discount   -19.99", "Early payment discount if paid by Friday   20.00", "Deposit   20.00"])
    expect((await read(await less(row), {}, "120.00")).warnings.map(({ code }) => code)).toEqual(["sum_mismatch", "sum_mismatch"]);
  expect(discountsPrinted(["Trade discount 10%   (£24.05)", "Descuento 5 %   1,50", "Discount 10%"], ".")).toEqual([2405n, 150n]);
});

it("a date nobody can tell is flagged, and a paper that is not to pay has no date to pay by", async () => {
  const file = await pdf(sheet("QF-101", ["04/27/2026", ...PLAIN]));
  expect(await read(file, { invoiceDate: "04/27/2026", dueDate: "On receipt" })).toMatchObject({
    fields: { invoiceDate: "04/27/2026", dueDate: null },
    warnings: [{ field: "invoiceDate", code: "not_in_document" }],
  });
  expect((await read(file, { dueDate: "05/10/2026" })).fields.dueDate).toBe("05/10/2026");
  expect((await read(await pdf(["QUOTE", ...sheet("QF-101", PLAIN).slice(1)]), { dueDate: "05/10/2026" }, "100.00", "other")).fields.dueDate).toBeNull();
});
