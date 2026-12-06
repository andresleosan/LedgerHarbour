import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { createHeadingRepository, importHeadings, listHeadings, type HeadingRepository, type TemplateHeadingInput } from "../../../src/modules/accounting/heading-service";
import { createMoneyRepository, type InMemoryMoneyRepository } from "../../../src/modules/accounting/money-repository";
import {
  createFinancialYear,
  createMoneyAccount,
  createMovement,
  createTransfer,
  deleteMovement,
  listMovements,
  updateMovement,
  type MoneyDependencies,
} from "../../../src/modules/accounting/money-service";
import { importStatement } from "../../../src/modules/accounting/statement-import-service";
import { createTemplateRepository } from "../../../src/modules/accounting/template-service";
import { createDocumentRepository } from "../../../src/modules/documents/document-service";
import { createInvoiceCodingRepository } from "../../../src/modules/invoices/invoice-coding-repository";
import { changeInvoicePayment, voidInvoice } from "../../../src/modules/invoices/invoice-payment-service";
import { approveInvoice, createInvoiceRepository, type InMemoryInvoiceRepository, type Invoice, type InvoiceDependencies } from "../../../src/modules/invoices/invoice-service";
import type { DocumentId, InvoiceId } from "../../../src/modules/invoices/ocr-provider";
import { createMemoryLedgerStore } from "../../../src/modules/ledger/memory-ledger-store";
import type { LedgerStore } from "../../../src/modules/ledger/contract";
import { registration as profileRegistration } from "../../../src/modules/profile/registration";
import { registration as ledgerRegistration } from "../../../src/modules/ledger/registration";
import { registration as purchasesRegistration } from "../../../src/modules/purchases/registration";
import { registration as bankRegistration } from "../../../src/modules/bank/registration";
import { registration as salesRegistration } from "../../../src/modules/sales/registration";
import { registration as gstRegistration } from "../../../src/modules/gst/registration";
import { registration as yearendRegistration } from "../../../src/modules/yearend/registration";
import { registration as reportsRegistration } from "../../../src/modules/reports/registration";
import { registration as payrollRegistration } from "../../../src/modules/payroll/registration";
import { registration as filingsRegistration } from "../../../src/modules/filings/registration";
import { registration as experienceRegistration } from "../../../src/modules/experience/registration";
import { overrideEventHandlers, type DomainEvent } from "../../../src/modules/registry/contract";
import { composeRegistrations, REGISTRATIONS } from "../../../src/modules/registry/index";
import { createInMemoryOnboardingRepository, type MemoryOnboardingRepository } from "../../../src/modules/tenancy/business-service";
import type { BusinessId, UserId } from "../../../src/modules/tenancy/types";
import type { AccountSheet } from "../../../src/modules/workbook/template-profile";
import { createApprovedBusiness } from "../../helpers/business-fixtures";

// Synthetic books only: invented payees, dates and amounts.
const owner = "events-owner" as UserId;
const now = "2026-01-01T00:00:00.000Z";
const headingInputs: TemplateHeadingInput[] = [
  { position: 1, templateValue: "Sales", valueType: "text", group: "income", order: 1, blockedReason: null },
  { position: 2, templateValue: "Fuel", valueType: "text", group: "expenses", order: 2, blockedReason: null },
  { position: 3, templateValue: "Transfers", valueType: "text", group: "assets", order: 3, blockedReason: null },
];
const confident = { supplier: 1, invoiceNumber: 1, invoiceDate: 1, dueDate: 1, subtotal: 1, taxAmount: 1, total: 1, currencyReference: 1, expenseCategoryReference: 1, notes: 1 };

describe("events after the save and the period lock before it", () => {
  let tenancy: MemoryOnboardingRepository;
  let money: InMemoryMoneyRepository;
  let headings: HeadingRepository;
  let invoices: InMemoryInvoiceRepository;
  let documents: ReturnType<typeof createDocumentRepository>;
  let ledger: LedgerStore;
  let businessId: BusinessId;
  let moneyDeps: MoneyDependencies;
  let invoiceDeps: InvoiceDependencies;
  let yearId: string;
  let bankId: string;
  let cashId: string;
  let fuelId: string;
  let transfersId: string;
  let events: DomainEvent[];

  const record = async (event: DomainEvent) => {
    events.push(event);
  };
  const bankBalance = async () => (await listMovements(businessId, { yearId }, owner, moneyDeps)).filter((movement) => movement.moneyAccountId === bankId).reduce((sum, movement) => sum + Math.round(Number(movement.amount) * 100), 0);

  async function seedInvoice(id: string): Promise<Invoice> {
    await documents.create({ id: `document-${id}`, businessId, uploaderId: owner, privateObjectKey: `private/${id}`, originalFileName: `${id}.pdf`, originalMimeType: "application/pdf", originalSizeBytes: 4, checksum: `checksum-${id}`, status: "needs_review", createdAt: now });
    const invoice = await invoices.create({
      id: id as InvoiceId, businessId, documentId: `document-${id}` as DocumentId, supplier: "Acme Fuel Ltd", invoiceNumber: `INV-${id}`, invoiceDate: "2026-02-11",
      dueDate: null, subtotal: "100.00", taxAmount: "20.00", total: "120.00", currencyReference: "GBP", expenseCategoryReference: null, notes: null,
      confidenceData: { ...confident }, reviewState: "needs_review", createdAt: now, updatedAt: now,
    });
    await invoiceDeps.codings!.replace(businessId, invoice.id, [{ headingId: fuelId, amount: "120.00" }], now);
    return invoice;
  }

  beforeEach(async () => {
    tenancy = createInMemoryOnboardingRepository();
    money = createMoneyRepository();
    headings = createHeadingRepository();
    invoices = createInvoiceRepository();
    documents = createDocumentRepository();
    ledger = createMemoryLedgerStore();
    events = [];
    const templates = createTemplateRepository();
    businessId = (await createApprovedBusiness(tenancy, "Events Books", owner)).id;
    await importHeadings(businessId, headingInputs, owner, { tenancyRepository: tenancy, headings });
    const [, fuel, transfers] = await listHeadings(businessId, owner, { tenancyRepository: tenancy, headings });
    fuelId = fuel.id;
    transfersId = transfers.id;
    await templates.upsert({
      id: "template-1", businessId, privateObjectKey: "key", originalFileName: "Accounts.xlsx", sizeBytes: 1, checksum: "a".repeat(64),
      profile: { sheets: ["Main Bank", "Cash"].map((name) => ({ name }) as AccountSheet), defects: [] }, uploadedBy: owner, createdAt: now, updatedAt: now,
    });
    moneyDeps = { tenancyRepository: tenancy, money, headings, templates, ledger };
    await createFinancialYear(businessId, { startDate: "2026-01-01", endDate: "2026-12-31" }, owner, moneyDeps);
    yearId = (await money.listYears(businessId))[0].id;
    bankId = (await createMoneyAccount(businessId, { name: "Main bank", kind: "bank", sheetName: "Main Bank" }, owner, moneyDeps)).id;
    cashId = (await createMoneyAccount(businessId, { name: "Till", kind: "cash", sheetName: "Cash" }, owner, moneyDeps)).id;
    invoiceDeps = { tenancyRepository: tenancy, documentRepository: documents, invoices, headings, codings: createInvoiceCodingRepository(invoices), money, ledger };
    overrideEventHandlers([record]);
  });

  afterEach(() => overrideEventHandlers(null));

  const manual = (date: string, amount = "-12.00") => createMovement(businessId, { accountId: bankId, date, amount, narrative: "Fuel", headingId: fuelId }, owner, moneyDeps);

  it("composes eleven registrations in registration order", () => {
    expect(REGISTRATIONS).toEqual([profileRegistration, ledgerRegistration, purchasesRegistration, bankRegistration, salesRegistration, gstRegistration, yearendRegistration, reportsRegistration, payrollRegistration, filingsRegistration, experienceRegistration]);
    const composed = composeRegistrations(REGISTRATIONS);
    expect(composed.eventHandlers).toEqual(REGISTRATIONS.flatMap((entry) => entry.eventHandlers));
    expect(composed.openItemSources).toEqual(REGISTRATIONS.flatMap((entry) => entry.openItemSources));
    expect(composed.closeChecks).toEqual(REGISTRATIONS.flatMap((entry) => entry.closeChecks));
    expect(composed.inboxSources).toEqual(REGISTRATIONS.flatMap((entry) => entry.inboxSources));
    expect(composed.navItems.map((item) => item.order)).toEqual([...composed.navItems.map((item) => item.order)].sort((left, right) => left - right));
  });

  describe("emit", () => {
    it("announces each existing-service event once, after the save", async () => {
      const invoice = await seedInvoice("inv-a");
      await approveInvoice(invoice.id, owner, invoiceDeps, { status: "paid", accountId: bankId, paidOn: "2026-02-12", amountDebited: "120.00" });
      expect(events).toEqual([{ kind: "invoice_approved", businessId, invoiceId: invoice.id }]);

      await changeInvoicePayment(invoice.id, owner, { status: "unpaid" }, invoiceDeps);
      expect(events.at(-1)).toEqual({ kind: "invoice_payment_changed", businessId, invoiceId: invoice.id });

      await voidInvoice(invoice.id, owner, invoiceDeps);
      expect(events.at(-1)).toEqual({ kind: "invoice_voided", businessId, invoiceId: invoice.id });
      const countAfterVoid = events.length;
      await voidInvoice(invoice.id, owner, invoiceDeps);
      expect(events).toHaveLength(countAfterVoid);

      events.length = 0;
      const movement = await manual("2026-03-01");
      expect(events).toEqual([{ kind: "movement_saved", businessId, movementId: movement.id }]);
      await updateMovement(businessId, movement.id, { amount: "-13.00" }, owner, moneyDeps);
      expect(events.at(-1)).toEqual({ kind: "movement_saved", businessId, movementId: movement.id });
      await deleteMovement(businessId, movement.id, owner, moneyDeps);
      expect(events.at(-1)).toEqual({ kind: "movement_deleted", businessId, movementId: movement.id });

      events.length = 0;
      await importStatement(businessId, { accountId: bankId, csv: "Date,Description,Amount\n2026-03-05,Card fee,-9.99" }, owner, moneyDeps);
      expect(events).toEqual([{ kind: "statement_imported", businessId, accountId: bankId, statementPeriodId: expect.stringMatching(/.+/) }]);
    });

    it("keeps the save, stores domain_event_failed and still runs the next handler when a handler throws", async () => {
      const failing = async () => {
        throw new Error("handler broke");
      };
      overrideEventHandlers([failing, record]);
      const invoice = await seedInvoice("inv-b");

      const approved = await approveInvoice(invoice.id, owner, invoiceDeps, { status: "unpaid" });

      expect(approved.reviewState).toBe("approved");
      expect(events).toEqual([{ kind: "invoice_approved", businessId, invoiceId: invoice.id }]);
      expect(tenancy.auditEvents).toContainEqual(expect.objectContaining({ type: "domain_event_failed", entityId: invoice.id, metadata: expect.objectContaining({ event: "invoice_approved" }) }));
    });

    it("announces both legs of a transfer", async () => {
      const transfer = await createTransfer(businessId, { fromAccountId: bankId, toAccountId: cashId, date: "2026-03-02", amount: "50.00", headingId: transfersId }, owner, moneyDeps);
      expect(events.map((event) => event.kind)).toEqual(["movement_saved", "movement_saved"]);
      expect(events.map((event) => (event as { movementId: string }).movementId)).toEqual([transfer.from.id, transfer.to.id]);
    });
  });

  describe("the period lock", () => {
    const lockJanuary = () => ledger.lock(businessId, { from: "2026-01-01", to: "2026-01-31", kind: "month", reason: "January closed" }, owner);

    it("refuses to create, edit and delete a movement dated in a locked month, and the balance does not move", async () => {
      const existing = await manual("2026-01-20", "-20.00");
      await lockJanuary();
      const before = await bankBalance();
      events.length = 0;

      await expect(manual("2026-01-20")).rejects.toMatchObject({ code: "PERIOD_LOCKED" });
      await expect(updateMovement(businessId, existing.id, { amount: "-99.00" }, owner, moneyDeps)).rejects.toMatchObject({ code: "PERIOD_LOCKED" });
      await expect(updateMovement(businessId, existing.id, { date: "2026-02-02" }, owner, moneyDeps)).rejects.toMatchObject({ code: "PERIOD_LOCKED" });
      await expect(deleteMovement(businessId, existing.id, owner, moneyDeps)).rejects.toMatchObject({ code: "PERIOD_LOCKED" });

      expect(await bankBalance()).toBe(before);
      expect(events).toEqual([]);
      await expect(manual("2026-02-02")).resolves.toMatchObject({ movementDate: "2026-02-02" });
    });

    it("refuses an edit that moves a movement into a locked month", async () => {
      const open = await manual("2026-02-10");
      await lockJanuary();
      await expect(updateMovement(businessId, open.id, { date: "2026-01-05" }, owner, moneyDeps)).rejects.toMatchObject({ code: "PERIOD_LOCKED" });
    });

    it("refuses to change the payment of an invoice whose payment date is in a locked month", async () => {
      const invoice = await seedInvoice("inv-c");
      await approveInvoice(invoice.id, owner, invoiceDeps, { status: "paid", accountId: bankId, paidOn: "2026-01-15", amountDebited: "120.00" });
      await lockJanuary();
      const before = await bankBalance();

      await expect(changeInvoicePayment(invoice.id, owner, { status: "unpaid" }, invoiceDeps)).rejects.toMatchObject({ code: "PERIOD_LOCKED" });

      expect(await bankBalance()).toBe(before);
      expect(await invoices.findById(invoice.id)).toMatchObject({ paymentStatus: "paid", paidOn: "2026-01-15" });
    });

    it("allows voiding an invoice that has no movement", async () => {
      const invoice = await seedInvoice("inv-d");
      await approveInvoice(invoice.id, owner, invoiceDeps, { status: "unpaid" });
      await lockJanuary();
      await expect(voidInvoice(invoice.id, owner, invoiceDeps)).resolves.toMatchObject({ voidedAt: expect.any(String) });
    });

    it("imports the open lines of a statement and reports the lines dated in a locked period as rejected", async () => {
      await lockJanuary();
      const csv = "Date,Description,Amount\n2026-01-10,Card fee,-9.99\n2026-02-10,Card fee,-9.99";
      await expect(importStatement(businessId, { accountId: bankId, csv }, owner, moneyDeps)).resolves.toMatchObject({ imported: 1, rejected: [{ line: 2, reason: "PERIOD_LOCKED" }] });
      expect((await listMovements(businessId, { yearId }, owner, moneyDeps)).map((movement) => movement.movementDate)).toEqual(["2026-02-10"]);
    });
  });
});
