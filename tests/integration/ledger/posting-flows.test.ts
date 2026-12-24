import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { createMovement, createTransfer, deleteMovement, deleteTransfer, setOpeningBalance, updateMovement } from "../../../src/modules/accounting/money-service";
import { changeInvoicePayment, voidInvoice } from "../../../src/modules/invoices/invoice-payment-service";
import { approveInvoice } from "../../../src/modules/invoices/invoice-service";
import { createLedgerCloseChecks } from "../../../src/modules/ledger/close-checks";
import { mapHeading } from "../../../src/modules/ledger/chart-service";
import { liveEntries } from "../../../src/modules/ledger/live-entries";
import { backfillLedger, handleLedgerEvent } from "../../../src/modules/ledger/ledger-posting";
import { trialBalance } from "../../../src/modules/ledger/ledger-service";
import { bankAccountKey } from "../../../src/modules/ledger/standard-chart";
import { closeSharedTestDatabase, ledgerHarness, registeredProfile, sharedTestDatabase, type LedgerHarness, type LedgerMode } from "../../helpers/synthetic/ledger";

beforeAll(async () => { await sharedTestDatabase(); }, 90_000);
afterAll(async () => { await closeSharedTestDatabase(); });

async function balance(h: LedgerHarness, account: string, to = "2026-12-31"): Promise<number> {
  return (await h.deps.ledger.balances(h.businessId, { to })).get(account) ?? 0;
}

describe.each<LedgerMode>(["memory", "postgres"])("ledger postings from today's events (%s)", (mode) => {
  it("not registered: an approved invoice of 105.00 paid from the bank leaves the creditors at nothing and the whole amount on the category", async () => {
    const h = await ledgerHarness(mode);
    try {
      const id = await h.addInvoice({ total: "105.00" });
      await approveInvoice(id, h.ownerId, h.invoiceDeps, { status: "unpaid" });
      expect(await balance(h, "trade_creditors")).toBe(-10500);
      expect(await balance(h, "expense.motor_fuel")).toBe(10500);

      await changeInvoicePayment(id, h.ownerId, { status: "paid", accountId: h.bankAccountId, paidOn: "2026-02-12", amountDebited: "105.00" }, h.invoiceDeps);
      expect(await balance(h, "trade_creditors")).toBe(0);
      expect(await balance(h, "expense.motor_fuel")).toBe(10500);
      expect(await balance(h, bankAccountKey(h.bankAccountId))).toBe(-10500);
      expect(await balance(h, "gst_control")).toBe(0);
      expect(await h.domainEventFailures()).toBe(0);
    } finally {
      await h.close();
    }
  }, 120_000);

  it("registered: the same invoice with GST 5.00 puts 100.00 on the category and 5.00 on gst_control, with the GST fields on the category line", async () => {
    const h = await ledgerHarness(mode);
    try {
      h.deps.profiles = registeredProfile();
      const id = await h.addInvoice({ total: "105.00", tax: "5.00" });
      await approveInvoice(id, h.ownerId, h.invoiceDeps, { status: "paid", accountId: h.bankAccountId, paidOn: "2026-02-12", amountDebited: "105.00" });
      expect(await balance(h, "expense.motor_fuel")).toBe(10000);
      expect(await balance(h, "gst_control")).toBe(500);
      expect(await balance(h, "trade_creditors")).toBe(0);
      const [entry] = liveEntries(await h.deps.ledger.listEntries(h.businessId, { sourceKind: "purchase_invoice", sourceId: id }));
      expect(entry.lines.find((line) => line.account === "expense.motor_fuel")).toMatchObject({ gstTreatment: "standard", gstSide: "purchase", debitPence: 10000 });
      expect(await h.domainEventFailures()).toBe(0);
    } finally {
      await h.close();
    }
  }, 120_000);

  it("registered with no GST printed on the invoice: the GST comes from the rule register", async () => {
    const h = await ledgerHarness(mode);
    try {
      h.deps.profiles = registeredProfile();
      const id = await h.addInvoice({ total: "105.00" });
      await approveInvoice(id, h.ownerId, h.invoiceDeps, { status: "unpaid" });
      expect(await balance(h, "gst_control")).toBe(500);
      expect(await balance(h, "expense.motor_fuel")).toBe(10000);
    } finally {
      await h.close();
    }
  }, 120_000);

  it("a credit note is the mirror, and an invoice paid privately is owed to the owner until the answer changes", async () => {
    const h = await ledgerHarness(mode);
    try {
      const credit = await h.addInvoice({ total: "20.00", kind: "credit_note" });
      await approveInvoice(credit, h.ownerId, h.invoiceDeps, { status: "unpaid" });
      expect(await balance(h, "expense.motor_fuel")).toBe(-2000);
      expect(await balance(h, "trade_creditors")).toBe(2000);

      const invoice = await h.addInvoice({ total: "50.00" });
      await approveInvoice(invoice, h.ownerId, h.invoiceDeps, { status: "paid_privately" });
      expect(await balance(h, "owner_capital")).toBe(-5000);
      expect(await balance(h, "trade_creditors")).toBe(2000 - 5000 + 5000);
      await changeInvoicePayment(invoice, h.ownerId, { status: "unpaid" }, h.invoiceDeps);
      expect(await balance(h, "owner_capital")).toBe(0);
      expect(await balance(h, "trade_creditors")).toBe(2000 - 5000);
      expect(await h.domainEventFailures()).toBe(0);
    } finally {
      await h.close();
    }
  }, 120_000);

  it("posts manual movements by heading, GST and suspense, and follows an edit and a delete", async () => {
    const h = await ledgerHarness(mode);
    try {
      const fuel = await createMovement(h.businessId, { accountId: h.bankAccountId, date: "2026-03-01", narrative: "Diesel", headingId: h.headings.fuel.id, amount: "-40.00" }, h.ownerId, h.moneyDeps);
      expect(await balance(h, "expense.motor_fuel")).toBe(4000);
      expect(await balance(h, bankAccountKey(h.bankAccountId))).toBe(-4000);

      await createMovement(h.businessId, { accountId: h.bankAccountId, date: "2026-03-02", narrative: "Mop", headingId: h.headings.cleaning.id, amount: "-5.00" }, h.ownerId, h.moneyDeps);
      expect(await balance(h, "suspense")).toBe(500);

      await updateMovement(h.businessId, fuel.id, { amount: "-45.00" }, h.ownerId, h.moneyDeps);
      expect(await balance(h, "expense.motor_fuel")).toBe(4500);
      const versions = await h.deps.ledger.listEntries(h.businessId, { sourceKind: "movement", sourceId: fuel.id });
      expect(versions.map((entry) => [entry.version, entry.reversesEntryId === null])).toEqual(expect.arrayContaining([[1, true], [1, false], [2, true]]));

      await deleteMovement(h.businessId, fuel.id, h.ownerId, h.moneyDeps);
      expect(await balance(h, "expense.motor_fuel")).toBe(0);
      expect(await h.domainEventFailures()).toBe(0);
    } finally {
      await h.close();
    }
  }, 120_000);

  it("splits GST off a movement when registered: money out is input GST, money in is output GST", async () => {
    const h = await ledgerHarness(mode);
    try {
      h.deps.profiles = registeredProfile();
      await createMovement(h.businessId, { accountId: h.bankAccountId, date: "2026-03-01", narrative: "Diesel", headingId: h.headings.fuel.id, amount: "-105.00" }, h.ownerId, h.moneyDeps);
      await createMovement(h.businessId, { accountId: h.bankAccountId, date: "2026-03-02", narrative: "Till", headingId: h.headings.sales.id, amount: "210.00" }, h.ownerId, h.moneyDeps);
      expect(await balance(h, "expense.motor_fuel")).toBe(10000);
      expect(await balance(h, "income.sales")).toBe(-20000);
      expect(await balance(h, "gst_control")).toBe(500 - 1000);
      const [sale] = liveEntries(await h.deps.ledger.listEntries(h.businessId, { account: "income.sales" }));
      expect(sale.lines.find((line) => line.account === "income.sales")).toMatchObject({ gstSide: "sale", gstTreatment: "standard" });
      expect(await h.domainEventFailures()).toBe(0);
    } finally {
      await h.close();
    }
  }, 120_000);

  it("posts a transfer as one entry and reverses it when the transfer is deleted", async () => {
    const h = await ledgerHarness(mode);
    try {
      const transfer = await createTransfer(h.businessId, { fromAccountId: h.bankAccountId, toAccountId: h.cashAccountId, date: "2026-03-05", amount: "30.00", headingId: h.headings.fuel.id }, h.ownerId, h.moneyDeps);
      const entries = liveEntries(await h.deps.ledger.listEntries(h.businessId, { sourceKind: "transfer" }));
      expect(entries).toHaveLength(1);
      expect(await balance(h, bankAccountKey(h.bankAccountId))).toBe(-3000);
      expect(await balance(h, bankAccountKey(h.cashAccountId))).toBe(3000);
      expect(liveEntries(await h.deps.ledger.listEntries(h.businessId, { sourceKind: "movement" }))).toHaveLength(0);
      await deleteTransfer(h.businessId, transfer.transferGroupId, h.ownerId, h.moneyDeps);
      expect(await balance(h, bankAccountKey(h.bankAccountId))).toBe(0);
      expect(await balance(h, bankAccountKey(h.cashAccountId))).toBe(0);
      expect(await h.domainEventFailures()).toBe(0);
    } finally {
      await h.close();
    }
  }, 120_000);

  it("a statement line with no heading goes to suspense, and an allocation puts it against the account the bank chose", async () => {
    const h = await ledgerHarness(mode);
    try {
      const line = (id: string, amount: string) => h.context.moneyRepository.createMovement({
        id, businessId: h.businessId, financialYearId: h.yearId, moneyAccountId: h.bankAccountId, movementDate: "2026-04-01", narrative: "Statement line", headingId: null,
        amount, origin: "statement", sourceInvoiceId: null, sourceRef: `ref-${id}`, transferGroupId: null, deletedAt: null, createdBy: h.ownerId, createdAt: "2026-04-01T00:00:00.000Z", updatedAt: "2026-04-01T00:00:00.000Z",
      });
      const plain = await line(crypto.randomUUID(), "-12.00");
      const allocated = await line(crypto.randomUUID(), "60.00");
      h.deps.allocations = {
        forItem: async () => [],
        forMovement: async (_business, movementId) => (movementId === allocated.id
          ? [{ id: "a1", movementId, source: "sales_invoice", itemId: "s1", account: "trade_debtors", amountPence: 5000, date: "2026-04-01" }]
          : []),
      };
      await handleLedgerEvent(h.deps, { kind: "movement_saved", businessId: h.businessId, movementId: plain.id });
      await handleLedgerEvent(h.deps, { kind: "movement_saved", businessId: h.businessId, movementId: allocated.id });
      expect(await balance(h, "suspense")).toBe(1200 - 1000);
      expect(await balance(h, "trade_debtors")).toBe(-5000);
      expect(await balance(h, bankAccountKey(h.bankAccountId))).toBe(-1200 + 6000);
    } finally {
      await h.close();
    }
  }, 120_000);

  it("posts a loan repayment from its stored split: capital to loans, interest to loan interest, and a removed allocation goes back to suspense", async () => {
    const h = await ledgerHarness(mode);
    try {
      const repayment = await h.context.moneyRepository.createMovement({
        id: crypto.randomUUID(), businessId: h.businessId, financialYearId: h.yearId, moneyAccountId: h.bankAccountId, movementDate: "2026-04-01", narrative: "Loan repayment", headingId: null,
        amount: "-80.00", origin: "statement", kind: "loan_repayment", sourceInvoiceId: null, sourceRef: "ref-loan", transferGroupId: null, deletedAt: null, createdBy: h.ownerId, createdAt: "2026-04-01T00:00:00.000Z", updatedAt: "2026-04-01T00:00:00.000Z",
      });
      let split = [{ account: "loans", amountPence: -7000 }, { account: "expense.loan_interest", amountPence: -1000 }];
      h.deps.allocations = {
        forItem: async () => [],
        forMovement: async (_business, movementId) => split.map((part, index) => ({ id: `l${index}`, movementId, source: "loan", itemId: "loan-1", account: part.account, amountPence: part.amountPence, date: "2026-04-01" })),
      };
      await handleLedgerEvent(h.deps, { kind: "movement_allocated", businessId: h.businessId, movementId: repayment.id });
      expect(await balance(h, "loans")).toBe(7000);
      expect(await balance(h, "expense.loan_interest")).toBe(1000);
      expect(await balance(h, bankAccountKey(h.bankAccountId))).toBe(-8000);

      split = [{ account: "loans", amountPence: -7000 }, { account: "expense.loan_interest", amountPence: 0 }];
      await handleLedgerEvent(h.deps, { kind: "movement_allocated", businessId: h.businessId, movementId: repayment.id });
      expect(await balance(h, "expense.loan_interest")).toBe(0);
      expect(await balance(h, "suspense")).toBe(1000);
      expect(await balance(h, bankAccountKey(h.bankAccountId))).toBe(-8000);
    } finally {
      await h.close();
    }
  }, 120_000);

  it("carries the opening balance of the first year into the bank account so the two agree, and the close check says when they do not", async () => {
    const h = await ledgerHarness(mode);
    try {
      const [inStep, suspenseNil] = [createLedgerCloseChecks(async () => h.deps).find((check) => check.key === "ledger_in_step")!, createLedgerCloseChecks(async () => h.deps).find((check) => check.key === "suspense_nil")!];
      const range = { from: "2026-01-01", to: "2026-12-31" };
      await setOpeningBalance(h.businessId, h.bankAccountId, h.yearId, "250.00", h.ownerId, h.moneyDeps);
      await createMovement(h.businessId, { accountId: h.bankAccountId, date: "2026-03-01", narrative: "Diesel", headingId: h.headings.fuel.id, amount: "-40.00" }, h.ownerId, h.moneyDeps);
      expect(await balance(h, bankAccountKey(h.bankAccountId))).toBe(21000);
      expect((await inStep.run(h.businessId, range)).status).toBe("done");

      // A movement the handlers never saw: the books are out of step until the update runs.
      await h.context.moneyRepository.createMovement({
        id: crypto.randomUUID(), businessId: h.businessId, financialYearId: h.yearId, moneyAccountId: h.bankAccountId, movementDate: "2026-05-01", narrative: "Unseen", headingId: h.headings.fuel.id,
        amount: "-1.00", origin: "manual", sourceInvoiceId: null, sourceRef: null, transferGroupId: null, deletedAt: null, createdBy: h.ownerId, createdAt: "2026-05-01T00:00:00.000Z", updatedAt: "2026-05-01T00:00:00.000Z",
      });
      expect((await inStep.run(h.businessId, range)).status).toBe("open");

      await createMovement(h.businessId, { accountId: h.bankAccountId, date: "2026-06-01", narrative: "Mop", headingId: h.headings.cleaning.id, amount: "-5.00" }, h.ownerId, h.moneyDeps);
      // The payment has a line of the workbook, but nobody linked that line: that is what the check says, not "give it a category".
      expect(await suspenseNil.run(h.businessId, range)).toMatchObject({ status: "open", fix: "link_headings", count: 1, detail: expect.stringContaining("not linked") });
      // Linking does not rewrite the books: the check says so until they are brought up to date.
      await mapHeading(h.businessId, h.headings.cleaning.id, "expense.premises", h.ownerId, h.deps);
      expect(await suspenseNil.run(h.businessId, range)).toMatchObject({ status: "open", fix: "books_behind" });
      await backfillLedger(h.businessId, h.deps);
      expect((await suspenseNil.run(h.businessId, range)).status).toBe("done");
    } finally {
      await h.close();
    }
  }, 120_000);

  it("voiding an invoice dated in a locked GST period writes the reversal in the open period and leaves the locked range alone", async () => {
    const h = await ledgerHarness(mode);
    try {
      h.deps.profiles = registeredProfile();
      const id = await h.addInvoice({ total: "105.00", tax: "5.00", date: "2026-02-10" });
      await approveInvoice(id, h.ownerId, h.invoiceDeps, { status: "unpaid" });
      await h.deps.ledger.lock(h.businessId, { from: "2026-01-01", to: "2026-03-31", kind: "gst_period", reason: "GST return filed" }, h.ownerId);
      const lockedBefore = await h.deps.ledger.balances(h.businessId, { to: "2026-03-31" });

      h.today.value = "2026-04-02";
      await voidInvoice(id, h.ownerId, h.invoiceDeps);

      expect(await h.deps.ledger.balances(h.businessId, { to: "2026-03-31" })).toEqual(lockedBefore);
      expect(await balance(h, "gst_control")).toBe(0);
      expect(await balance(h, "expense.motor_fuel")).toBe(0);
      const reversal = (await h.deps.ledger.listEntries(h.businessId, { sourceKind: "purchase_invoice", sourceId: id })).find((entry) => entry.reversesEntryId !== null);
      expect(reversal?.date).toBe("2026-04-02");
      expect(await h.domainEventFailures()).toBe(0);
    } finally {
      await h.close();
    }
  }, 120_000);

  it("lists the headings no account is mapped to and still sums to zero", async () => {
    const h = await ledgerHarness(mode);
    try {
      await createMovement(h.businessId, { accountId: h.bankAccountId, date: "2026-03-02", narrative: "Mop", headingId: h.headings.cleaning.id, amount: "-5.00" }, h.ownerId, h.moneyDeps);
      const result = await trialBalance(h.businessId, { from: "2026-01-01", to: "2026-12-31" }, h.ownerId, h.deps);
      expect(result.unmappedHeadings.map((heading) => heading.name)).toEqual(["Cleaning"]);
      expect(result.reduce((sum, row) => sum + row.closingPence, 0)).toBe(0);
      expect(result.reduce((sum, row) => sum + row.movementPence, 0)).toBe(0);
    } finally {
      await h.close();
    }
  }, 120_000);
});
