import { createCanvas } from "@napi-rs/canvas";
import PDFDocument from "pdfkit";
import { describe, expect, it } from "vitest";
import { agreedPaper, joinedPaper, paperInText, paperVeto, paymentCopied, vetoed } from "../src/pipelines/paper.ts";
import { readDocument } from "../src/pipelines/read.ts";
import type { InvoicePaper } from "../src/contract.ts";
import { LlmError, type LlmClient, type LlmRequest } from "../src/types.ts";

// Invented papers only.
const row = (...cells: string[]) => cells.join("   ");
const invoice = [row("ACME TOOLS (TEST)", "INVOICE"), row("Number", "INV-0042"), row("Total GBP", "115.00"), "Pay by bank transfer: 99-00-00 00012345"];
const read = (...rows: string[]) => paperInText(rows.join("\n"));

describe("paperInText", () => {
  it("the title says the kind", () => {
    expect(read(...invoice)).toEqual({ kind: "invoice", payment: "unpaid" });
    expect(read("Tax invoice", "Amount due   10.00")).toEqual({ kind: "invoice", payment: "unpaid" });
    expect(read(row("ACME", "Invoice INV-T-1234"), "Due date 28/09/2026").kind).toBe("invoice");
    expect(read("CREDIT NOTE", row("Number", "CN-1")).kind).toBe("credit_note");
    expect(read(row("Credit note no. 12", "Invoice INV-9")).kind).toBe("unsure");
    expect([read("FACTURE"), read("Fatura"), read(row("Acme Power", "Your electricity bill"))].map(({ kind }) => kind)).toEqual(["invoice", "invoice", "invoice"]);
    expect(read("AVOIR").kind).toBe("credit_note");
    for (const title of ["Bon de livraison", "RELEVÉ DE COMPTE", "Guia de remessa", "PAYMENT REMINDER", "Final demand", "Rappel", "Delivery note", "Quotation", "ESTIMATE", "Pro-forma invoice", "Statement of account", "Purchase order", "Albarán", "Presupuesto"])
      expect(read(title).kind).toBe("other");
    expect(read("Receipt R-10")).toEqual({ kind: "receipt", payment: "unsure" });
    expect(read("Factura").kind).toBe("invoice");
  });
  it("another paper named with its number does not change a titled one, except a credit note", () => {
    expect(read("INVOICE", row("Purchase order PO-77", "Delivery note DN-5"), "Amount due 5.00")).toEqual({ kind: "invoice", payment: "unpaid" });
    expect(read("INVOICE", "Credit note CN-5").kind).toBe("unsure");
  });
  it("two titles, or none, are unsure", () => {
    expect(read(row("INVOICE", "RECEIPT")).kind).toBe("unsure");
    expect(read("ACME TOOLS (TEST)", "Total   115.00").kind).toBe("unsure");
    expect(read("We send every invoice by post").kind).toBe("unsure");
  });
  it("any trace of a payment, or an amount due that is not the total, is never unpaid", () => {
    for (const trace of ["PAID 12/08/2026", row("Date paid", "12/08/2026"), "Paid by Direct Debit", "This will be collected by Direct Debit", "Payment received - thank you", row("Payment method", "Visa ending 1234"), "Less credit note CN-3", row("Balance", "0.00")])
      expect(read(...invoice, "Due date 28/08/2026", trace).payment, trace).not.toBe("unpaid");
    expect(read(...invoice, "PAID 12/08/2026").payment).toBe("paid");
    const due = [...invoice, row("Amount due", "105.00")].join("\n");
    expect(paperInText(due, ".", "115.00").payment).toBe("unsure");
    expect(paperInText(due, ".", "105.00").payment).toBe("unpaid");
    // Nothing paid yet, and conditions about paying, are not traces.
    expect(read(...invoice, row("Amount paid", "0.00"), row("Balance due", "115.00")).payment).toBe("unpaid");
    expect(read(...invoice, "Interest is charged if not paid within 30 days", "We accept Visa and Mastercard").payment).toBe("unpaid");
    expect(read("Sales Invoice No: 7788", "Terms: 30 days")).toEqual({ kind: "invoice", payment: "unpaid" });
  });
  it("payment is only what the paper shows", () => {
    expect(read(...invoice, "PAID").payment).toBe("paid");
    expect(read(...invoice, "Paid in full").payment).toBe("paid");
    expect(read(...invoice, row("Balance due", "0.00")).payment).toBe("paid");
    expect(read("Receipt R-1", "VISA **** 1234").payment).toBe("paid");
    expect(read("Receipt R-1", row("Change due", "0.35")).payment).toBe("paid");
    // Partly paid, or a stamp with something still to pay: not for a machine.
    expect(read(...invoice, row("Deposit paid", "40.00"), row("Balance due", "75.00")).payment).toBe("unsure");
    expect(read(...invoice, "PAID", row("Balance due", "75.00")).payment).toBe("unsure");
    expect(read("INVOICE", row("Total", "115.00")).payment).toBe("unsure");
    // "paid" inside a sentence is not a sign of payment.
    expect(read(...invoice, "Goods remain ours until paid for.").payment).toBe("unpaid");
  });
});

describe("paperVeto: printed words forbid saying unpaid", () => {
  const veto = (...rows: string[]) => paperVeto([...invoice, ...rows], ".", "115.00");
  it("paid, part paid, collected or credited: never unpaid", () => {
    for (const words of [
      "Received with thanks", "RECEIVED, WITH THANKS", "Payment to Acme received with thanks", "PAID", "PAlD", "**PAID** 12/08/2026", "This invoice has been paid.", "Paid in full by BACS",
      "Payment received - thank you", "Payment has been received", "We have received your payment", "Thank you for your payment", "Payment made by card", "Payments to date   40.00",
      "Less deposit   40.00", "Deposit received   40.00", "Part payment   40.00", "Payment on account   40.00", "Account settled", "No payment required", "Nothing further to pay",
      "Balance 0.00", "Balance due   £0.00", "BALANCE: £ 0.00", "Balance outstanding   nil", "Amount due   0.00", "This will be collected by Direct Debit", "Payment method: Visa",
      "Card ending 1234", "VISA **** 1234", "Balance due   75.00", "Received with\nthanks", "Payment, thank you", "Payment - many thanks", "Pd chq 001234 14/9", "Your account is now in credit",
      "Facture acquittée le 05/09/2026", "Réglée le 5/9/2026 par carte", "PAYÉ", "Règlement reçu, merci", "Pago por transferência em 14/09/2026", "Pagamento recebido", "Pago recibido", "LIQUIDADO",
    ])
      expect(veto(...words.split("\n")).paid, words).toBe(true);
    // A stamp next to an amount still printed as due.
    expect(veto("Amount due   115.00", "PAID").paid).toBe(true);
  });
  it("a credit note or refund is not an invoice either", () => {
    for (const words of ["CREDIT NOTE", "Credit memo no. 4", "AVOIR", "Avoir n° 12", "Facture d'avoir", "Refund issued 12/08/2026", "Refunded to your card", "This amount has been credited to your account"])
      expect(veto(words), words).toEqual({ paid: true, credit: true });
  });
  it("the usual wording of an unpaid invoice vetoes nothing", () => {
    for (const words of [
      "Payment terms: 30 days", "To be paid by 28/09/2026", "Unpaid invoices are charged interest", "UNPAID", "Please pay within 14 days", "Payment due   28/09/2026", "Balance due   115.00", "Amount due: £115.00",
      "Amount paid   0.00", "Payments received   0.00", "Previous balance   0.00", "Goods remain our property until paid in full", "Title passes once payment has been received", "If payment is not received by the due date we charge interest",
      "Payment must be received within 30 days", "Accounts should be settled within 30 days", "Interest is charged on invoices paid late", "Carriage paid", "Thank you for your prompt payment", "Thank you for your business",
      "Payment method: bank transfer", "We accept Visa and Mastercard", "No refunds after 14 days", "Refund policy: see our website", "Credit notes will be issued within 30 days", "Non-refundable", "Amount paid: £______",
      "Credit card payments accepted", "Total GST   0.00", "Goods remain ours until\npaid in full.", "All cheques payable to Acme Tools", "Part PD-1180", "Payee: Acme Tools", "We offer trade accounts in credit terms",
      "La facture doit être réglée par virement", "Facture payable à 30 jours", "Pago por transferencia", "Forma de pago: transferencia", "Fecha de pago   28/09/2026", "Deve ser paga em 30 dias", "Pagamento por transferência",
    ])
      expect(veto(...words.split("\n")), words).toEqual({ paid: false, credit: false });
  });
  it("only takes away what the words forbid", () => {
    const bill: InvoicePaper = { kind: "invoice", payment: "unpaid" };
    expect(vetoed(bill, { paid: false, credit: false })).toEqual(bill);
    expect(vetoed(bill, { paid: true, credit: false })).toEqual({ kind: "invoice", payment: "unsure" });
    expect(vetoed(bill, { paid: true, credit: true })).toEqual({ kind: "unsure", payment: "unsure" });
    expect(vetoed({ kind: "receipt", payment: "paid" }, { paid: true, credit: true })).toEqual({ kind: "receipt", payment: "paid" });
  });
});

it("only what two looks agree on stands", () => {
  const a: InvoicePaper = { kind: "invoice", payment: "unpaid" };
  expect(agreedPaper(a, a)).toEqual(a);
  expect(agreedPaper(a, { kind: "invoice", payment: "paid" })).toEqual({ kind: "invoice", payment: "unsure" });
  expect(agreedPaper(a, undefined)).toEqual({ kind: "unsure", payment: "unsure" });
  expect(joinedPaper([a, { kind: "unsure", payment: "unsure" }])).toEqual(a);
  expect(joinedPaper([a, { kind: "receipt", payment: "paid" }])).toEqual({ kind: "unsure", payment: "unsure" });
});

it("a photo's copied payment figures and words are judged by code", () => {
  const total = "115.00";
  for (const copied of [{ amountPaid: "46.00", amountDue: "69.00" }, { amountDue: "69.00" }, { amountDue: "0.00" }, { amountPaid: "£115.00" }, { paymentNote: "Received with thanks, bank transfer" }, { paymentNote: "PAID" }, { paymentNote: "VISA **** 1234" }, { amountDue: "??" }])
    expect(paymentCopied({ ...copied, total }), JSON.stringify(copied)).toBe(true);
  for (const copied of [{}, { amountPaid: "", amountDue: "", paymentNote: "" }, { amountDue: "£115.00" }, { amountPaid: "0.00", amountDue: "115.00" }, { paymentNote: "Pay by bank transfer" }])
    expect(paymentCopied({ ...copied, total }), JSON.stringify(copied)).toBe(false);
});

const fields = {
  supplier: "ACME TOOLS (TEST)", invoiceNumber: "INV-0042", invoiceDate: "12/12/2025", dueDate: null,
  subtotal: "100.00", taxAmount: "15.00", total: "115.00", currencyReference: "GBP",
};
const values = { fields, supplierGstNumber: null, lines: [{ description: "Widget", quantity: 1, net: "100.00", gst: "15.00" }] };
/** Answers each kind of call; `look` is the picture-only question. */
function model(first: object, check: object, look: object | null, supportsImages = true) {
  const asked: string[] = [];
  const llm: LlmClient = {
    supportsImages,
    async completeJson<T>(r: LlmRequest<T>) {
      const props = r.schema.properties as Record<string, unknown>;
      const call = "fields" in props ? "read" : "lines" in props ? "check" : "look";
      asked.push(call);
      if (call === "look" && !look) throw new Error("no look");
      // The question about the paper comes after every value; of a photo, how many it shows is the last one.
      expect(Object.keys(props).filter((key) => key !== "papers").slice(-2)).toEqual(["paperKind", "payment"]);
      if ("papers" in props) expect(Object.keys(props).at(-1)).toBe("papers");
      return r.parse.parse(call === "read" ? { ...values, ...first } : call === "check" ? { invoiceDate: fields.invoiceDate, dueDate: "", subtotal: "100.00", taxAmount: "15.00", total: "115.00", lines: [{ net: "100.00", gst: "15.00" }], ...check } : look);
    },
  };
  return { llm, asked };
}
async function pdf(rows: string[]) {
  const doc = new PDFDocument({ size: [595, 842], margin: 20 });
  const chunks: Buffer[] = [];
  doc.on("data", (c: Buffer) => chunks.push(c));
  const done = new Promise<void>((r) => doc.on("end", () => r()));
  rows.forEach((r, i) => r.split("   ").forEach((c, j) => doc.text(c, 40 + j * 200, 40 + i * 20, { lineBreak: false })));
  doc.end();
  await done;
  return { mimeType: "application/pdf" as const, bytes: new Uint8Array(Buffer.concat(chunks)) };
}
const paperOf = async (file: Parameters<typeof readDocument>[1], llm: LlmClient) => {
  const reading = await readDocument("invoice_read", file, llm);
  return reading.kind === "invoice_read" ? reading.output.paper : null;
};
const bill = { paperKind: "invoice", payment: "unpaid" };

describe("the paper of a reading", () => {
  const page = [...invoice, "Date   12/12/2025", "Widget   100.00   15.00", "Subtotal   100.00", "GST   15.00"];
  it("a text PDF: labels and model agree, and the picture shows no stamp", async () => {
    const file = await pdf(page);
    const ok = model(bill, {}, bill);
    expect(await paperOf(file, ok.llm)).toEqual({ kind: "invoice", payment: "unpaid" });
    expect(ok.asked).toEqual(["read", "look"]);
    // A drawn stamp the text does not have, or a look that fails.
    expect(await paperOf(file, model(bill, {}, { ...bill, payment: "paid" }).llm)).toEqual({ kind: "invoice", payment: "unsure" });
    expect(await paperOf(file, model(bill, {}, null).llm)).toEqual({ kind: "invoice", payment: "unsure" });
    // The model against the labels.
    expect(await paperOf(file, model({ paperKind: "credit_note", payment: "unpaid" }, {}, bill).llm)).toMatchObject({ kind: "unsure" });
    expect(await paperOf(file, model({}, {}, bill).llm)).toEqual({ kind: "unsure", payment: "unsure" });
  });
  it("a text PDF in dollars read as pounds is not proven", async () => {
    const reading = async (rows: string[]) => {
      const done = await readDocument("invoice_read", await pdf(rows), model(bill, {}, bill).llm);
      return done.kind === "invoice_read" ? { evidence: done.output.checks?.evidence, currency: done.output.warnings.filter((w) => w.field === "currencyReference") } : null;
    };
    expect(await reading(page)).toEqual({ evidence: true, currency: [] });
    expect(await reading([...page, "Amount due   $115.00"])).toEqual({ evidence: false, currency: [{ field: "currencyReference", code: "not_in_document" }] });
  });
  it("a photo: both readings have to agree", async () => {
    const canvas = createCanvas(300, 300);
    const file = { mimeType: "image/jpeg" as const, bytes: new Uint8Array(canvas.toBuffer("image/jpeg")) };
    expect(await paperOf(file, model(bill, bill, null).llm)).toEqual({ kind: "invoice", payment: "unpaid" });
    expect(await paperOf(file, model(bill, { paperKind: "receipt", payment: "paid" }, null).llm)).toEqual({ kind: "unsure", payment: "unsure" });
    expect(await paperOf(file, model(bill, {}, null).llm)).toEqual({ kind: "unsure", payment: "unsure" });
    // Both call it unpaid, but the second one copied a deposit.
    expect(await paperOf(file, model(bill, { ...bill, amountPaid: "46.00", amountDue: "69.00" }, null).llm)).toEqual({ kind: "invoice", payment: "unsure" });
  });
});

it("a photo both readings call unpaid waits when the other model copied words of payment", async () => {
  const file = { mimeType: "image/jpeg" as const, bytes: new Uint8Array(createCanvas(300, 300).toBuffer("image/jpeg")) };
  const text = ["<table><tr><td>ACME TOOLS (TEST)</td><td>INVOICE</td></tr><tr><td>Number</td><td>INV-0042</td></tr><tr><td>Date</td><td>12/12/2025</td></tr><tr><td>Widget</td><td>100.00</td><td>15.00</td></tr><tr><td>Total GBP</td><td>115.00</td></tr></table>"];
  const paper = async (...words: string[]) => {
    const reading = await readDocument("invoice_read", file, model(bill, bill, null).llm, { independent: { readText: async () => [...text, ...words].join("\n") } });
    return reading.kind === "invoice_read" ? reading.output.paper : null;
  };
  expect(await paper("Pay by bank transfer")).toEqual({ kind: "invoice", payment: "unpaid" });
  expect(await paper("Received with thanks")).toEqual({ kind: "invoice", payment: "unsure" });
  expect(await paper("<table><tr><td>Balance</td><td>0.00</td></tr></table>")).toEqual({ kind: "invoice", payment: "unsure" });
  expect(await paper("This amount has been credited to your account")).toEqual({ kind: "unsure", payment: "unsure" });
  // It left out the foot of the page the first time: before "unpaid" stands, the lower half is read apart.
  const twice = async (foot: () => string) => {
    let calls = 0;
    const reading = await readDocument("invoice_read", file, model(bill, bill, null).llm, { independent: { readText: async () => (calls++ ? foot() : text[0]) } });
    return [reading.kind === "invoice_read" ? reading.output.paper?.payment : null, calls];
  };
  expect(await twice(() => "Pay by bank transfer")).toEqual(["unpaid", 2]);
  expect(await twice(() => { throw new LlmError("invalid_answer"); })).toEqual(["unpaid", 2]);
  expect(await twice(() => "Pay by bank transfer\nReceived with thanks")).toEqual(["unsure", 2]);
  expect(await twice(() => { throw new Error("no look"); })).toEqual(["unsure", 2]);
});

describe("the numbers of a photo are read twice", () => {
  const photo = (side = 1400) => ({ mimeType: "image/jpeg" as const, bytes: new Uint8Array(createCanvas(side, 300).toBuffer("image/jpeg")) });
  it("an invoice number the second reading sees otherwise is flagged", async () => {
    const warnings = async (check: object) => {
      const reading = await readDocument("invoice_read", photo(), model(bill, { ...bill, ...check }, null).llm);
      return reading.kind === "invoice_read" ? reading.output.warnings : null;
    };
    expect(await warnings({ invoiceNumber: "INV 0042" })).toEqual([]);
    expect(await warnings({})).toEqual([]);
    expect(await warnings({ invoiceNumber: "INV-0043" })).toEqual([{ field: "invoiceNumber", code: "readers_disagree" }]);
  });
  it("a photo no larger than the second reading's copy is not read independently: what no sum checks is flagged", async () => {
    const flagged = async (side: number) => {
      const reading = await readDocument("invoice_read", photo(side), model(bill, { ...bill, invoiceNumber: "INV-0042" }, null).llm);
      return reading.kind === "invoice_read" ? reading.output.warnings.map((w) => w.field) : null;
    };
    expect(await flagged(1001)).toEqual([]);
    expect(await flagged(1000)).toEqual(expect.arrayContaining(["supplier", "invoiceNumber", "invoiceDate"]));
  });
});
