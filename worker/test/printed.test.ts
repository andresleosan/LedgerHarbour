// What the printed text of an invoice says by itself. Everything is invented.
import PDFDocument from "pdfkit";
import { expect, it } from "vitest";
import type { InvoiceReading } from "../src/contract.ts";
import { discountsPrinted, invoiceNumbersPrinted, printedRows, taxPrinted } from "../src/pipelines/printed.ts";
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
  expect(invoiceNumbersPrinted([printedRows(["Factura n.º 2026/14   Fecha 3/9/2026", "Tax Invoice #: 77", "Invoice 12/11/2026", "Invoice to   44 Pretend Slip"])])).toEqual(["2026/14", "77"]);
  expect(invoiceNumbersPrinted([printedRows(["INVOICE   44B", "Invoice No. QF-101"])])).toEqual(["QF101"]);
  expect(invoiceNumbersPrinted([printedRows(["Invoice QF-101", "Invoice QF-102"])])).toEqual(["QF101", "QF102"]);
  // In a table the number is under its label; the label has many names.
  const table = (n: string) => ["INVOICE", "Quarrel Fencing (invented)", "Date   Invoice No   Your ref", `05/09/2026   ${n}   A-7`, "Valid until   05/10/2026", ...PLAIN];
  const inv = (n: string) => ["INVOICE", "Quarrel Fencing (invented)", `Inv No: ${n}`, "Date   05/09/2026", "Valid until   05/10/2026", ...PLAIN];
  for (const sheets of [table, inv])
    expect((await read(await pdf(sheets("1001"), sheets("1002")), { invoiceNumber: "1001" })).warnings).toEqual([{ field: "document", code: "several_invoices" }]);
  expect((await read(await pdf(table("1001"), inv("0001001")), { invoiceNumber: "1001" })).warnings).toEqual([]);
  for (const label of ["Inv. No. ", "Bill No: ", "Invoice Nº ", "Invoice ID: ", "Invoice Reference: ", "Document No: ", "Nº factura: ", "Número de factura: ", "Factura núm. ", "Facture n° "])
    expect(invoiceNumbersPrinted([printedRows([label + "1001", label + "1002"])]), label).toEqual(["1001", "1002"]);
  // A title says it too, on its own sheet or stuck to it; an order's reference or the count of sheets does not.
  expect(invoiceNumbersPrinted([printedRows(["INVOICE   QF-101"]), printedRows(["Invoice No: 88"])])).toEqual(["QF101", "88"]);
  expect(invoiceNumbersPrinted([printedRows(["INVOICE QF-101", "Total   £120.00", "Invoice No: 88"])])).toEqual(["QF101", "88"]);
  expect(invoiceNumbersPrinted([printedRows(["Invoice 1/2", "Invoice No: 88", "Invoice Ref: PO-55"]), printedRows(["Invoice 2/2"])])).toEqual(["88"]);
  // Numbers nobody labels: each sheet closes with a total of its own.
  const bare = (total: string) => ["INVOICE", "Quarrel Fencing (invented)", "Date   05/09/2026", "Valid until   05/10/2026", ...PLAIN.slice(0, 3), `Total   ${total}`];
  expect((await read(await pdf(bare("105.00"), bare("60.00")), { invoiceNumber: "" })).warnings).toEqual([{ field: "document", code: "several_invoices" }]);
  expect((await read(await pdf(bare("105.00"), bare("£105.00")), { invoiceNumber: "" })).warnings).toEqual([]);
});

it("a printed discount explains the lines, to the penny and only when it is taken off", async () => {
  const less = (row: string) => pdf(sheet("QF-101", ["Oak posts   120.00", row, ...PLAIN.slice(1)]));
  expect((await read(await less("Discount   -20.00"), {}, "120.00")).warnings).toEqual([]);
  for (const row of ["Discount   -19.99", "Early payment discount if paid by Friday   20.00", "Deposit   20.00"])
    expect((await read(await less(row), {}, "120.00")).warnings.map(({ code }) => code)).toEqual(["sum_mismatch", "sum_mismatch"]);
  // Said twice it is taken off once: 20.00 too much is what reading the discount as a sale gives.
  const twice = await pdf(sheet("QF-101", ["Oak posts   110.00", "Discount   -10.00", "Total discount   10.00", ...PLAIN.slice(1)]));
  expect((await read(twice, {}, "120.00")).warnings.map(({ code }) => code)).toContain("sum_mismatch");
  expect(discountsPrinted(["Discount   5.00", "Discount   10.00", "Total discount   15.00", "Discount already included   7.00"], ".")).toEqual([500n, 1000n, 1500n]);
  expect(discountsPrinted(["Trade discount 10%   (£24.05)", "Descuento 5 %   1,50", "Discount 10%"], ".")).toEqual([2405n, 150n, 2555n]);
});

it("the tax that is printed and nobody read is found, and only taken when the figures prove it", async () => {
  const tax = (total: string, ...rows: string[]) => taxPrinted([printedRows(rows)], total, ".");
  // Beside its label, under it, or inside a sentence with its rate.
  expect(tax("105.00", "Subtotal   100.00", "GST @ 5%   5.00", "Total   105.00")).toEqual({ tax: "5.00", net: "100.00", proven: true });
  expect(tax("£105.00", "Net   GST 5%   To pay", "£100.00   £5.00   £105.00")).toEqual({ tax: "£5.00", net: "£100.00", proven: true });
  expect(tax("260.00", "Total   260.00", "The total includes GST of £12.38 at 5%.")).toEqual({ tax: "£12.38", net: null, proven: true });
  expect(tax("95.83", "TOTAL   £95.83", "Includes GST at 5%   £4.56")).toMatchObject({ tax: "£4.56", proven: true });
  // Nothing says it is the tax of this total: it is told, never taken for sure.
  expect(tax("105.00", "GST   9.99", "Total   105.00")).toEqual({ tax: "9.99", net: null, proven: false });
  // Numbers of registration, gross prices, the tax of one line and a tax of nothing are not the tax of the invoice.
  for (const rows of [["GST No   0098812"], ["GST No. 0098812"], ["Inc. GST   105.00"], ["Item   Net   GST", "Oak posts   60.00   3.00"], ["GST   0.00"], ["Total before GST   105.00"], ["No GST is charged"], ["GST 5%"]])
    expect(tax("105.00", ...rows, "Total   105.00"), rows[0]).toBeNull();
  // What one reader left out is in the reading; what does not add up goes with a warning.
  const file = await pdf(sheet("QF-101", PLAIN));
  expect(await read(file, { subtotal: "", taxAmount: "" })).toMatchObject({ fields: { subtotal: "100.00", taxAmount: "5.00" }, warnings: [], checks: { evidence: true, sums: true } });
  const odd = await pdf(sheet("QF-101", ["Oak posts   105.00", "GST   9.99", "Total   105.00"]));
  expect(await read(odd, { subtotal: "", taxAmount: "" }, "105.00")).toMatchObject({ fields: { taxAmount: "9.99" }, warnings: [{ field: "taxAmount", code: "sum_mismatch" }] });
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
