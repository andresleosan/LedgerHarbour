import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { createMovement, createTransfer } from "../../../src/modules/accounting/money-service";
import { approveInvoice } from "../../../src/modules/invoices/invoice-service";
import { addAccount, listChart, mapHeading, renameAccount } from "../../../src/modules/ledger/chart-service";
import { createLedgerCloseChecks, moneyAccountBalances } from "../../../src/modules/ledger/close-checks";
import { LedgerError } from "../../../src/modules/ledger/contract";
import { LedgerServiceError } from "../../../src/modules/ledger/ledger-access";
import { backfillLedger, handleLedgerEvent } from "../../../src/modules/ledger/ledger-posting";
import { listJournal, lockPeriod, recordAdjustment, trialBalance, unlockPeriod } from "../../../src/modules/ledger/ledger-service";
import { liveEntries } from "../../../src/modules/ledger/live-entries";
import { bankAccountKey } from "../../../src/modules/ledger/standard-chart";
import { overrideEventHandlers } from "../../../src/modules/registry/contract";
import { closeSharedTestDatabase, ledgerHarness, sharedTestDatabase, type LedgerMode } from "../../helpers/synthetic/ledger";

beforeAll(async () => { await sharedTestDatabase(); }, 90_000);
afterAll(async () => { await closeSharedTestDatabase(); });

describe.each<LedgerMode>(["memory", "postgres"])("ledger acceptance (%s)", (mode) => {
  it("back-fills a business that existed before the ledger: one entry per movement and approved invoice, nothing on a second run, books in step", async () => {
    const h = await ledgerHarness(mode);
    try {
      overrideEventHandlers([]); // the data below predates the ledger: no handler sees it
      const { createMovement: add } = await import("../../../src/modules/accounting/money-service");
      await add(h.businessId, { accountId: h.bankAccountId, date: "2026-03-01", narrative: "Diesel", headingId: h.headings.fuel.id, amount: "-40.00" }, h.ownerId, h.moneyDeps);
      await add(h.businessId, { accountId: h.bankAccountId, date: "2026-03-02", narrative: "Till", headingId: h.headings.sales.id, amount: "210.00" }, h.ownerId, h.moneyDeps);
      await add(h.businessId, { accountId: h.cashAccountId, date: "2026-03-03", narrative: "Cleaner", headingId: h.headings.cleaning.id, amount: "-8.00" }, h.ownerId, h.moneyDeps);
      const paid = await h.addInvoice({ total: "105.00" });
      await approveInvoice(paid, h.ownerId, h.invoiceDeps, { status: "paid", accountId: h.bankAccountId, paidOn: "2026-02-12", amountDebited: "105.00" });
      const unpaid = await h.addInvoice({ total: "30.00", date: "2026-02-20" });
      await approveInvoice(unpaid, h.ownerId, h.invoiceDeps, { status: "unpaid" });
      await h.addInvoice({ total: "99.00" }); // a draft: not approved, not posted
      expect(await h.deps.ledger.listEntries(h.businessId, {})).toHaveLength(0);

      // movements: 3 manual + 1 invoice payment; invoices: 2 approved.
      expect(await backfillLedger(h.businessId, h.deps)).toEqual({ posted: 6, skipped: 0 });
      const before = await h.deps.ledger.listEntries(h.businessId, {});
      expect(await backfillLedger(h.businessId, h.deps)).toEqual({ posted: 0, skipped: 6 });
      const after = await h.deps.ledger.listEntries(h.businessId, {});
      expect(after.map((entry) => entry.id)).toEqual(before.map((entry) => entry.id));
      expect(after.some((entry) => entry.reversesEntryId !== null)).toBe(false);

      const range = { from: "2026-01-01", to: "2026-12-31" };
      const rows = await trialBalance(h.businessId, range, h.ownerId, h.deps);
      expect(rows.reduce((sum, row) => sum + row.closingPence, 0)).toBe(0);
      const expected = await moneyAccountBalances(h.deps, h.businessId, range.to);
      for (const accountId of [h.bankAccountId, h.cashAccountId]) {
        expect(rows.find((row) => row.account.key === bankAccountKey(accountId))?.closingPence ?? 0).toBe(expected.get(accountId));
      }
      const check = createLedgerCloseChecks(async () => h.deps).find((c) => c.key === "ledger_in_step")!;
      expect((await check.run(h.businessId, range)).status).toBe("done");
    } finally {
      await h.close();
    }
  }, 180_000);

  it("unlock needs the unlock_period capability and stores an audit event with the reason", async () => {
    const h = await ledgerHarness(mode);
    try {
      const bookkeeper = await h.addPerson("administrator");
      await lockPeriod(h.businessId, { from: "2026-01-01", to: "2026-03-31", kind: "gst_period", reason: "GST return filed" }, bookkeeper.userId, h.deps);
      await expect(unlockPeriod(h.businessId, { from: "2026-01-01", to: "2026-03-31", reason: "Fix" }, bookkeeper.userId, h.deps)).rejects.toMatchObject({ code: "INSUFFICIENT_CAPABILITY" });
      expect(await h.deps.ledger.isLocked(h.businessId, "2026-02-01")).toBe(true);
      await expect(unlockPeriod(h.businessId, { from: "2026-01-01", to: "2026-03-31", reason: "  " }, h.ownerId, h.deps)).rejects.toMatchObject({ code: "INVALID_REQUEST" });

      await unlockPeriod(h.businessId, { from: "2026-01-01", to: "2026-03-31", reason: "Supplier credit note arrived late" }, h.ownerId, h.deps);
      expect(await h.deps.ledger.isLocked(h.businessId, "2026-02-01")).toBe(false);
      const audit = (await h.context.tenancyRepository.listAuditEvents(h.businessId)).filter((event) => event.type === "period_unlocked");
      expect(audit).toHaveLength(1);
      // The PostgreSQL tenancy repository's listAuditEvents leaves metadata out, so read the stored row there.
      const metadata = mode === "postgres"
        ? (await h.rows<{ metadata: Record<string, unknown> }>(`SELECT metadata FROM audit_events WHERE business_id = '${h.businessId}' AND action = 'period_unlocked'`))[0].metadata
        : audit[0].metadata;
      expect(metadata).toMatchObject({ reason: "Supplier credit note arrived late", from: "2026-01-01", to: "2026-03-31" });
    } finally {
      await h.close();
    }
  }, 120_000);

  it("a locked period refuses a movement write before anything is saved", async () => {
    const h = await ledgerHarness(mode);
    try {
      await lockPeriod(h.businessId, { from: "2026-01-01", to: "2026-03-31", kind: "month", reason: "Closed" }, h.ownerId, h.deps);
      await expect(createMovement(h.businessId, { accountId: h.bankAccountId, date: "2026-02-01", narrative: "Late", headingId: h.headings.fuel.id, amount: "-1.00" }, h.ownerId, h.moneyDeps)).rejects.toBeInstanceOf(LedgerError);
      await expect(createTransfer(h.businessId, { fromAccountId: h.bankAccountId, toAccountId: h.cashAccountId, date: "2026-02-01", amount: "1.00", headingId: h.headings.fuel.id }, h.ownerId, h.moneyDeps)).rejects.toBeInstanceOf(LedgerError);
      expect(await h.context.moneyRepository.listMovements(h.businessId, h.yearId)).toEqual([]);
    } finally {
      await h.close();
    }
  }, 120_000);

  it("the owner renames a standard account and adds their own under a standard parent, which takes the parent's type, report line and form field", async () => {
    const h = await ledgerHarness(mode);
    try {
      const renamed = await renameAccount(h.businessId, "expense.motor_fuel", "Van diesel", h.ownerId, h.deps);
      expect(renamed).toMatchObject({ key: "expense.motor_fuel", name: "Van diesel" });
      const added = await addAccount(h.businessId, { name: "Car wash", parentKey: "expense.motor_fuel" }, h.ownerId, h.deps);
      expect(added).toMatchObject({ type: "expense", reportLine: "expenses.motor", selfEmploymentField: 6, parentKey: "expense.motor_fuel", isSystem: false });
      expect(added.key.startsWith("custom.")).toBe(true);
      await expect(addAccount(h.businessId, { name: "van DIESEL", parentKey: "expense.motor_fuel" }, h.ownerId, h.deps)).rejects.toMatchObject({ code: "CONFLICT" });
      await expect(renameAccount(h.businessId, `bank:${h.bankAccountId}`, "Mine", h.ownerId, h.deps)).rejects.toBeInstanceOf(LedgerServiceError);

      const chart = await listChart(h.businessId, h.ownerId, h.deps);
      expect(chart.accounts.find((account) => account.key === added.key)?.name).toBe("Car wash");
      expect(chart.accounts.some((account) => account.key.startsWith("bank:"))).toBe(false);

      // The new account can be mapped to a heading and then receives postings.
      await mapHeading(h.businessId, h.headings.cleaning.id, added.key, h.ownerId, h.deps);
      await createMovement(h.businessId, { accountId: h.bankAccountId, date: "2026-03-02", narrative: "Wash", headingId: h.headings.cleaning.id, amount: "-6.00" }, h.ownerId, h.moneyDeps);
      expect((await h.deps.ledger.balances(h.businessId, { to: "2026-12-31" })).get(added.key)).toBe(600);
      expect((await trialBalance(h.businessId, { to: "2026-12-31" }, h.ownerId, h.deps)).unmappedHeadings).toEqual([]);
    } finally {
      await h.close();
    }
  }, 120_000);

  it("moving 5000 from one category to another writes one balanced entry with the explanation; only a role with raw_journal reads the raw journal", async () => {
    const h = await ledgerHarness(mode);
    try {
      await createMovement(h.businessId, { accountId: h.bankAccountId, date: "2026-03-01", narrative: "Diesel", headingId: h.headings.fuel.id, amount: "-100.00" }, h.ownerId, h.moneyDeps);
      const entry = await recordAdjustment(h.businessId, { kind: "move", date: "2026-03-31", fromAccount: "expense.motor_fuel", toAccount: "expense.travel", amountPence: 5000, explanation: "Half of the diesel was for a delivery trip" }, h.ownerId, h.deps);
      expect(entry).toMatchObject({ sourceKind: "adjustment", narrative: "Half of the diesel was for a delivery trip" });
      expect(entry.lines).toEqual([
        { account: "expense.travel", debitPence: 5000, creditPence: 0 },
        { account: "expense.motor_fuel", debitPence: 0, creditPence: 5000 },
      ]);
      const balances = await h.deps.ledger.balances(h.businessId, { to: "2026-12-31" });
      expect(balances.get("expense.motor_fuel")).toBe(5000);
      expect(balances.get("expense.travel")).toBe(5000);
      expect(liveEntries(await h.deps.ledger.listEntries(h.businessId, { sourceKind: "adjustment" }))).toHaveLength(1);

      await expect(recordAdjustment(h.businessId, { kind: "move", date: "2026-03-31", fromAccount: "expense.motor_fuel", toAccount: "income.sales", amountPence: 100, explanation: "No" }, h.ownerId, h.deps)).rejects.toMatchObject({ code: "INVALID_REQUEST" });
      await expect(recordAdjustment(h.businessId, { kind: "move", date: "2026-03-31", fromAccount: "expense.motor_fuel", toAccount: "expense.travel", amountPence: 100, explanation: "" }, h.ownerId, h.deps)).rejects.toMatchObject({ code: "INVALID_REQUEST" });

      const off = await recordAdjustment(h.businessId, { kind: "off_bank", date: "2026-04-01", account: "expense.travel", direction: "cost", amountPence: 1200, explanation: "Parking paid personally" }, h.ownerId, h.deps);
      expect(off.lines.map((line) => line.account)).toEqual(["expense.travel", "owner_capital"]);

      const accountant = await h.addPerson("accountant");
      const viewer = await h.addPerson("viewer");
      expect((await listJournal(h.businessId, { sourceKind: "adjustment" }, accountant.userId, h.deps)).length).toBeGreaterThan(0);
      await expect(listJournal(h.businessId, {}, viewer.userId, h.deps)).rejects.toMatchObject({ code: "INSUFFICIENT_CAPABILITY" });
      await expect(recordAdjustment(h.businessId, { kind: "move", date: "2026-03-31", fromAccount: "expense.motor_fuel", toAccount: "expense.travel", amountPence: 100, explanation: "x" }, viewer.userId, h.deps)).rejects.toMatchObject({ code: "INSUFFICIENT_CAPABILITY" });

      await lockPeriod(h.businessId, { from: "2026-03-01", to: "2026-03-31", kind: "month", reason: "Closed" }, h.ownerId, h.deps);
      await expect(recordAdjustment(h.businessId, { kind: "move", date: "2026-03-31", fromAccount: "expense.motor_fuel", toAccount: "expense.travel", amountPence: 100, explanation: "Late" }, h.ownerId, h.deps)).rejects.toMatchObject({ code: "PERIOD_LOCKED" });
    } finally {
      await h.close();
    }
  }, 120_000);

  it("refuses a person with no access to the business on every read and write", async () => {
    const h = await ledgerHarness(mode);
    try {
      const stranger = await h.addPerson(null);
      const range = { from: "2026-01-01", to: "2026-12-31" };
      const refused = { code: "ACCESS_DENIED" };
      await expect(trialBalance(h.businessId, range, stranger.userId, h.deps)).rejects.toMatchObject(refused);
      await expect(listChart(h.businessId, stranger.userId, h.deps)).rejects.toMatchObject(refused);
      await expect(listJournal(h.businessId, {}, stranger.userId, h.deps)).rejects.toMatchObject(refused);
      await expect(lockPeriod(h.businessId, { ...range, kind: "year", reason: "x" }, stranger.userId, h.deps)).rejects.toMatchObject(refused);
      await expect(unlockPeriod(h.businessId, { ...range, reason: "x" }, stranger.userId, h.deps)).rejects.toMatchObject(refused);
      await expect(trialBalance(h.businessId, { from: "2026-12-31", to: "2026-01-01" }, h.ownerId, h.deps)).rejects.toMatchObject({ code: "INVALID_REQUEST" });
      await expect(trialBalance(h.businessId, { to: "tomorrow" }, h.ownerId, h.deps)).rejects.toMatchObject({ code: "INVALID_REQUEST" });
    } finally {
      await h.close();
    }
  }, 120_000);
});

describe("supplier on the trade_creditors lines", () => {
  it("sets contactId on the invoice line and on the payment line when the invoice has a supplier (memory)", async () => {
    const h = await ledgerHarness("memory");
    try {
      const id = await h.addInvoice({ total: "50.00" });
      const stored = (await h.context.invoiceRepository.findById(id))!;
      await h.context.invoiceRepository.update({ ...stored, contactId: "contact-acme" } as typeof stored);
      await approveInvoice(id, h.ownerId, h.invoiceDeps, { status: "paid", accountId: h.bankAccountId, paidOn: "2026-02-12", amountDebited: "50.00" });
      const creditorLines = (await h.deps.ledger.listEntries(h.businessId, {})).flatMap((entry) => entry.lines).filter((line) => line.account === "trade_creditors");
      expect(creditorLines).toHaveLength(2);
      expect(creditorLines.every((line) => line.contactId === "contact-acme")).toBe(true);
    } finally {
      await h.close();
    }
  }, 120_000);

  it("copies the contact of an allocation onto the debtors line (memory)", async () => {
    const h = await ledgerHarness("memory");
    try {
      const movement = await h.context.moneyRepository.createMovement({
        id: crypto.randomUUID(), businessId: h.businessId, financialYearId: h.yearId, moneyAccountId: h.bankAccountId, movementDate: "2026-04-01", narrative: "Customer", headingId: null,
        amount: "60.00", origin: "statement", sourceInvoiceId: null, sourceRef: "ref-c", transferGroupId: null, deletedAt: null, createdBy: h.ownerId, createdAt: "2026-04-01T00:00:00.000Z", updatedAt: "2026-04-01T00:00:00.000Z",
      });
      h.deps.allocations = { forItem: async () => [], forMovement: async () => [{ id: "a1", movementId: movement.id, source: "sales_invoice", itemId: "s1", account: "trade_debtors", amountPence: 6000, date: "2026-04-01", contactId: "contact-cust" } as never] };
      await handleLedgerEvent(h.deps, { kind: "movement_allocated", businessId: h.businessId, movementId: movement.id });
      const lines = (await h.deps.ledger.listEntries(h.businessId, { account: "trade_debtors" })).flatMap((entry) => entry.lines);
      expect(lines.find((line) => line.account === "trade_debtors")).toMatchObject({ contactId: "contact-cust", creditPence: 6000 });
      expect(await h.domainEventFailures()).toBe(0);
    } finally {
      await h.close();
    }
  }, 120_000);
});
