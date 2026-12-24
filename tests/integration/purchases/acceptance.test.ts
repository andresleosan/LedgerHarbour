import { afterEach, describe, expect, it } from "vitest";

import { createDocument } from "../../../src/modules/documents/document-service";
import { listDocuments } from "../../../src/modules/documents/document-list-service";
import { validateUpload } from "../../../src/modules/documents/file-validation";
import { changeInvoicePayment } from "../../../src/modules/invoices/invoice-payment-service";
import { updateInvoiceDraft } from "../../../src/modules/invoices/invoice-review-service";
import { approveInvoice, getInvoice, type Invoice } from "../../../src/modules/invoices/invoice-service";
import { createMovement } from "../../../src/modules/accounting/money-service";
import { createPurchaseOpenItemSource, createUnpaidSuppliersCheck, confirmUnpaidSuppliers } from "../../../src/modules/purchases/open-items";
import { getPurchaseDetail, listContactInvoices, listContacts, listOtherDocuments, mergeContacts, saveInvoiceLines, updateContact } from "../../../src/modules/purchases/purchases-service";
import { listSupplierInvoices } from "../../../src/modules/purchases/supplier-invoices";
import { normalizeContactName } from "../../../src/modules/purchases/repository";
import { penceRuleAt } from "../../../src/modules/rules/rules";
import { purchasesFixture, type PersistenceModeName, type PurchasesFixture } from "../../helpers/synthetic/purchases";

// Synthetic books only: invented suppliers, amounts and dates.
const SOLID = { supplier: 0.95, invoiceNumber: 0.95 };

describe.each<PersistenceModeName>(["memory", "postgres"])("purchases in %s mode", (mode) => {
  const opened: PurchasesFixture[] = [];
  const open = async () => {
    const fixture = await purchasesFixture(mode);
    opened.push(fixture);
    return fixture;
  };
  afterEach(async () => {
    while (opened.length) await opened.pop()!.close();
  });

  const lineSet = (net: string, gst: string, confidence = 0.9) => ({ net, gst, confidence, description: "Item" });
  const money = (invoice: Invoice) => Math.round(Number(invoice.total) * 100);

  async function addSupplier(f: PurchasesFixture, name: string, defaults: { treatment?: "standard"; withAccount?: boolean } = {}) {
    const now = new Date().toISOString();
    return f.context.purchasesRepository.createContact({
      id: `contact-${name}`.replace(/\s+/g, "-"), businessId: f.businessId, name, normalizedName: normalizeContactName(name), kind: "supplier", email: null, gstNumber: null,
      defaultHeadingId: f.headings.fuel, defaultGstTreatment: defaults.treatment ?? "standard", defaultMoneyAccountId: defaults.withAccount ? f.bankAccountId : null,
      mergedIntoId: null, isActive: true, createdAt: now, updatedAt: now,
    });
  }

  it("reads two lines into an invoice with two stored lines, each with a confidence, and a total of 10500", async () => {
    const f = await open();
    const invoice = await f.read({
      fields: { total: "105.00", subtotal: "100.00", taxAmount: "5.00" },
      lines: [lineSet("60.00", "3.00", 0.9), lineSet("40.00", "2.00", 0.8)],
    });
    const lines = await f.context.purchasesRepository.listInvoiceLines(f.businessId, invoice.id);
    expect(lines).toHaveLength(2);
    expect(lines.map((line) => line.confidence)).toEqual([0.9, 0.8]);
    expect(lines.map((line) => [line.netPence, line.gstPence])).toEqual([[6000, 300], [4000, 200]]);
    expect(lines.reduce((sum, line) => sum + line.netPence + line.gstPence, 0)).toBe(10500);
    expect(money(invoice)).toBe(10500);
  });

  it("puts a penny of difference between line GST and document GST on the larger line, and the codings add up to the gross (Review Focus 4)", async () => {
    const f = await open();
    f.setRegistered(true);
    await addSupplier(f, "Penny Plant Hire");
    const invoice = await f.read({
      fields: { supplier: "Penny Plant Hire", total: "104.80", subtotal: "99.80", taxAmount: "5.00" },
      lines: [lineSet("50.00", "2.50"), lineSet("49.80", "2.49")],
      supplierGstNumber: { value: "12345", confidence: 0.9 },
    });
    const lines = await f.context.purchasesRepository.listInvoiceLines(f.businessId, invoice.id);
    // 250 + 249 = 499 against a document GST of 500: the extra penny goes on the 5000 line.
    expect(lines.map((line) => line.gstPence)).toEqual([251, 249]);
    const coding = await f.context.invoiceCodingRepository.list(f.businessId, invoice.id);
    expect(coding).toEqual([{ headingId: f.headings.fuel, amount: "104.80", gstTreatment: "standard", gstAmount: "5.00" }]);
    expect((await getPurchaseDetail(invoice.id, f.ownerId, f.deps)).reasons).toEqual([]);
  });

  it("sends lines that are more than rounding away from the document to review and refuses approval until resolved", async () => {
    const f = await open();
    const invoice = await f.read({
      confidence: SOLID, fields: { total: "110.00", subtotal: "105.00", taxAmount: "5.00" },
      lines: [lineSet("60.00", "3.00"), lineSet("40.00", "2.00")],
    });
    expect(invoice.reviewState).toBe("needs_review");
    await updateInvoiceDraft({ invoiceId: invoice.id, fields: { supplier: "Total Tools" }, coding: [{ headingId: f.headings.fuel, amount: "110.00" }] }, f.ownerId, f.deps);
    expect((await getPurchaseDetail(invoice.id, f.ownerId, f.deps)).reasons).toEqual(["lines_total_mismatch"]);
    await expect(approveInvoice(invoice.id, f.ownerId, f.deps, { status: "unpaid" })).rejects.toMatchObject({ code: "LINES_TOTAL_MISMATCH" });
    // The owner settles it by keeping the document total and dropping the lines.
    await saveInvoiceLines(invoice.id, [], f.ownerId, f.deps);
    await expect(approveInvoice(invoice.id, f.ownerId, f.deps, { status: "unpaid" })).resolves.toMatchObject({ reviewState: "approved" });
  });

  it("teaches the next document from the same supplier its category, GST treatment and account, and still needs approval", async () => {
    const f = await open();
    const first = await f.read({ fields: { supplier: "Memory Motors", total: "120.00", subtotal: "100.00", taxAmount: "20.00" } });
    await updateInvoiceDraft({ invoiceId: first.id, fields: { supplier: "Memory Motors", invoiceNumber: "MM-1" }, coding: [{ headingId: f.headings.rent, amount: "120.00", gstTreatment: "standard" }] }, f.ownerId, f.deps);
    await approveInvoice(first.id, f.ownerId, f.deps, { status: "paid", accountId: f.bankAccountId, paidOn: "2026-08-12", amountDebited: "120.00" });

    const second = await f.read({ fields: { supplier: "memory  motors", total: "80.00", subtotal: "66.67", taxAmount: "13.33" } });
    expect(await f.context.invoiceCodingRepository.list(f.businessId, second.id)).toEqual([{ headingId: f.headings.rent, amount: "80.00", gstTreatment: "standard", gstAmount: "0.00" }]);
    const detail = await getPurchaseDetail(second.id, f.ownerId, f.deps);
    expect(detail.contact).toMatchObject({ name: "Memory Motors", defaultHeadingId: f.headings.rent, defaultGstTreatment: "standard", defaultMoneyAccountId: f.bankAccountId });
    expect(second.reviewState).not.toBe("approved");
    expect(second.contactId).toBe(first.contactId);
    // An owner's own default is not overwritten by what a later invoice was coded to.
    await updateContact(f.businessId, detail.contact!.id, { defaultHeadingId: f.headings.fuel }, f.ownerId, f.deps);
    await updateInvoiceDraft({ invoiceId: second.id, fields: { supplier: "Memory Motors", invoiceNumber: "MM-2" }, coding: [{ headingId: f.headings.phone, amount: "80.00", gstTreatment: "standard" }] }, f.ownerId, f.deps);
    await approveInvoice(second.id, f.ownerId, f.deps, { status: "unpaid" });
    expect((await listContacts(f.businessId, f.ownerId, f.deps))[0]).toMatchObject({ defaultHeadingId: f.headings.fuel });
  });

  it("lists each supplier once with its invoices and what is still owed, after a merge too", async () => {
    const f = await open();
    const bill = async (supplier: string, total: string, number: string, paid = false) => {
      const invoice = await f.read({ fields: { supplier, total, subtotal: total, taxAmount: "0.00" } });
      await updateInvoiceDraft({ invoiceId: invoice.id, fields: { supplier, invoiceNumber: number }, coding: [{ headingId: f.headings.fuel, amount: total }] }, f.ownerId, f.deps);
      await approveInvoice(invoice.id, f.ownerId, f.deps, paid ? { status: "paid", accountId: f.bankAccountId, paidOn: "2026-08-12", amountDebited: total } : { status: "unpaid" });
      return invoice.id;
    };
    const rows = async () => (await listSupplierInvoices(f.businessId, f.ownerId, { tenancyRepository: f.context.tenancyRepository, purchases: f.context.purchasesRepository, invoices: f.context.invoiceRepository, bank: f.context.bankRepository, money: f.context.moneyRepository }))
      .map((row) => [row.contact.name, row.invoices.length, row.unpaidPence]);
    await bill("Quay Paper", "30.00", "Q-1", true);
    await bill("Quay Paper", "40.00", "Q-2");
    await bill("Quay Papers Ltd", "26.00", "Q-3");
    expect(await rows()).toEqual([["Quay Paper", 2, 4000], ["Quay Papers Ltd", 1, 2600]]);
    const contacts = await listContacts(f.businessId, f.ownerId, f.deps);
    const idOf = (name: string) => contacts.find((contact) => contact.name === name)!.id;
    await mergeContacts(f.businessId, idOf("Quay Papers Ltd"), idOf("Quay Paper"), f.ownerId, f.deps);
    expect(await rows()).toEqual([["Quay Paper", 3, 6600]]);
  });

  it("asks for the supplier GST number when input GST is claimed above the simplified invoice limit, and not at or below it (GST-2)", async () => {
    const f = await open();
    f.setRegistered(true);
    const limit = await penceRuleAt("gst.simplified_invoice_limit", "2026-08-01");
    expect(limit).toBe(25000);
    await addSupplier(f, "Evidence Energy");
    const read = (total: string, gstNumber?: string) => f.read({
      confidence: SOLID, fields: { supplier: "Evidence Energy", total, subtotal: null, taxAmount: ((Number(total) * 5) / 105).toFixed(2) },
      ...(gstNumber ? { supplierGstNumber: { value: gstNumber, confidence: 0.9 } } : {}),
    });

    const above = await read("250.01");
    expect(above.reviewState).toBe("needs_review");
    expect((await getPurchaseDetail(above.id, f.ownerId, f.deps)).reasons).toEqual(["supplier_gst_number_missing"]);
    await expect(approveInvoice(above.id, f.ownerId, f.deps, { status: "unpaid" })).rejects.toMatchObject({ code: "INPUT_GST_EVIDENCE_MISSING" });

    const atLimit = await read("250.00");
    expect((await getPurchaseDetail(atLimit.id, f.ownerId, f.deps)).reasons).toEqual([]);
    await expect(approveInvoice(atLimit.id, f.ownerId, f.deps, { status: "unpaid" })).resolves.toMatchObject({ reviewState: "approved" });

    const withNumber = await read("400.00", "JE12345");
    expect(withNumber.supplierGstNumber).toBe("JE12345");
    await expect(approveInvoice(withNumber.id, f.ownerId, f.deps, { status: "unpaid" })).resolves.toMatchObject({ reviewState: "approved" });
  });

  it("does not ask an unregistered business for a GST number or a treatment", async () => {
    const f = await open();
    const invoice = await f.read({ confidence: SOLID, fields: { total: "900.00", subtotal: "750.00", taxAmount: "150.00" } });
    await updateInvoiceDraft({ invoiceId: invoice.id, coding: [{ headingId: f.headings.fuel, amount: "900.00" }] }, f.ownerId, f.deps);
    await expect(approveInvoice(invoice.id, f.ownerId, f.deps, { status: "unpaid" })).resolves.toMatchObject({ reviewState: "approved" });
  });

  describe("settling an approved invoice from the bank", () => {
    async function unpaidInvoice(f: PurchasesFixture) {
      const invoice = await f.read({ confidence: SOLID, fields: { supplier: "Settle Supplies", total: "100.00", subtotal: "100.00", taxAmount: "0.00" } });
      await updateInvoiceDraft({ invoiceId: invoice.id, coding: [{ headingId: f.headings.fuel, amount: "100.00" }] }, f.ownerId, f.deps);
      await approveInvoice(invoice.id, f.ownerId, f.deps, { status: "unpaid" });
      const movement = async (date: string, amount: string) => (await createMovement(f.businessId, { accountId: f.bankAccountId, date, amount, narrative: "Settle Supplies", headingId: f.headings.fuel }, f.ownerId, { tenancyRepository: f.deps.tenancyRepository, money: f.deps.money, headings: f.deps.headings, ledger: f.deps.ledger })).id;
      const source = createPurchaseOpenItemSource(() => ({ invoices: f.context.invoiceRepository, allocations: f.allocations, money: f.context.moneyRepository, purchases: f.context.purchasesRepository }));
      const allocate = async (date: string, amountPence: number) => f.allocations.add({ movementId: await movement(date, `-${(amountPence / 100).toFixed(2)}`), source: "purchase_invoice", itemId: invoice.id, account: "trade_creditors", amountPence: -amountPence, date });
      return { invoice, source, allocate };
    }
    const status = async (f: PurchasesFixture, id: string) => (await f.context.invoiceRepository.findById(id as never))!;

    it("keeps an invoice unpaid at 6000 of 10000, then marks it paid with the last allocation's account and date at 10000 (Review Focus 5)", async () => {
      const f = await open();
      const { invoice, source, allocate } = await unpaidInvoice(f);
      expect(await source.list(f.businessId)).toEqual([expect.objectContaining({ id: invoice.id, account: "trade_creditors", outstandingPence: -10000, contactName: "Settle Supplies", contactId: invoice.contactId })]);

      await allocate("2026-08-20", 6000);
      await source.settled(f.businessId, invoice.id, 6000, "2026-08-20");
      expect(await status(f, invoice.id)).toMatchObject({ paymentStatus: "unpaid", paidAccountId: null, paidOn: null, amountDebited: null });
      expect((await source.list(f.businessId))[0].outstandingPence).toBe(-4000);

      await allocate("2026-09-10", 4000);
      await source.settled(f.businessId, invoice.id, 10000, "2026-09-10");
      const paid = await status(f, invoice.id);
      expect(paid).toMatchObject({ paymentStatus: "paid", paidAccountId: f.bankAccountId, paidOn: "2026-09-10", amountDebited: "100.00" });
      expect(await source.list(f.businessId)).toEqual([]);
      // The year-end view: at the end of August the part paid in September is still owed.
      expect((await source.list(f.businessId, "2026-08-31"))[0].outstandingPence).toBe(-4000);
      expect(await source.list(f.businessId, "2026-09-30")).toEqual([]);

      // Calling again with the same total changes nothing.
      await source.settled(f.businessId, invoice.id, 10000, "2026-09-10");
      expect((await status(f, invoice.id)).updatedAt).toBe(paid.updatedAt);
      // A lower total later puts a payment that only the allocations made back to unpaid.
      await source.settled(f.businessId, invoice.id, 6000, "2026-08-20");
      expect(await status(f, invoice.id)).toMatchObject({ paymentStatus: "unpaid", paidAccountId: null, paidOn: null, amountDebited: null });
    });

    it("writes no movement of its own: the bank line already exists", async () => {
      const f = await open();
      const { invoice, source, allocate } = await unpaidInvoice(f);
      await allocate("2026-08-20", 10000);
      const before = (await f.context.moneyRepository.listMovements(f.businessId, f.yearId)).length;
      await source.settled(f.businessId, invoice.id, 10000, "2026-08-20");
      expect((await f.context.moneyRepository.listMovements(f.businessId, f.yearId)).length).toBe(before);
    });

    it("lists the unpaid supplier invoices for the year-end check until the owner confirms them", async () => {
      const f = await open();
      await unpaidInvoice(f);
      const check = createUnpaidSuppliersCheck(() => ({ invoices: f.context.invoiceRepository, tenancy: f.context.tenancyRepository }));
      const range = { from: "2026-01-01", to: "2026-08-31" };
      expect(await check.run(f.businessId, range)).toMatchObject({ status: "open" });
      await confirmUnpaidSuppliers(f.context.tenancyRepository, f.businessId, range, f.ownerId);
      expect(await check.run(f.businessId, range)).toMatchObject({ status: "done" });
    });
  });

  it("refuses to change the payment of an invoice paid in a locked period, and nothing changes", async () => {
    const f = await open();
    const invoice = await f.read({ confidence: SOLID, fields: { total: "120.00", subtotal: "100.00", taxAmount: "20.00" } });
    await updateInvoiceDraft({ invoiceId: invoice.id, coding: [{ headingId: f.headings.fuel, amount: "120.00" }] }, f.ownerId, f.deps);
    await approveInvoice(invoice.id, f.ownerId, f.deps, { status: "paid", accountId: f.bankAccountId, paidOn: "2026-01-15", amountDebited: "120.00" });
    await f.lock("2026-01-01", "2026-01-31");

    await expect(changeInvoicePayment(invoice.id, f.ownerId, { status: "unpaid" }, f.deps)).rejects.toMatchObject({ code: "PERIOD_LOCKED" });
    expect(await f.context.invoiceRepository.findById(invoice.id)).toMatchObject({ paymentStatus: "paid", paidOn: "2026-01-15", paidAccountId: f.bankAccountId });
    expect(await f.context.moneyRepository.listInvoiceMovements(f.businessId, invoice.id)).toHaveLength(1);
  });

  it("merges two spellings: both names' invoices list under one contact, later documents find it, and an audit event is written", async () => {
    const f = await open();
    const a = await f.read({ fields: { supplier: "Harbour Fuels" } });
    const b = await f.read({ fields: { supplier: "Harbour Fuels Ltd" } });
    expect(a.contactId).not.toBe(b.contactId);

    const survivor = await mergeContacts(f.businessId, b.contactId!, a.contactId!, f.ownerId, f.deps);
    expect(survivor.id).toBe(a.contactId);
    expect((await listContactInvoices(f.businessId, a.contactId!, f.ownerId, f.deps)).map((invoice) => invoice.id).sort()).toEqual([a.id, b.id].sort());
    expect((await listContactInvoices(f.businessId, b.contactId!, f.ownerId, f.deps)).map((invoice) => invoice.id).sort()).toEqual([a.id, b.id].sort());
    expect(await listContacts(f.businessId, f.ownerId, f.deps)).toHaveLength(1);

    const later = await f.read({ fields: { supplier: "HARBOUR FUELS LTD" } });
    expect(later.contactId).toBe(a.contactId);
    const audit = await f.context.tenancyRepository.listAuditEvents(f.businessId);
    expect(audit.filter((event) => event.type === "contact_merged")).toEqual([expect.objectContaining({ entityId: b.contactId })]);
  });

  it("a change to a contact leaves a trace that says which details, not what they say; saving the same does not", async () => {
    const f = await open();
    const { contactId } = await f.read({ fields: { supplier: "Harbour Fuels" } });
    await updateContact(f.businessId, contactId!, { email: "new-address@example.test", name: "Harbour Fuels" }, f.ownerId, f.deps);
    await updateContact(f.businessId, contactId!, { email: "new-address@example.test" }, f.ownerId, f.deps);
    const changes = (await f.context.tenancyRepository.listAuditEvents(f.businessId)).filter((event) => event.type === "contact_changed");
    expect(changes).toEqual([expect.objectContaining({ entityId: contactId, metadata: { fields: ["email"] } })]);
    expect(JSON.stringify(changes)).not.toContain("new-address");
  });

  it("moves an invoice to the supplier its name is corrected to, and approval teaches that supplier, not the misread one", async () => {
    const f = await open();
    const misread = await f.read({ fields: { supplier: "Harbour Fue1s", total: "120.00", subtotal: "100.00", taxAmount: "20.00" } });
    const corrected = await updateInvoiceDraft({ invoiceId: misread.id, fields: { supplier: "Harbour Fuels", invoiceNumber: "HF-1" }, coding: [{ headingId: f.headings.fuel, amount: "120.00", gstTreatment: "standard" }] }, f.ownerId, f.deps);
    expect(corrected.contactId).toBeTruthy();
    expect(corrected.contactId).not.toBe(misread.contactId);
    // The same supplier written another way is still the same contact.
    const respelled = await updateInvoiceDraft({ invoiceId: misread.id, fields: { supplier: "harbour  fuels" } }, f.ownerId, f.deps);
    expect(respelled.contactId).toBe(corrected.contactId);

    await approveInvoice(misread.id, f.ownerId, f.deps, { status: "unpaid" });
    const contacts = await listContacts(f.businessId, f.ownerId, f.deps);
    expect(contacts.find((contact) => contact.name === "Harbour Fuels")).toMatchObject({ id: corrected.contactId, defaultHeadingId: f.headings.fuel });
    expect(contacts.find((contact) => contact.name === "Harbour Fue1s")).toMatchObject({ defaultHeadingId: null });
    expect((await listContactInvoices(f.businessId, corrected.contactId!, f.ownerId, f.deps)).map((invoice) => invoice.id)).toEqual([misread.id]);
  });

  it("keeps on an invoice only the GST number printed on its document; the supplier's own number is looked up when the invoice is checked", async () => {
    const f = await open();
    f.setRegistered(true);
    const supplier = await addSupplier(f, "Alpha Marine");
    const unnumbered = () => f.read({ confidence: SOLID, fields: { supplier: "Alpha Marine", total: "400.00", subtotal: "380.95", taxAmount: "19.05" } });

    // No number on the document or on the supplier: the invoice waits, and the Suppliers page is the way out.
    const waiting = await unnumbered();
    expect((await getPurchaseDetail(waiting.id, f.ownerId, f.deps)).reasons).toEqual(["supplier_gst_number_missing"]);
    await updateContact(f.businessId, supplier.id, { gstNumber: "JE11111" }, f.ownerId, f.deps);
    expect((await getPurchaseDetail(waiting.id, f.ownerId, f.deps)).reasons).toEqual([]);
    await expect(approveInvoice(waiting.id, f.ownerId, f.deps, { status: "unpaid" })).resolves.toMatchObject({ reviewState: "approved" });

    // A later document without a number is covered by the supplier's, and does not copy it.
    const covered = await unnumbered();
    expect(covered.supplierGstNumber ?? null).toBeNull();
    expect((await getPurchaseDetail(covered.id, f.ownerId, f.deps)).reasons).toEqual([]);

    // Corrected to another supplier, it is not covered by the first supplier's number any more.
    const corrected = await updateInvoiceDraft({ invoiceId: covered.id, fields: { supplier: "Beta Chandlery", invoiceNumber: "BC-1" }, coding: [{ headingId: f.headings.fuel, amount: "400.00", gstTreatment: "standard" }] }, f.ownerId, f.deps);
    expect(corrected.supplierGstNumber ?? null).toBeNull();
    expect((await getPurchaseDetail(covered.id, f.ownerId, f.deps)).reasons).toEqual(["supplier_gst_number_missing"]);
    await expect(approveInvoice(covered.id, f.ownerId, f.deps, { status: "unpaid" })).rejects.toMatchObject({ code: "INPUT_GST_EVIDENCE_MISSING" });

    // A number printed on the document goes with the invoice to the corrected supplier.
    const printed = await f.read({ confidence: SOLID, fields: { supplier: "Quay Mot0rs", total: "400.00", subtotal: "380.95", taxAmount: "19.05" }, supplierGstNumber: { value: "JE22222", confidence: 0.9 } });
    const moved = await updateInvoiceDraft({ invoiceId: printed.id, fields: { supplier: "Quay Motors" } }, f.ownerId, f.deps);
    expect(moved.supplierGstNumber).toBe("JE22222");

    const contacts = await listContacts(f.businessId, f.ownerId, f.deps);
    expect(contacts.find((contact) => contact.name === "Alpha Marine")).toMatchObject({ gstNumber: "JE11111" });
    expect(contacts.find((contact) => contact.name === "Beta Chandlery")).toMatchObject({ gstNumber: null });
    expect(contacts.find((contact) => contact.name === "Quay Motors")).toMatchObject({ gstNumber: "JE22222" });
  });

  it("writes on an approved invoice the supplier GST number that covered it, so a later change to the supplier leaves the books as approved", async () => {
    const f = await open();
    f.setRegistered(true);
    const supplier = await addSupplier(f, "Gamma Rigging");
    await updateContact(f.businessId, supplier.id, { gstNumber: "JE11111" }, f.ownerId, f.deps);
    const invoice = await f.read({ confidence: SOLID, fields: { supplier: "Gamma Rigging", total: "400.00", subtotal: "380.95", taxAmount: "19.05" } });
    expect(invoice.supplierGstNumber ?? null).toBeNull();

    await expect(approveInvoice(invoice.id, f.ownerId, f.deps, { status: "unpaid" })).resolves.toMatchObject({ supplierGstNumber: "JE11111" });
    await updateContact(f.businessId, supplier.id, { gstNumber: "JE99999" }, f.ownerId, f.deps);
    expect((await getInvoice(invoice.id, f.ownerId, f.deps)).supplierGstNumber).toBe("JE11111");

    // A number printed on the document is the one that stays, whatever the supplier's says.
    const printed = await f.read({ confidence: SOLID, fields: { supplier: "Gamma Rigging", total: "400.00", subtotal: "380.95", taxAmount: "19.05" }, supplierGstNumber: { value: "JE33333", confidence: 0.9 } });
    await expect(approveInvoice(printed.id, f.ownerId, f.deps, { status: "unpaid" })).resolves.toMatchObject({ supplierGstNumber: "JE33333" });
    expect((await listContacts(f.businessId, f.ownerId, f.deps)).find((contact) => contact.name === "Gamma Rigging")).toMatchObject({ gstNumber: "JE99999" });
  });

  it("looks up the supplier's GST number through a merge, and an invoice with no contact gets one on its next save", async () => {
    const f = await open();
    f.setRegistered(true);
    const old = await addSupplier(f, "Gamma Gas");
    const kept = await addSupplier(f, "Gamma Gas Ltd");
    await updateContact(f.businessId, kept.id, { gstNumber: "JE33333" }, f.ownerId, f.deps);
    const invoice = await f.read({ confidence: SOLID, fields: { supplier: "Gamma Gas", total: "400.00", subtotal: "380.95", taxAmount: "19.05" } });
    expect((await getPurchaseDetail(invoice.id, f.ownerId, f.deps)).reasons).toEqual(["supplier_gst_number_missing"]);
    await mergeContacts(f.businessId, old.id, kept.id, f.ownerId, f.deps);
    expect((await getPurchaseDetail(invoice.id, f.ownerId, f.deps)).reasons).toEqual([]);

    // An invoice stored before contacts existed: no contact, so nothing covers it until a save links it by its supplier name.
    const stored = (await f.context.invoiceRepository.findById(invoice.id))!;
    const unlinked = await f.context.invoiceRepository.updateIfUnchanged({ ...stored, contactId: null, updatedAt: new Date().toISOString() }, stored.reviewState, stored.updatedAt);
    expect(unlinked.contactId ?? null).toBeNull();
    expect((await getPurchaseDetail(invoice.id, f.ownerId, f.deps)).reasons).toEqual(["supplier_gst_number_missing"]);
    const saved = await updateInvoiceDraft({ invoiceId: invoice.id, fields: { notes: "Checked" } }, f.ownerId, f.deps);
    expect(saved.contactId).toBe(kept.id);
    expect((await getPurchaseDetail(invoice.id, f.ownerId, f.deps)).reasons).toEqual([]);
  });

  it("stores a loan agreement with a type and a year under the business's other documents, never read as an invoice", async () => {
    const f = await open();
    const data = new TextEncoder().encode("%PDF-1.7\n% loan agreement\n1 0 obj\n<<>>\nendobj\nstartxref\n0\n%%EOF\n");
    const upload = validateUpload({ name: "loan-agreement.pdf", mimeType: "application/pdf", sizeBytes: data.length, data });
    const document = await createDocument({ businessId: f.businessId, upload, other: { type: "loan", year: 2026 } }, f.ownerId, {
      tenancyRepository: f.deps.tenancyRepository, documentRepository: f.deps.documentRepository, storage: f.context.storage,
    });
    expect(document).toMatchObject({ documentType: "loan", documentYear: 2026 });
    const others = await listOtherDocuments(f.businessId, f.ownerId, { year: 2026 }, f.deps);
    expect(others.map((item) => item.id)).toEqual([document.id]);
    expect(await listOtherDocuments(f.businessId, f.ownerId, { year: 2025 }, f.deps)).toEqual([]);
    expect((await listDocuments(f.businessId, f.ownerId, { tenancyRepository: f.deps.tenancyRepository, documentRepository: f.deps.documentRepository, invoices: f.context.invoiceRepository })).map((item) => item.id)).not.toContain(document.id);
  });
});
