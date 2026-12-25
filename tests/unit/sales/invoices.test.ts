import { describe, expect, it } from "vitest";

import { CONTROL, SYSTEM } from "../../../src/modules/ledger/standard-chart";
import { extractPdfText } from "../../../src/modules/pdf/extract-text";
import { renderSalesInvoicePdf } from "../../../src/modules/sales/invoice-pdf";
import { creditedAgainst, getSalesInvoice, issueCreditNote, issueSalesInvoice, listSalesInvoices, quoteSalesInvoice, voidSalesInvoice } from "../../../src/modules/sales/invoices";
import { SalesError } from "../../../src/modules/sales/types";
import { fixedProfileReader, registeredProfile, salesKit, MODES, SYNTHETIC_GST_NUMBER } from "../../helpers/synthetic/sales";

const line = { description: "Consulting day", netPence: 100000 };

describe.each(MODES)("sales invoices (%s)", (mode) => {
  it("numbers invoices in sequence and a refused request leaves no gap when retried", async () => {
    const kit = await salesKit("S1", { mode });
    const first = await issueSalesInvoice(kit.businessId, { customerName: "Invented Customer Ltd", issueDate: "2026-02-10", lines: [line] }, kit.ownerId, kit.deps);
    expect(first.serialNumber).toBe(1);

    await kit.ledger.lock(kit.businessId, { from: "2026-03-01", to: "2026-03-31", kind: "month", reason: "test" }, kit.ownerId);
    await expect(issueSalesInvoice(kit.businessId, { customerName: "Invented Customer Ltd", issueDate: "2026-03-10", lines: [line] }, kit.ownerId, kit.deps)).rejects.toMatchObject({ code: "PERIOD_LOCKED" });
    // The same request, retried in an open period, takes the next number: nothing was used up.
    const retried = await issueSalesInvoice(kit.businessId, { customerName: "Invented Customer Ltd", issueDate: "2026-04-10", lines: [line] }, kit.ownerId, kit.deps);
    expect(retried.serialNumber).toBe(2);

    // A failure after the number is taken (the ledger refusing the entry) rolls the number back too.
    const failing = { ...kit.deps, ledger: { ...kit.ledger, post: async () => { throw new Error("ledger down"); } } as typeof kit.ledger };
    await expect(issueSalesInvoice(kit.businessId, { customerName: "Invented Customer Ltd", issueDate: "2026-04-11", lines: [line] }, kit.ownerId, failing)).rejects.toThrow("ledger down");
    const third = await issueSalesInvoice(kit.businessId, { customerName: "Invented Customer Ltd", issueDate: "2026-04-12", lines: [line] }, kit.ownerId, kit.deps);
    expect(third.serialNumber).toBe(3);
    expect((await kit.sales.listInvoices(kit.businessId)).map((invoice) => invoice.serialNumber)).toEqual([1, 2, 3]);
  });

  it("posts debtors gross, income net and GST for a registered business", async () => {
    const kit = await salesKit("S2", { mode, profile: fixedProfileReader(registeredProfile()) });
    const invoice = await issueSalesInvoice(kit.businessId, { customerName: "Invented Customer Ltd", issueDate: "2026-08-10", lines: [line] }, kit.ownerId, kit.deps);
    expect(invoice).toMatchObject({ netPence: 100000, gstPence: 5000, grossPence: 105000 });
    const balances = await kit.ledger.balances(kit.businessId, { to: "2026-12-31" });
    expect(balances.get(CONTROL.tradeDebtors)).toBe(105000);
    expect(balances.get(SYSTEM.sales)).toBe(-100000);
    expect(balances.get(CONTROL.gst)).toBe(-5000);
    const [entry] = await kit.ledger.listEntries(kit.businessId, { sourceKind: "sales_invoice", sourceId: invoice.id });
    expect(entry.lines.find((posted) => posted.account === SYSTEM.sales)).toMatchObject({ gstTreatment: "standard", gstSide: "sale" });
  });

  it("quotes before the invoice is made exactly what the invoice comes to", async () => {
    const kit = await salesKit("S2", { mode, profile: fixedProfileReader(registeredProfile()) });
    // Each line rounds on its own: the GST of the sum would be a penny less.
    const lines = [12050, 1010, 1010].map((netPence) => ({ description: "Bread", netPence }));
    const quote = await quoteSalesInvoice(kit.businessId, { issueDate: "2026-08-10", lines }, kit.ownerId, kit.deps);
    const invoice = await issueSalesInvoice(kit.businessId, { customerName: "Invented Customer Ltd", issueDate: "2026-08-10", lines }, kit.ownerId, kit.deps);
    expect(quote).toMatchObject({ registered: true, numberMissing: false, netPence: 14070, gstPence: invoice.gstPence, grossPence: invoice.grossPence });
    expect(await quoteSalesInvoice(kit.businessId, { issueDate: "2026-08-10", lines: [] }, kit.ownerId, { ...kit.deps, supplierGstNumber: async () => null })).toMatchObject({ numberMissing: true });
  });

  it("posts no GST for a business that is not registered", async () => {
    const kit = await salesKit("S1", { mode });
    const invoice = await issueSalesInvoice(kit.businessId, { customerName: "Invented Customer Ltd", issueDate: "2026-08-10", lines: [line] }, kit.ownerId, kit.deps);
    expect(invoice).toMatchObject({ netPence: 100000, gstPence: 0, grossPence: 100000 });
    expect((await kit.ledger.balances(kit.businessId, { to: "2026-12-31" })).get(CONTROL.gst)).toBeUndefined();
  });

  it("renders a tax invoice with the required particulars for a registered business", async () => {
    const kit = await salesKit("S2", { mode, profile: fixedProfileReader(registeredProfile()) });
    const invoice = await issueSalesInvoice(kit.businessId, { customerName: "Invented Customer Ltd", issueDate: "2026-08-10", taxPointDate: "2026-08-08", lines: [line] }, kit.ownerId, kit.deps);
    const { bytes, fileName } = await renderSalesInvoicePdf(kit.businessId, invoice.id, kit.ownerId, kit.deps);
    expect(fileName).toBe("INV-0001.pdf");
    const text = extractPdfText(bytes);
    const business = await kit.persistence.tenancyRepository.findBusiness(kit.businessId);
    for (const expected of ["Tax invoice", "INV-0001", "2026-08-10", "2026-08-08", "Invented Customer Ltd", business!.name, SYNTHETIC_GST_NUMBER, "£1,000.00", "£50.00", "£1,050.00", "5%"]) {
      expect(text).toContain(expected);
    }
  });

  it("renders no GST lines for a business that is not registered", async () => {
    const kit = await salesKit("S1", { mode });
    const invoice = await issueSalesInvoice(kit.businessId, { customerName: "Invented Customer Ltd", issueDate: "2026-08-10", lines: [line] }, kit.ownerId, kit.deps);
    const text = extractPdfText((await renderSalesInvoicePdf(kit.businessId, invoice.id, kit.ownerId, kit.deps)).bytes);
    expect(text).toContain("INV-0001");
    expect(text).not.toContain("Tax invoice");
    // The synthetic business name itself says "GST", so look for the invoice lines instead.
    for (const absent of ["GST number", "Tax point", "Net total", "5%"]) expect(text).not.toContain(absent);
    expect(text).toContain("£1,000.00");
  });

  it("refuses a tax invoice when the registered business has no GST number", async () => {
    const kit = await salesKit("S2", { mode, profile: fixedProfileReader(registeredProfile()) });
    const deps = { ...kit.deps, supplierGstNumber: async () => null };
    await expect(issueSalesInvoice(kit.businessId, { customerName: "Invented Customer Ltd", issueDate: "2026-08-10", lines: [line] }, kit.ownerId, deps)).rejects.toMatchObject({ code: "GST_NUMBER_REQUIRED" });
    expect(await kit.sales.listInvoices(kit.businessId)).toEqual([]);
  });

  it("leaves 70000 outstanding after a credit note of 30000 and settles from there", async () => {
    const kit = await salesKit("S1", { mode });
    const invoice = await issueSalesInvoice(kit.businessId, { customerName: "Invented Customer Ltd", issueDate: "2026-02-10", lines: [{ description: "Consulting", netPence: 100000 }] }, kit.ownerId, kit.deps);
    const note = await issueCreditNote(kit.businessId, invoice.id, { date: "2026-02-20", creditPence: 30000, reason: "Part of the work not done" }, kit.ownerId, kit.deps);
    expect(note).toMatchObject({ kind: "credit_note", grossPence: 30000, creditForId: invoice.id, serialNumber: 2 });
    expect((await getSalesInvoice(kit.businessId, invoice.id, kit.ownerId, kit.deps)).outstandingPence).toBe(70000);

    const [invoiceSource] = kit.sources;
    await invoiceSource.settled(kit.businessId, invoice.id, 40000, "2026-03-01");
    const part = await getSalesInvoice(kit.businessId, invoice.id, kit.ownerId, kit.deps);
    expect(part).toMatchObject({ outstandingPence: 30000, paymentStatus: "part_paid" });
    expect((await invoiceSource.list(kit.businessId)).map((item) => item.outstandingPence)).toEqual([30000]);

    // The bank passes the total now allocated: a further 30000 makes 70000.
    await invoiceSource.settled(kit.businessId, invoice.id, 70000, "2026-03-15");
    const paid = await getSalesInvoice(kit.businessId, invoice.id, kit.ownerId, kit.deps);
    expect(paid).toMatchObject({ outstandingPence: 0, paymentStatus: "paid", paidOn: "2026-03-15" });
    expect(await invoiceSource.list(kit.businessId)).toEqual([]);
    expect((await kit.ledger.balances(kit.businessId, { to: "2026-12-31" })).get(CONTROL.tradeDebtors)).toBe(70000);
  });

  it("splits a credit note's GST in proportion and refuses more than the invoice", async () => {
    const kit = await salesKit("S2", { mode, profile: fixedProfileReader(registeredProfile()) });
    const invoice = await issueSalesInvoice(kit.businessId, { customerName: "Invented Customer Ltd", issueDate: "2026-08-10", lines: [line] }, kit.ownerId, kit.deps);
    const note = await issueCreditNote(kit.businessId, invoice.id, { date: "2026-08-20", creditPence: 52500 }, kit.ownerId, kit.deps);
    expect(note).toMatchObject({ netPence: 50000, gstPence: 2500, grossPence: 52500 });
    expect((await kit.ledger.balances(kit.businessId, { to: "2026-12-31" })).get(CONTROL.gst)).toBe(-2500);
    await expect(issueCreditNote(kit.businessId, invoice.id, { date: "2026-08-21", creditPence: 52501 }, kit.ownerId, kit.deps)).rejects.toMatchObject({ code: "CREDIT_EXCEEDS_INVOICE" });
    const rest = await issueCreditNote(kit.businessId, invoice.id, { date: "2026-08-22" }, kit.ownerId, kit.deps);
    expect(rest.grossPence).toBe(52500);
    expect(creditedAgainst(await kit.sales.listInvoices(kit.businessId), invoice.id)).toBe(105000);
  });

  it("voids an invoice, reverses its entry and refuses a void once money was received", async () => {
    const kit = await salesKit("S1", { mode });
    const invoice = await issueSalesInvoice(kit.businessId, { customerName: "Invented Customer Ltd", issueDate: "2026-02-10", lines: [line] }, kit.ownerId, kit.deps);
    const voided = await voidSalesInvoice(kit.businessId, invoice.id, { date: "2026-02-12" }, kit.ownerId, kit.deps);
    expect(voided.status).toBe("void");
    expect((await kit.ledger.balances(kit.businessId, { to: "2026-12-31" })).get(CONTROL.tradeDebtors)).toBe(0);
    expect((await listSalesInvoices(kit.businessId, kit.ownerId, kit.deps))[0].outstandingPence).toBe(0);

    const paid = await issueSalesInvoice(kit.businessId, { customerName: "Invented Customer Ltd", issueDate: "2026-02-11", lines: [line] }, kit.ownerId, kit.deps);
    await kit.sources[0].settled(kit.businessId, paid.id, 1000, "2026-02-15");
    await expect(voidSalesInvoice(kit.businessId, paid.id, { date: "2026-02-16" }, kit.ownerId, kit.deps)).rejects.toMatchObject({ code: "INVOICE_HAS_RECEIPTS" });
  });

  it("rejects an invalid request and an unknown income account", async () => {
    const kit = await salesKit("S1", { mode });
    await expect(issueSalesInvoice(kit.businessId, { customerName: "", issueDate: "2026-02-10", lines: [line] }, kit.ownerId, kit.deps)).rejects.toBeInstanceOf(SalesError);
    await expect(issueSalesInvoice(kit.businessId, { customerName: "A", issueDate: "2026-02-10", lines: [] }, kit.ownerId, kit.deps)).rejects.toMatchObject({ code: "INVALID_SALES_REQUEST" });
    await expect(issueSalesInvoice(kit.businessId, { customerName: "A", issueDate: "2026-02-10", lines: [{ ...line, accountKey: "expense.motor" }] }, kit.ownerId, kit.deps)).rejects.toMatchObject({ code: "UNKNOWN_INCOME_ACCOUNT" });
  });
}, 120_000);
